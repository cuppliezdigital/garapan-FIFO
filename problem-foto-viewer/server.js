const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3033);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CACHE_DIR = path.join(__dirname, 'cache');

fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

const ALLOWED_IMAGE_HOSTS = new Set(['openapi.jtcargo.co.id', 'f.jtcargo.co.id']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function getCacheKey(rawUrl) {
  const parsed = new URL(rawUrl);
  const pathParam = parsed.searchParams.get('path');
  const stableId = pathParam ? pathParam : `${parsed.hostname}${parsed.pathname}`;
  return crypto.createHash('sha256').update(stableId).digest('hex');
}

function inferImageContentType(rawUrl, upstreamType) {
  if (upstreamType && upstreamType.startsWith('image/')) {
    return upstreamType.split(';')[0].trim();
  }
  const lower = rawUrl.toLowerCase();
  if (lower.includes('.jpg') || lower.includes('.jpeg')) return 'image/jpeg';
  if (lower.includes('.webp')) return 'image/webp';
  return 'image/png';
}

function fetchUpstreamImage(rawUrl, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) {
      reject(new Error('Terlalu banyak redirect'));
      return;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      reject(new Error('URL tidak valid'));
      return;
    }

    if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      reject(new Error('Host gambar tidak diizinkan'));
      return;
    }

    const req = https.get(
      rawUrl,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*',
        },
        timeout: 20000,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode || 0;
        if (status >= 300 && status < 400 && upstreamRes.headers.location) {
          upstreamRes.resume();
          const nextUrl = new URL(upstreamRes.headers.location, rawUrl).toString();
          fetchUpstreamImage(nextUrl, redirectCount + 1).then(resolve).catch(reject);
          return;
        }

        if (status !== 200) {
          upstreamRes.resume();
          reject(new Error(`Upstream status HTTP ${status}`));
          return;
        }

        const chunks = [];
        upstreamRes.on('data', (chunk) => chunks.push(chunk));
        upstreamRes.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const contentType = inferImageContentType(rawUrl, upstreamRes.headers['content-type']);
          const lastModified = upstreamRes.headers['last-modified'] || '';
          resolve({ buffer, contentType, lastModified });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Timeout saat mengambil gambar'));
    });
    req.on('error', reject);
  });
}

function fetchUpstreamHead(rawUrl, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) {
      reject(new Error('Terlalu banyak redirect'));
      return;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      reject(new Error('URL tidak valid'));
      return;
    }

    if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
      reject(new Error('Host gambar tidak diizinkan'));
      return;
    }

    const req = https.request(
      rawUrl,
      {
        method: 'HEAD',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 15000,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode || 0;
        upstreamRes.resume();
        if (status >= 300 && status < 400 && upstreamRes.headers.location) {
          const nextUrl = new URL(upstreamRes.headers.location, rawUrl).toString();
          fetchUpstreamHead(nextUrl, redirectCount + 1).then(resolve).catch(reject);
          return;
        }
        if (status !== 200) {
          reject(new Error(`Upstream status HTTP ${status}`));
          return;
        }
        resolve({
          lastModified: upstreamRes.headers['last-modified'] || '',
          size: Number(upstreamRes.headers['content-length'] || 0),
          contentType: inferImageContentType(rawUrl, upstreamRes.headers['content-type']),
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Timeout saat cek metadata gambar')));
    req.on('error', reject);
    req.end();
  });
}

async function handleImageMetaBatch(req, res) {
  try {
    const body = await readJsonBody(req);
    const urls = Array.isArray(body.urls) ? [...new Set(body.urls.map(String))].slice(0, 200) : [];
    const results = {};
    const toFetch = [];

    for (const rawUrl of urls) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) continue;
        const cacheKey = getCacheKey(rawUrl);
        const metaPath = path.join(CACHE_DIR, `${cacheKey}.json`);
        const headPath = path.join(CACHE_DIR, `${cacheKey}.head.json`);
        if (fs.existsSync(metaPath)) {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          if (meta.lastModified) {
            results[rawUrl] = { lastModified: meta.lastModified, size: meta.size || 0 };
            continue;
          }
        }
        if (fs.existsSync(headPath)) {
          const meta = JSON.parse(fs.readFileSync(headPath, 'utf8'));
          if (meta.lastModified) {
            results[rawUrl] = { lastModified: meta.lastModified, size: meta.size || 0 };
            continue;
          }
        }
        toFetch.push({ rawUrl, headPath });
      } catch {}
    }

    const CONCURRENCY = 12;
    for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
      const batch = toFetch.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async ({ rawUrl, headPath }) => {
          try {
            const info = await fetchUpstreamHead(rawUrl);
            results[rawUrl] = { lastModified: info.lastModified, size: info.size };
            fs.writeFileSync(headPath, JSON.stringify({ ...info, url: rawUrl }));
          } catch {
            results[rawUrl] = { lastModified: '', size: 0 };
          }
        })
      );
    }

    sendJson(res, 200, { success: true, meta: results });
  } catch (err) {
    sendJson(res, 400, { success: false, error: err.message });
  }
}

