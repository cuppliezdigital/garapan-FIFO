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

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = requestUrl;

  if (req.method === 'GET' && pathname === '/api/img') {
    await handleImageProxy(req, res, requestUrl);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/default-data') {
    const defaultFile = path.join(DATA_DIR, 'default-links.txt');
    const text = fs.existsSync(defaultFile) ? fs.readFileSync(defaultFile, 'utf8') : '';
    sendJson(res, 200, { success: true, text });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/img-meta-batch') {
    await handleImageMetaBatch(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/problem-detail') {
    await handleJfsProblemDetail(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/damaged-query') {
    await handleJfsDamagedQuery(req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/jfs/second-code') {
    await handleJfsSecondCode(req, res);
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