async function handleImageProxy(req, res, requestUrl) {
  const targetUrl = requestUrl.searchParams.get('url');
  if (!targetUrl) {
    sendJson(res, 400, { error: 'Parameter url wajib diisi' });
    return;
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    sendJson(res, 400, { error: 'Format URL tidak valid' });
    return;
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
    sendJson(res, 403, { error: 'Domain gambar tidak diizinkan oleh proxy' });
    return;
  }

  const cacheKey = getCacheKey(targetUrl);
  const binPath = path.join(CACHE_DIR, `${cacheKey}.bin`);
  const metaPath = path.join(CACHE_DIR, `${cacheKey}.json`);
  const isDownload = requestUrl.searchParams.get('download') === '1';
  const rawFilename = (requestUrl.searchParams.get('filename') || 'foto.png').replace(/[^a-zA-Z0-9._-]/g, '_');

  let buffer = null;
  let contentType = 'image/png';
  let lastModified = '';
  let cacheHit = false;

  try {
    if (fs.existsSync(binPath) && fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (meta.lastModified !== undefined) {
        buffer = fs.readFileSync(binPath);
        contentType = meta.contentType || inferImageContentType(targetUrl);
        lastModified = meta.lastModified || '';
        cacheHit = true;
      }
    }
  } catch {
    buffer = null;
  }

  if (!buffer) {
    try {
      const fetched = await fetchUpstreamImage(targetUrl);
      buffer = fetched.buffer;
      contentType = fetched.contentType;
      lastModified = fetched.lastModified || '';
      fs.writeFileSync(binPath, buffer);
      fs.writeFileSync(
        metaPath,
        JSON.stringify({ contentType, size: buffer.length, lastModified, url: targetUrl })
      );
    } catch (err) {
      sendJson(res, 502, { error: err.message || 'Gagal mengambil gambar dari server J&T Cargo' });
      return;
    }
  }

  const headers = {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Cache-Control': 'public, max-age=86400',
    'X-Cache-Hit': cacheHit ? '1' : '0',
    'X-File-Size': String(buffer.length),
  };
  if (lastModified) {
    headers['X-Last-Modified'] = lastModified;
  }

  if (isDownload) {
    headers['Content-Disposition'] = `attachment; filename="${rawFilename}"`;
  } else {
    headers['Content-Disposition'] = `inline; filename="${rawFilename}"`;
  }

  res.writeHead(200, headers);
  res.end(buffer);
}

function callJfsGet(apiPath, authtoken) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: 'jfsgw.jtcargo.co.id',
        path: apiPath,
        method: 'GET',
        headers: {
          accept: 'application/json, text/plain, */*',
          authtoken,
          'content-type': 'application/json;charset=utf-8',
          lang: 'ID',
          langtype: 'ID',
          origin: 'https://jfs.jtcargo.co.id',
          referer: 'https://jfs.jtcargo.co.id/',
          routename: 'damagedListView',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 20000,
      },
      (upstreamRes) => {
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({ status: upstreamRes.statusCode, body: JSON.parse(text) });
          } catch {
            reject(new Error(`Respon JFS tidak valid (HTTP ${upstreamRes.statusCode})`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Timeout menghubungi JFS')));
    req.on('error', reject);
    req.end();
  });
}

function callJfsPost(apiPath, authtoken, payload, routename = 'damagedList') {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload || {});
    const req = https.request(
      {
        hostname: 'jfsgw.jtcargo.co.id',
        path: apiPath,
        method: 'POST',
        headers: {
          accept: 'application/json, text/plain, */*',
          authtoken,
          'content-type': 'application/json;charset=UTF-8',
          'content-length': Buffer.byteLength(data),
          lang: 'ID',
          langtype: 'ID',
          origin: 'https://jfs.jtcargo.co.id',
          referer: 'https://jfs.jtcargo.co.id/',
          routename,
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        timeout: 20000,
      },
      (upstreamRes) => {
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({ status: upstreamRes.statusCode, body: JSON.parse(text) });
          } catch {
            reject(new Error(`Respon JFS tidak valid (HTTP ${upstreamRes.statusCode})`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Timeout menghubungi JFS')));
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function pathToSignedUrl(p) {
  if (!p) return null;
  if (p.startsWith('http://') || p.startsWith('https://')) return p;
  return `https://openapi.jtcargo.co.id/webopenplatformapi/open/getDownloadSignedUrl?path=${encodeURIComponent(p)}`;
}

function normalizeProblemRecord(rec) {
  const beforeUrls = Array.isArray(rec.beforeRepairPhotoList) && rec.beforeRepairPhotoList.length > 0
    ? rec.beforeRepairPhotoList
    : String(rec.beforeRepairPhotos || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map(pathToSignedUrl);

  const afterUrls = Array.isArray(rec.afterRepairPhotoList) && rec.afterRepairPhotoList.length > 0
    ? rec.afterRepairPhotoList
    : String(rec.afterRepairPhotos || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map(pathToSignedUrl);

  const extraUrls = Array.isArray(rec.urls) ? rec.urls.filter(Boolean) : [];
  const extraPaths = String(rec.paths || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(pathToSignedUrl);

  const photos = [];
  const seen = new Set();
  const pushPhoto = (url, label) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    photos.push({ url, stage: label });
  };

  beforeUrls.forEach((u) => pushPhoto(u, 'Before Repair'));
  afterUrls.forEach((u) => pushPhoto(u, 'After Repair'));
  extraUrls.forEach((u) => pushPhoto(u, 'Lampiran'));
  extraPaths.forEach((u) => pushPhoto(u, 'Lampiran'));

  return {
    id: rec.id || '',
    code: rec.code || '',
    waybillNo: rec.waybillNo || '',
    receiveNetwork: rec.receiveNetworkName || rec.receiveNetworkCode || '-',
    registrationNetwork: rec.registrationNetworkName || rec.registrationNetworkCode || '-',
    problemCategory: rec.probleTypeSubjectName || rec.probleTypeName || '-',
    problemSubType: rec.secondLevelTypeName || '-',
    description: rec.probleDescription || '-',
    createByName: rec.createByName || '-',
    registrantPhone: rec.registrantPhone || '-',
    scanTime: rec.scanTime || '-',
    createTime: rec.createTime || '-',
    statusCode: rec.problePieceStatus,
    isRepairName: rec.isRepairName || '-',
    repairMaterialName: rec.repairMaterialName || '-',
    repackMaterialName: rec.repackMaterialName || '-',
    lastReplyContent: rec.lastReplyContent || '',
    coordinates:
      rec.reportedLatitude && rec.reportedLongitude
        ? `${rec.reportedLatitude}, ${rec.reportedLongitude}`
        : '',
    photos,
  };
}

async function handleJfsProblemDetail(req, res) {
  try {
    const body = await readJsonBody(req);
    const authtoken = String(body.authtoken || '').trim();
    if (!authtoken) {
      sendJson(res, 400, { success: false, error: 'Authtoken JFS wajib diisi' });
      return;
    }

    const rawList = Array.isArray(body.waybillNos)
      ? body.waybillNos
      : String(body.waybillNos || '')
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);

    const uniqueWaybills = [...new Set(rawList)].slice(0, 100);
    if (uniqueWaybills.length === 0) {
      sendJson(res, 400, { success: false, error: 'Minimal masukkan 1 nomor resi (waybillNo)' });
      return;
    }

    const results = [];
    const CONCURRENCY = 5;
    for (let i = 0; i < uniqueWaybills.length; i += CONCURRENCY) {
      const batch = uniqueWaybills.slice(i, i + CONCURRENCY);
      const batchResponses = await Promise.all(
        batch.map(async (wb) => {
          try {
            const apiPath = `/servicequality/problemPiece/detailWithServiceRecordCount?waybillNo=${encodeURIComponent(wb)}`;
            const resp = await callJfsGet(apiPath, authtoken);
            const payload = resp.body;
            if (payload && payload.code === 1 && Array.isArray(payload.data)) {
              return {
                waybillNo: wb,
                success: true,
                records: payload.data.map(normalizeProblemRecord),
              };
            }
            return {
              waybillNo: wb,
              success: false,
              error: (payload && payload.msg) || `Kode ${payload?.code ?? resp.status}`,
              records: [],
            };
          } catch (err) {
            return { waybillNo: wb, success: false, error: err.message, records: [] };
          }
        })
      );
      results.push(...batchResponses);
    }

    sendJson(res, 200, { success: true, totalQueried: uniqueWaybills.length, results });
  } catch (err) {
    sendJson(res, 400, { success: false, error: err.message });
  }
}

const RAW_EXTRACT_DIR = process.env.RAW_EXTRACT_DIR || 'C:\\Users\\Yimi Cargo\\Desktop\\yoga\\DATA\\RAW_DATA_EXTRACT';

const RAW_HEADERS = [
  'No. Waybill',
  'Tgl Simpan Gudang',
  'Outlet Penanggungjawab',
  'Status Simpan Gudang',
  'Berat (kg)',
  'Volume (m3)',
  'DFOD',
  'Waktu Buka Waybill',
  'Outlet Pembuka',
  'Waktu Kedatangan',
  'Pemberhentian Selanjutnya',
  'Gateway Asal',
  'Gateway Tujuan',
  'Outlet Tujuan',
  'Frekuensi Pengiriman',
  'Durasi Simpan (Jam)',
  'Scan Masalah',
  'Status Penangguhan',
  'Kategori Waktu Simpan',
  'Rute',
  'Gateway Tujuan 2',
  'Gateway Asal 2',
  'Tujuan Selanjutnya',
  'Outlet Akhir',
  'Alur 2',
  'Tujuan Selanjutnya 2',
  'Eksternal/Internal',
  'Flag',
];

function parseCsvRow(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

function searchSingleRawCsv(filePath, sheetLabel, filters, remainingLimit) {
  return new Promise((resolve, reject) => {
    const matches = [];
    let totalMatched = 0;
    let skippedHeader = false;
    let pending = '';
    let inQuotes = false;

    const {
      waybillsList,
      waybillMode,
      waybillSubstr,
      outletLower,
      gatewayAsalLower,
      gatewayTujuanLower,
      outletPembukaLower,
      outletTujuanLower,
      nextStopLower,
      ruteLower,
      statusLower,
      lineTypeLower,
      problemLower,
      dfodLower,
      minDuration,
      maxDuration,
      dateFrom,
      dateTo,
      keywordLower,
    } = filters;

    const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });

    const processLine = (rawLine) => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line) return;
      if (!skippedHeader) {
        skippedHeader = true;
        return;
      }

      // Fast pre-filter on raw line before full CSV split
      const lineLower = line.toLowerCase();
      if (waybillSubstr && !lineLower.includes(waybillSubstr)) return;
      if (outletLower && !lineLower.includes(outletLower)) return;
      if (gatewayAsalLower && !lineLower.includes(gatewayAsalLower)) return;
      if (gatewayTujuanLower && !lineLower.includes(gatewayTujuanLower)) return;
      if (outletPembukaLower && !lineLower.includes(outletPembukaLower)) return;
      if (outletTujuanLower && !lineLower.includes(outletTujuanLower)) return;
      if (nextStopLower && !lineLower.includes(nextStopLower)) return;
      if (ruteLower && !lineLower.includes(ruteLower)) return;
      if (statusLower && !lineLower.includes(statusLower)) return;
      if (lineTypeLower && !lineLower.includes(lineTypeLower)) return;
      if (keywordLower && !lineLower.includes(keywordLower)) return;

      const cols = parseCsvRow(line);
      if (cols.length < 4) return;

      if (waybillsList && waybillsList.length > 0) {
        const wb = (cols[0] || '').trim().toLowerCase();
        let hit = false;
        if (waybillMode === 'exact') {
          hit = waybillsList.includes(wb);
        } else if (waybillMode === 'prefix') {
          hit = waybillsList.some((w) => wb.startsWith(w));
        } else if (waybillMode === 'suffix') {
          hit = waybillsList.some((w) => wb.endsWith(w));
        } else {
          hit = waybillsList.some((w) => wb.includes(w));
        }
        if (!hit) return;
      }

      if (outletLower && !(cols[2] || '').toLowerCase().includes(outletLower)) return;
      if (gatewayAsalLower && !(cols[11] || '').toLowerCase().includes(gatewayAsalLower)) return;
      if (gatewayTujuanLower && !(cols[12] || '').toLowerCase().includes(gatewayTujuanLower)) return;
      if (outletPembukaLower && !(cols[8] || '').toLowerCase().includes(outletPembukaLower)) return;
      if (outletTujuanLower && !(cols[13] || '').toLowerCase().includes(outletTujuanLower)) return;
      if (nextStopLower && !(cols[10] || '').toLowerCase().includes(nextStopLower)) return;
      if (ruteLower && !(cols[19] || '').toLowerCase().includes(ruteLower)) return;
      if (statusLower && (cols[3] || '').toLowerCase() !== statusLower) return;
      if (lineTypeLower && (cols[26] || '').toLowerCase() !== lineTypeLower) return;
      if (problemLower && (cols[16] || '').toLowerCase() !== problemLower) return;
      if (dfodLower && (cols[6] || '').toLowerCase() !== dfodLower) return;

      if (minDuration !== null || maxDuration !== null) {
        const durStr = (cols[15] || '').trim();
        if (durStr === '') return;
        const dur = Number(durStr);
        if (Number.isNaN(dur)) return;
        if (minDuration !== null && dur < minDuration) return;
        if (maxDuration !== null && dur > maxDuration) return;
      }

      if (dateFrom || dateTo) {
        const datePart = (cols[1] || '').trim().slice(0, 10);
        if (!datePart) return;
        if (dateFrom && datePart < dateFrom) return;
        if (dateTo && datePart > dateTo) return;
      }

      totalMatched++;
      if (matches.length < remainingLimit) {
        matches.push({ sheet: sheetLabel, cols });
      }
    };

    stream.on('data', (chunk) => {
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === '\n' && !inQuotes) {
          const line = pending + chunk.slice(start, i);
          pending = '';
          start = i + 1;
          processLine(line);
        }
      }
      pending += chunk.slice(start);
    });

    stream.on('end', () => {
      if (pending.trim()) processLine(pending);
      resolve({ totalMatched, matches });
    });
    stream.on('error', reject);
  });
}

async function collectCsvOptions(filePath, sets) {
  return new Promise((resolve, reject) => {
    let skippedHeader = false;
    let pending = '';
    let inQuotes = false;
    const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 1024 * 1024 });

    const onLine = (rawLine) => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line) return;
      if (!skippedHeader) {
        skippedHeader = true;
        return;
      }
      const cols = parseCsvRow(line);
      if (cols[8]) sets.outletPembuka.add(cols[8].trim());
      if (cols[10]) sets.nextStop.add(cols[10].trim());
      if (cols[11]) sets.gatewayAsal.add(cols[11].trim());
      if (cols[12]) sets.gatewayTujuan.add(cols[12].trim());
      if (cols[13]) sets.outletTujuan.add(cols[13].trim());
    };

    stream.on('data', (chunk) => {
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === '\n' && !inQuotes) {
          onLine(pending + chunk.slice(start, i));
          pending = '';
          start = i + 1;
        }
      }
      pending += chunk.slice(start);
    });
    stream.on('end', () => {
      if (pending.trim()) onLine(pending);
      resolve();
    });
    stream.on('error', reject);
  });
}

async function handleRawOptions(req, res) {
  try {
    if (!fs.existsSync(RAW_EXTRACT_DIR)) {
      sendJson(res, 200, { success: true, options: {} });
      return;
    }

    const files = fs
      .readdirSync(RAW_EXTRACT_DIR)
      .filter((f) => f.toLowerCase().endsWith('.csv'))
      .sort();

    if (files.length === 0) {
      sendJson(res, 200, { success: true, options: {} });
      return;
    }

    const sig = files
      .map((f) => {
        const st = fs.statSync(path.join(RAW_EXTRACT_DIR, f));
        return `${f}:${st.size}:${Math.floor(st.mtimeMs)}`;
      })
      .join('|');

    const cacheFile = path.join(RAW_EXTRACT_DIR, '_options_cache.json');
    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (cached && cached.sig === sig && cached.options) {
          sendJson(res, 200, { success: true, cached: true, options: cached.options });
          return;
        }
      } catch {}
    }

    const sets = {
      outletPembuka: new Set(),
      nextStop: new Set(),
      gatewayAsal: new Set(),
      gatewayTujuan: new Set(),
      outletTujuan: new Set(),
    };

    for (const file of files) {
      await collectCsvOptions(path.join(RAW_EXTRACT_DIR, file), sets);
    }

    const options = {
      outletPembuka: [...sets.outletPembuka].filter(Boolean).sort(),
      nextStop: [...sets.nextStop].filter(Boolean).sort(),
      gatewayAsal: [...sets.gatewayAsal].filter(Boolean).sort(),
      gatewayTujuan: [...sets.gatewayTujuan].filter(Boolean).sort(),
      outletTujuan: [...sets.outletTujuan].filter(Boolean).sort(),
    };

    try {
      fs.writeFileSync(cacheFile, JSON.stringify({ sig, options }));
    } catch {}

    sendJson(res, 200, { success: true, cached: false, options });
  } catch (err) {
    sendJson(res, 500, { success: false, error: err.message });
  }
}

async function handleRawSearch(req, res) {
  const t0 = Date.now();
  try {
    const body = await readJsonBody(req);
    if (!fs.existsSync(RAW_EXTRACT_DIR)) {
      sendJson(res, 404, { success: false, error: `Folder Raw Data tidak ditemukan: ${RAW_EXTRACT_DIR}` });
      return;
    }

    let files = fs
      .readdirSync(RAW_EXTRACT_DIR)
      .filter((f) => f.toLowerCase().endsWith('.csv'))
      .sort();

    const targetSheet = String(body.sheetFile || '').trim();
    if (targetSheet && files.includes(targetSheet)) {
      files = [targetSheet];
    }

    if (files.length === 0) {
      sendJson(res, 404, { success: false, error: 'Belum ada file CSV di folder RAW_DATA_EXTRACT.' });
      return;
    }

    const rawWaybills = String(body.waybills || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const waybillMode = ['exact', 'prefix', 'suffix', 'contains'].includes(body.waybillMode) ? body.waybillMode : 'contains';
    const waybillsList = rawWaybills.length > 0 ? [...new Set(rawWaybills)] : null;
    const waybillSubstr = rawWaybills.length === 1 ? rawWaybills[0] : '';
    const outletLower = String(body.outlet || '').trim().toLowerCase();
    const gatewayAsalLower = String(body.gatewayAsal || '').trim().toLowerCase();
    const gatewayTujuanLower = String(body.gatewayTujuan || '').trim().toLowerCase();
    const outletPembukaLower = String(body.outletPembuka || '').trim().toLowerCase();
    const outletTujuanLower = String(body.outletTujuan || '').trim().toLowerCase();
    const nextStopLower = String(body.nextStop || '').trim().toLowerCase();
    const ruteLower = String(body.rute || '').trim().toLowerCase();
    const statusLower = String(body.status || '').trim().toLowerCase();
    const lineTypeLower = String(body.lineType || '').trim().toLowerCase();
    const problemLower = String(body.problem || '').trim().toLowerCase();
    const dfodLower = String(body.dfod || '').trim().toLowerCase();
    const minDuration = body.minDuration !== '' && body.minDuration !== undefined && body.minDuration !== null ? Number(body.minDuration) : null;
    const maxDuration = body.maxDuration !== '' && body.maxDuration !== undefined && body.maxDuration !== null ? Number(body.maxDuration) : null;
    const dateFrom = String(body.dateFrom || '').trim();
    const dateTo = String(body.dateTo || '').trim();
    const keywordLower = String(body.keyword || '').trim().toLowerCase();

    const hasAnyFilter = Boolean(
      (waybillsList && waybillsList.length > 0) ||
        outletLower ||
        gatewayAsalLower ||
        gatewayTujuanLower ||
        outletPembukaLower ||
        outletTujuanLower ||
        nextStopLower ||
        ruteLower ||
        statusLower ||
        lineTypeLower ||
        problemLower ||
        dfodLower ||
        minDuration !== null ||
        maxDuration !== null ||
        dateFrom ||
        dateTo ||
        keywordLower
    );

    if (!hasAnyFilter) {
      sendJson(res, 400, { success: false, error: 'Masukkan minimal 1 kata kunci / nomor resi / filter spesifik.' });
      return;
    }

    const limit = Math.min(20000, Math.max(1, Number(body.limit || 500)));
    const filters = {
      waybillsList,
      waybillMode,
      waybillSubstr,
      outletLower,
      gatewayAsalLower,
      gatewayTujuanLower,
      outletPembukaLower,
      outletTujuanLower,
      nextStopLower,
      ruteLower,
      statusLower,
      lineTypeLower,
      problemLower,
      dfodLower,
      minDuration: Number.isNaN(minDuration) ? null : minDuration,
      maxDuration: Number.isNaN(maxDuration) ? null : maxDuration,
      dateFrom,
      dateTo,
      keywordLower,
    };

    let totalMatched = 0;
    const allRows = [];

    for (const file of files) {
      const sheetLabel = file.replace(/^\d+_/, '').replace(/\.csv$/i, '').replace(/_/g, ' ');
      const remaining = Math.max(0, limit - allRows.length);
      const r = await searchSingleRawCsv(path.join(RAW_EXTRACT_DIR, file), sheetLabel, filters, remaining);
      totalMatched += r.totalMatched;
      allRows.push(...r.matches);
    }

    sendJson(res, 200, {
      success: true,
      elapsedMs: Date.now() - t0,
      filesScanned: files.length,
      totalMatched,
      returnedCount: allRows.length,
      headers: RAW_HEADERS,
      rows: allRows,
    });
  } catch (err) {
    sendJson(res, 400, { success: false, error: err.message });
  }
}

async function handleJfsSecondCode(req, res) {
  try {
    const body = await readJsonBody(req);
    const authtoken = String(body.authtoken || '').trim();
    if (!authtoken) {
      sendJson(res, 400, { success: false, error: 'Authtoken JFS wajib diisi' });
      return;
    }

    const basePayload = {
      isEnable: body.isEnable === '' || body.isEnable === null || body.isEnable === undefined ? undefined : Number(body.isEnable),
      searchProvince: body.searchProvince || {},
      region: String(body.region || '').trim(),
      countryId: String(body.countryId || '1'),
    };
    if (basePayload.isEnable === undefined) delete basePayload.isEnable;

    if (!body.fetchAll) {
      const payload = {
        ...basePayload,
        current: Number(body.current || 1),
        size: Math.min(500, Math.max(1, Number(body.size || 50))),
      };
      const resp = await callJfsPost('/smartdevice/secondCode/page?', authtoken, payload, 'nineCode');
      const ok = Boolean(resp.body && resp.body.code === 1 && resp.body.data);
      sendJson(res, 200, {
        success: ok,
        error: ok ? null : (resp.body?.msg || 'Gagal mengambil data NineCode'),
        data: resp.body?.data || null,
      });
      return;
    }

    const pageSize = 500;
    const firstResp = await callJfsPost(
      '/smartdevice/secondCode/page?',
      authtoken,
      { ...basePayload, current: 1, size: pageSize },
      'nineCode'
    );
    if (!firstResp.body || firstResp.body.code !== 1 || !firstResp.body.data) {
      sendJson(res, 200, {
        success: false,
        error: firstResp.body?.msg || 'Gagal mengambil data NineCode',
      });
      return;
    }

    const total = Number(firstResp.body.data.total || 0);
    const totalPages = Number(firstResp.body.data.pages || 1);
    const allRecords = [...(firstResp.body.data.records || [])];

    const CONCURRENCY = 5;
    for (let p = 2; p <= totalPages; p += CONCURRENCY) {
      const batchPages = [];
      for (let k = p; k < p + CONCURRENCY && k <= totalPages; k++) batchPages.push(k);
      const batchResults = await Promise.all(
        batchPages.map((pg) =>
          callJfsPost(
            '/smartdevice/secondCode/page?',
            authtoken,
            { ...basePayload, current: pg, size: pageSize },
            'nineCode'
          )
        )
      );
      batchResults.forEach((r) => {
        if (r.body && r.body.code === 1 && r.body.data && Array.isArray(r.body.data.records)) {
          allRecords.push(...r.body.data.records);
        }
      });
    }

    sendJson(res, 200, {
      success: true,
      total,
      fetchedCount: allRecords.length,
      records: allRecords,
    });
  } catch (err) {
    sendJson(res, 400, { success: false, error: err.message });
  }
}

async function handleJfsDamagedQuery(req, res) {
  try {
    const body = await readJsonBody(req);
    const authtoken = String(body.authtoken || '').trim();
    if (!authtoken) {
      sendJson(res, 400, { success: false, error: 'Authtoken JFS wajib diisi' });
      return;
    }
    const payload = {
      current: Number(body.current || 1),
      size: Number(body.size || 20),
      startTime: body.startTime || '',
      endTime: body.endTime || '',
      firstId: body.firstId || '',
      secondId: body.secondId || '',
      countryId: body.countryId || '1',
    };
    const resp = await callJfsPost('/servicequality/damaged/workOrder/query', authtoken, payload);
    sendJson(res, 200, { success: Boolean(resp.body && resp.body.code === 1), jfsResponse: resp.body });
  } catch (err) {
    sendJson(res, 400, { success: false, error: err.message });
  }
}

function serveStatic(res, pathname) {
  const safePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, safePath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { error: 'File tidak ditemukan' });
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length,
    'Cache-Control': 'no-store',
  });
  res.end(content);
}

const { execFile } = require('child_process');
const EXTRACT_SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'extract_raw_data.py');
const EXTRACT_WORK_DIR = path.resolve(__dirname, '..', '..');
let extractState = { running: false, lastStatus: '', lastError: '', finishedAt: null };

function startExtractProcess(targetXlsxPath = null, cleanupAfter = false) {
  const args = [EXTRACT_SCRIPT_PATH];
  if (targetXlsxPath) args.push(targetXlsxPath);

  extractState = { running: true, lastStatus: 'Memulai extract_raw_data.py...', lastError: '', finishedAt: null };
  execFile('python', args, {
    cwd: EXTRACT_WORK_DIR,
    timeout: 15 * 60 * 1000,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  }, (err, stdout, stderr) => {
    extractState.running = false;
    extractState.finishedAt = new Date().toISOString();
    if (cleanupAfter && targetXlsxPath) {
      try {
        if (fs.existsSync(targetXlsxPath)) fs.unlinkSync(targetXlsxPath);
      } catch (_) {}
    }
    if (err) {
      extractState.lastError = (stderr || err.message || 'Gagal menjalankan extract_raw_data.py').trim();
      extractState.lastStatus = 'Gagal';
      return;
    }
    try {
      const cacheFile = path.join(RAW_EXTRACT_DIR, '_options_cache.json');
      if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
    } catch (_) {}
    extractState.lastError = '';
    extractState.lastStatus = (stdout || 'Extract selesai!').trim();
  });
}

function handleExtractRawData(req, res) {
  if (extractState.running) {
    sendJson(res, 200, { success: true, running: true, message: 'Proses extract sedang berjalan...' });
    return;
  }
  if (!fs.existsSync(EXTRACT_SCRIPT_PATH)) {
    sendJson(res, 404, { success: false, error: 'Script extract_raw_data.py tidak ditemukan.' });
    return;
  }
  startExtractProcess(null, false);
  sendJson(res, 200, { success: true, running: true, message: 'Extract Raw Data dimulai di background...' });
}

function handleExtractRawUpload(req, res) {
  if (extractState.running) {
    sendJson(res, 409, { success: false, error: 'Proses extract lain sedang berjalan. Tunggu sampai selesai.' });
    return;
  }
  if (!fs.existsSync(EXTRACT_SCRIPT_PATH)) {
    sendJson(res, 404, { success: false, error: 'Script extract_raw_data.py tidak ditemukan.' });
    return;
  }
  if (!fs.existsSync(RAW_EXTRACT_DIR)) {
    fs.mkdirSync(RAW_EXTRACT_DIR, { recursive: true });
  }
  const uploadPath = path.join(RAW_EXTRACT_DIR, '_uploaded_raw.xlsx');
  const writeStream = fs.createWriteStream(uploadPath);
  let totalBytes = 0;

  req.on('data', (chunk) => {
    totalBytes += chunk.length;
  });

  req.on('error', (err) => {
    writeStream.destroy();
    try { if (fs.existsSync(uploadPath)) fs.unlinkSync(uploadPath); } catch (_) {}
    if (!res.headersSent) sendJson(res, 400, { success: false, error: 'Upload terputus: ' + err.message });
  });

  writeStream.on('error', (err) => {
    if (!res.headersSent) sendJson(res, 500, { success: false, error: 'Gagal menyimpan file upload: ' + err.message });
  });

  writeStream.on('finish', () => {
    if (totalBytes === 0) {
      try { if (fs.existsSync(uploadPath)) fs.unlinkSync(uploadPath); } catch (_) {}
      sendJson(res, 400, { success: false, error: 'File upload kosong.' });
      return;
    }
    startExtractProcess(uploadPath, true);
    sendJson(res, 200, {
      success: true,
      running: true,
      uploadedBytes: totalBytes,
      message: 'File diterima, proses extract dimulai di server...',
    });
  });

  req.pipe(writeStream);
}

function handleExtractRawStatus(req, res) {
  sendJson(res, 200, { success: true, ...extractState });
}

async function handleToolApi(req, res, requestUrl) {
  const { pathname } = requestUrl;

  if (req.method === 'GET' && pathname === '/api/img') {
    await handleImageProxy(req, res, requestUrl);
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/default-data') {
    const defaultFile = path.join(DATA_DIR, 'default-links.txt');
    const text = fs.existsSync(defaultFile) ? fs.readFileSync(defaultFile, 'utf8') : '';
    sendJson(res, 200, { success: true, text });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/img-meta-batch') {
    await handleImageMetaBatch(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/problem-detail') {
    await handleJfsProblemDetail(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/damaged-query') {
    await handleJfsDamagedQuery(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/second-code') {
    await handleJfsSecondCode(req, res);
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/raw-options') {
    await handleRawOptions(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/raw-search') {
    await handleRawSearch(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/extract-raw-data') {
    handleExtractRawData(req, res);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/extract-raw-upload') {
    handleExtractRawUpload(req, res);
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/extract-raw-data/status') {
    handleExtractRawStatus(req, res);
    return true;
  }

  return false;
}

if (require.main === module) {
  const server = http.createServer(async (req, res) => {
    const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const { pathname } = requestUrl;

    if (await handleToolApi(req, res, requestUrl)) {
      return;
    }

    if (req.method === 'GET') {
      serveStatic(res, pathname);
      return;
    }

    sendJson(res, 405, { error: 'Method tidak didukung' });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Problem Foto Viewer aktif di http://localhost:${PORT}`);
  });
}

module.exports = {
  handleToolApi,
  PUBLIC_DIR,
};
