const STORAGE_NOTES_KEY = 'pfv_item_notes_v1';
const STORAGE_TOKEN_KEY = 'pfv_jfs_authtoken_v1';
const DEFAULT_TOKEN = '';

const state = {
  items: [],
  filteredItems: [],
  currentPage: 1,
  pageSize: 20,
  notes: loadNotes(),
  loadedSet: new Set(),
  failedSet: new Set(),
  flatPhotos: [],
  lbIndex: -1,
  lbScale: 1,
  lbRotate: 0,
};

const el = {
  linksInput: document.getElementById('linksInput'),
  parseLinksBtn: document.getElementById('parseLinksBtn'),
  loadDefaultBtn: document.getElementById('loadDefaultBtn'),
  clearLinksBtn: document.getElementById('clearLinksBtn'),
  jfsTokenInput: document.getElementById('jfsTokenInput'),
  jfsWaybillsInput: document.getElementById('jfsWaybillsInput'),
  fetchJfsBtn: document.getElementById('fetchJfsBtn'),
  jfsStatusText: document.getElementById('jfsStatusText'),
  fileInput: document.getElementById('fileInput'),
  toggleInputBtn: document.getElementById('toggleInputBtn'),
  inputPanel: document.getElementById('inputPanel'),
  printBtn: document.getElementById('printBtn'),
  searchInput: document.getElementById('searchInput'),
  dateFilter: document.getElementById('dateFilter'),
  timeFrom: document.getElementById('timeFrom'),
  timeTo: document.getElementById('timeTo'),
  sortOrder: document.getElementById('sortOrder'),
  extFilter: document.getElementById('extFilter'),
  pageSizeSelect: document.getElementById('pageSizeSelect'),
  resetFilterBtn: document.getElementById('resetFilterBtn'),
  metaSyncStatus: document.getElementById('metaSyncStatus'),
  pagination: document.getElementById('pagination'),
  bottomToolbar: document.getElementById('bottomToolbar'),
  paginationBottom: document.getElementById('paginationBottom'),
  pageInfoBottom: document.getElementById('pageInfoBottom'),
  scrollTopBtn: document.getElementById('scrollTopBtn'),
  galleryList: document.getElementById('galleryList'),
  emptyState: document.getElementById('emptyState'),
  statItems: document.getElementById('statItems'),
  statPhotos: document.getElementById('statPhotos'),
  statLoaded: document.getElementById('statLoaded'),
  statFailed: document.getElementById('statFailed'),
  statFailWrap: document.getElementById('statFailWrap'),
  lightbox: document.getElementById('lightbox'),
  lbBackdrop: document.getElementById('lbBackdrop'),
  lbClose: document.getElementById('lbClose'),
  lbImg: document.getElementById('lbImg'),
  lbTitle: document.getElementById('lbTitle'),
  lbMeta: document.getElementById('lbMeta'),
  lbDownload: document.getElementById('lbDownload'),
  lbPrev: document.getElementById('lbPrev'),
  lbNext: document.getElementById('lbNext'),
  lbRotateLeft: document.getElementById('lbRotateLeft'),
  lbRotateRight: document.getElementById('lbRotateRight'),
  lbZoomIn: document.getElementById('lbZoomIn'),
  lbZoomOut: document.getElementById('lbZoomOut'),
  lbZoomReset: document.getElementById('lbZoomReset'),
};

function loadNotes() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_NOTES_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveNote(key, val) {
  state.notes[key] = val;
  try {
    localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(state.notes));
  } catch {}
}

function extractUrlInfo(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const pathParam = u.searchParams.get('path') || u.pathname.replace(/^\/+/, '');
    const parts = pathParam.split('/').filter(Boolean);
    const filename = parts[parts.length - 1] || 'foto.png';
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '-';
    const extMatch = filename.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
    return { url: rawUrl, path: pathParam, folder, filename, ext };
  } catch {
    return { url: rawUrl, path: '-', folder: '-', filename: 'foto.png', ext: 'png' };
  }
}

function parseRawTextToItems(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const items = [];
  // Split quoted multi-line blocks ("...") or fallback to line-by-line
  const quotedBlocks = [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1].trim()).filter(Boolean);

  if (quotedBlocks.length > 0 && !text.includes('\t')) {
    quotedBlocks.forEach((block, idx) => {
      const urls = [...block.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((m) => m[0]);
      if (urls.length === 0) return;
      const photos = urls.map((u, pIdx) => ({ ...extractUrlInfo(u), stage: `Foto ${pIdx + 1}` }));
      items.push({
        id: `item-${idx + 1}`,
        index: idx + 1,
        mode: 'links',
        title: `Paket #${idx + 1}`,
        folder: photos[0].folder,
        extraCols: [],
        photos,
      });
    });
    return items;
  }

  // Handle TSV / CSV / plain lines (possibly with quotes spanning lines)
  const rows = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      cur += ch;
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (cur.trim()) rows.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) rows.push(cur);

  rows.forEach((row, idx) => {
    const urls = [...row.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((m) => m[0]);
    if (urls.length === 0) return;
    const cols = row
      .split('\t')
      .map((c) => c.replace(/^"|"$/g, '').trim())
      .filter((c) => c && !/^https?:\/\//i.test(c));
    const repairCode = cols.find((c) => /^(XFGD|PPC)\d+$/i.test(c)) || '';
    const waybillCol =
      cols.find((c) => /^\d{10,15}$/.test(c)) ||
      cols.find((c) => /^[A-Z0-9]{8,20}$/i.test(c) && c !== repairCode) ||
      '';
    const photos = urls.map((u, pIdx) => ({ ...extractUrlInfo(u), stage: `Foto ${pIdx + 1}` }));
    items.push({
      id: `item-${idx + 1}`,
      index: idx + 1,
      mode: 'links',
      waybillNo: waybillCol,
      code: repairCode,
      title: waybillCol
        ? `Resi ${waybillCol}`
        : repairCode
          ? repairCode
          : cols[0] || `Paket #${idx + 1}`,
      folder: photos[0].folder,
      extraCols: cols,
      photos,
    });
  });

  return items;
}

function proxyImgUrl(rawUrl, download = false, filename = '') {
  const params = new URLSearchParams({ url: rawUrl });
  if (download) params.set('download', '1');
  if (filename) params.set('filename', filename);
  return `/api/img?${params.toString()}`;
}

function updateStats() {
  const totalPhotos = state.filteredItems.reduce((acc, it) => acc + it.photos.length, 0);
  el.statItems.textContent = String(state.filteredItems.length);
  el.statPhotos.textContent = String(totalPhotos);
  el.statLoaded.textContent = String(state.loadedSet.size);
  el.statFailed.textContent = String(state.failedSet.size);
  el.statFailWrap.style.display = state.failedSet.size > 0 ? 'inline-flex' : 'none';
}

function getWibParts(dateInput) {
  if (!dateInput) return null;
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map = {};
  parts.forEach((p) => (map[p.type] = p.value));
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    ts: d.getTime(),
    date: `${map.year}-${map.month}-${map.day}`,
    time: `${hour}:${map.minute}`,
  };
}

let metaSyncRunId = 0;
async function syncAllPhotoMetadata(items) {
  const runId = ++metaSyncRunId;
  const allUrls = [];
  items.forEach((it) => it.photos.forEach((p) => { if (!p.lastModifiedRaw) allUrls.push(p.url); }));
  const uniqueUrls = [...new Set(allUrls)];
  if (uniqueUrls.length === 0) {
    el.metaSyncStatus.textContent = '';
    return;
  }

  let done = 0;
  const CHUNK = 60;
  for (let i = 0; i < uniqueUrls.length; i += CHUNK) {
    if (runId !== metaSyncRunId) return;
    const chunk = uniqueUrls.slice(i, i + CHUNK);
    el.metaSyncStatus.textContent = `Cek jam foto: ${done}/${uniqueUrls.length}...`;
    try {
      const resp = await fetch('/api/img-meta-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: chunk }),
      });
      const data = await resp.json();
      if (runId !== metaSyncRunId) return;
      if (data && data.success && data.meta) {
        items.forEach((it) => {
          it.photos.forEach((p) => {
            const m = data.meta[p.url];
            if (m && m.lastModified) {
              p.lastModifiedRaw = m.lastModified;
              p.lastModified = formatWibDate(m.lastModified);
              p.wibParts = getWibParts(m.lastModified);
              if (m.size) p.fileSize = formatBytes(m.size);
            }
          });
        });
      }
    } catch {}
    done += chunk.length;
  }

  if (runId === metaSyncRunId) {
    el.metaSyncStatus.textContent = `Jam siap (${uniqueUrls.length} foto)`;
    applyFilters(false);
  }
}

function normalizeTime24(val) {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 2) {
    const h = Math.min(23, Number(digits));
    return `${String(h).padStart(2, '0')}:00`;
  }
  const h = Math.min(23, Number(digits.slice(0, 2)));
  const m = Math.min(59, Number(digits.slice(2, 4).padEnd(2, '0')));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getTimeFilterValue(inputEl) {
  const raw = inputEl.value.trim();
  if (!raw) return '';
  const m = raw.match(/^(\d{1,2})[:.](\d{2})$/);
  if (m) {
    const h = Math.min(23, Number(m[1]));
    const min = Math.min(59, Number(m[2]));
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  if (/^\d{3,4}$/.test(raw)) return normalizeTime24(raw);
  return '';
}

function applyFilters(resetPage = true) {
  const q = el.searchInput.value.trim().toLowerCase().replace(/\./g, ':');
  const ext = el.extFilter.value;
  const dateVal = el.dateFilter.value;
  const timeFrom = getTimeFilterValue(el.timeFrom);
  const timeTo = getTimeFilterValue(el.timeTo);
  const sortOrder = el.sortOrder.value;

  state.filteredItems = state.items
    .map((item) => {
      const filteredPhotos = item.photos.filter((p) => {
        if (ext !== 'all') {
          const matchExt = ext === 'jpg' ? (p.ext === 'jpg' || p.ext === 'jpeg') : p.ext === ext;
          if (!matchExt) return false;
        }
        if (dateVal || timeFrom || timeTo) {
          const wp = p.wibParts || getWibParts(item.scanTime || item.createTime);
          if (!wp) return false;
          if (dateVal && wp.date !== dateVal) return false;
          if (timeFrom && wp.time < timeFrom) return false;
          if (timeTo && wp.time > timeTo) return false;
        }
        return true;
      });

      if (filteredPhotos.length === 0) return null;

      if (q) {
        const note = (state.notes[item.id] || '').toLowerCase();
        const hay = [
          `#${item.index}`,
          item.title,
          item.waybillNo || '',
          item.code || '',
          item.description || '',
          item.receiveNetwork || '',
          item.registrationNetwork || '',
          item.problemCategory || '',
          item.scanTime || '',
          item.createTime || '',
          note,
          ...item.extraCols,
          ...filteredPhotos.map((p) => `${p.filename} ${p.lastModified || ''} ${p.wibParts ? `${p.wibParts.date} ${p.wibParts.time}` : ''}`),
        ]
          .join(' ')
          .toLowerCase()
          .replace(/\./g, ':');
        if (!hay.includes(q)) return null;
      }

      const maxTs = Math.max(0, ...filteredPhotos.map((p) => p.wibParts?.ts || 0));
      return { ...item, photos: filteredPhotos, maxTs };
    })
    .filter(Boolean);

  if (sortOrder === 'newest') {
    state.filteredItems.sort((a, b) => b.maxTs - a.maxTs);
  } else if (sortOrder === 'oldest') {
    state.filteredItems.sort((a, b) => (a.maxTs || Infinity) - (b.maxTs || Infinity));
  }

  if (resetPage) state.currentPage = 1;
  renderGallery();
}

function renderPaginationInto(container, totalPages) {
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const mkBtn = (label, page, disabled = false, active = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `page-btn${active ? ' active' : ''}`;
    b.textContent = label;
    b.disabled = disabled;
    b.addEventListener('click', () => {
      state.currentPage = page;
      renderGallery();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    return b;
  };

  container.appendChild(mkBtn('‹ Prev', state.currentPage - 1, state.currentPage === 1));
  const start = Math.max(1, state.currentPage - 2);
  const end = Math.min(totalPages, state.currentPage + 2);
  for (let p = start; p <= end; p++) {
    container.appendChild(mkBtn(String(p), p, false, p === state.currentPage));
  }
  container.appendChild(mkBtn('Next ›', state.currentPage + 1, state.currentPage === totalPages));
}

function renderPagination(totalPages, startIdx, shownCount) {
  renderPaginationInto(el.pagination, totalPages);
  renderPaginationInto(el.paginationBottom, totalPages);

  if (state.filteredItems.length === 0) {
    el.bottomToolbar.style.display = 'none';
  } else {
    el.bottomToolbar.style.display = 'flex';
    const from = startIdx + 1;
    const to = startIdx + shownCount;
    el.pageInfoBottom.textContent = `Menampilkan ${from}–${to} dari ${state.filteredItems.length} item (Halaman ${state.currentPage}/${totalPages})`;
  }
}

function formatWibDate(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).replace('.', ':') + ' WIB';
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

let photoObserver = null;
function getPhotoObserver() {
  if (photoObserver) return photoObserver;
  if (!('IntersectionObserver' in window)) return null;
  photoObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const fn = entry.target._loadPhoto;
        if (fn) {
          entry.target._loadPhoto = null;
          photoObserver.unobserve(entry.target);
          fn();
        }
      });
    },
    { rootMargin: '300px' }
  );
  return photoObserver;
}

function renderGallery() {
  const sizeVal = el.pageSizeSelect.value;
  const pageSize = sizeVal === 'all' ? state.filteredItems.length || 1 : Number(sizeVal);
  const totalPages = Math.max(1, Math.ceil(state.filteredItems.length / pageSize));
  if (state.currentPage > totalPages) state.currentPage = totalPages;

  const startIdx = (state.currentPage - 1) * pageSize;
  const pageItems = state.filteredItems.slice(startIdx, startIdx + pageSize);

  el.galleryList.innerHTML = '';
  el.emptyState.style.display = pageItems.length === 0 ? 'block' : 'none';
  renderPagination(totalPages, startIdx, pageItems.length);

  state.flatPhotos = [];
  pageItems.forEach((item) => {
    const card = document.createElement('article');
    card.className = 'item-card';

    const header = document.createElement('div');
    header.className = 'item-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'item-title';
    const latestPhotoDate = item.photos.find((p) => p.lastModified)?.lastModified;
    titleWrap.innerHTML = `
      <span class="badge badge-accent">#${item.index}</span>
      ${item.waybillNo ? `<span class="badge badge-resi">Resi: ${escapeHtml(item.waybillNo)}</span>` : ''}
      ${item.code ? `<span class="badge badge-kode">Kode: ${escapeHtml(item.code)}</span>` : ''}
      ${!item.waybillNo && !item.code ? `<strong>${escapeHtml(item.title)}</strong>` : ''}
      <span class="badge badge-ok">${item.photos.length} Foto</span>
      <span class="badge">${escapeHtml(item.folder || '-')}</span>
      ${latestPhotoDate ? `<span class="badge">🕒 ${escapeHtml(latestPhotoDate)}</span>` : ''}
    `;

    if (item.waybillNo) {
      const copyResiBtn = document.createElement('button');
      copyResiBtn.type = 'button';
      copyResiBtn.className = 'btn btn-primary btn-sm';
      copyResiBtn.textContent = 'Salin Resi';
      copyResiBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.waybillNo);
          copyResiBtn.textContent = 'Resi Tersalin!';
          setTimeout(() => (copyResiBtn.textContent = 'Salin Resi'), 1200);
        } catch {}
      });
      titleWrap.appendChild(copyResiBtn);
    }

    if (item.code) {
      const copyCodeBtn = document.createElement('button');
      copyCodeBtn.type = 'button';
      copyCodeBtn.className = 'btn btn-secondary btn-sm';
      copyCodeBtn.textContent = 'Salin Kode';
      copyCodeBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.code);
          copyCodeBtn.textContent = 'Kode Tersalin!';
          setTimeout(() => (copyCodeBtn.textContent = 'Salin Kode'), 1200);
        } catch {}
      });
      titleWrap.appendChild(copyCodeBtn);
    }

    const noteWrap = document.createElement('div');
    noteWrap.className = 'note-box';
    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.placeholder = 'Catatan / No. Resi (opsional)...';
    noteInput.value = state.notes[item.id] || '';
    noteInput.addEventListener('input', () => saveNote(item.id, noteInput.value));
    noteWrap.appendChild(noteInput);

    header.appendChild(titleWrap);
    header.appendChild(noteWrap);
    card.appendChild(header);

    const detailGrid = document.createElement('div');
    detailGrid.className = 'detail-grid';
    if (item.mode === 'jfs') {
      detailGrid.innerHTML = `
        <div class="detail-kv"><span>No. Resi (Waybill)</span><strong>${escapeHtml(item.waybillNo)}</strong></div>
        <div class="detail-kv"><span>Gerai Penerima</span><strong>${escapeHtml(item.receiveNetwork)}</strong></div>
        <div class="detail-kv"><span>Gerai Pendaftar</span><strong>${escapeHtml(item.registrationNetwork)}</strong></div>
        <div class="detail-kv"><span>Kategori Kendala</span><strong>${escapeHtml(item.problemCategory)}</strong></div>
        <div class="detail-kv"><span>Sub-Jenis</span><strong>${escapeHtml(item.problemSubType)}</strong></div>
        <div class="detail-kv"><span>Deskripsi</span><strong>${escapeHtml(item.description)}</strong></div>
        <div class="detail-kv"><span>Pelapor</span><strong>${escapeHtml(item.createByName)} (${escapeHtml(item.registrantPhone)})</strong></div>
        <div class="detail-kv"><span>Waktu Scan / Lapor</span><strong>${escapeHtml(item.scanTime)} / ${escapeHtml(item.createTime)}</strong></div>
        ${item.coordinates ? `<div class="detail-kv"><span>Koordinat</span><strong>${escapeHtml(item.coordinates)}</strong></div>` : ''}
      `;
    } else {
      const filesSummary = item.photos.map((p) => p.filename).join(', ');
      detailGrid.innerHTML = `
        ${item.waybillNo ? `<div class="detail-kv"><span>No. Resi (Waybill)</span><strong>${escapeHtml(item.waybillNo)}</strong></div>` : ''}
        ${item.code ? `<div class="detail-kv"><span>Kode Perbaikan / PPC</span><strong>${escapeHtml(item.code)}</strong></div>` : ''}
        <div class="detail-kv"><span>Bucket / Folder</span><strong>${escapeHtml(item.folder)}</strong></div>
        <div class="detail-kv"><span>Jumlah Foto</span><strong>${item.photos.length} file</strong></div>
        <div class="detail-kv"><span>Format</span><strong>${[...new Set(item.photos.map((p) => p.ext.toUpperCase()))].join(', ')}</strong></div>
        ${item.extraCols.length > 0 ? `<div class="detail-kv"><span>Info Tambahan</span><strong>${escapeHtml(item.extraCols.join(' | '))}</strong></div>` : ''}
        <div class="detail-kv" style="grid-column: 1 / -1"><span>Daftar File</span><strong>${escapeHtml(filesSummary)}</strong></div>
      `;
    }
    card.appendChild(detailGrid);

    const photoGrid = document.createElement('div');
    photoGrid.className = 'photo-grid';

    item.photos.forEach((photo) => {
      const flatIdx = state.flatPhotos.length;
      state.flatPhotos.push({ item, photo });

      const pCard = document.createElement('div');
      pCard.className = 'photo-card';

      const thumb = document.createElement('div');
      thumb.className = 'photo-thumb';
      thumb.innerHTML = `
        <span class="photo-stage">${escapeHtml(photo.stage)}</span>
        <span class="photo-ext">${escapeHtml(photo.ext)}</span>
      `;

      const img = document.createElement('img');
      img.alt = photo.filename;

      const dimsEl = document.createElement('div');
      dimsEl.className = 'photo-dims';
      dimsEl.textContent = 'Menunggu antrian...';

      const dateEl = document.createElement('div');
      dateEl.className = 'photo-dims';
      dateEl.textContent = `Update: ${photo.lastModified || '-'}`;

      const loadPhotoWithMeta = async () => {
        dimsEl.textContent = 'Memuat foto...';
        try {
          const resp = await fetch(proxyImgUrl(photo.url, false, photo.filename));
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const lastMod = resp.headers.get('X-Last-Modified') || '';
          const fileSize = resp.headers.get('X-File-Size') || '';
          const blob = await resp.blob();
          const objUrl = URL.createObjectURL(blob);

          photo.lastModified = lastMod ? formatWibDate(lastMod) : '-';
          photo.fileSize = formatBytes(fileSize || blob.size);
          dateEl.textContent = `Update: ${photo.lastModified}`;

          img.onload = () => {
            state.loadedSet.add(photo.url);
            state.failedSet.delete(photo.url);
            photo.resolution = `${img.naturalWidth} × ${img.naturalHeight} px`;
            dimsEl.textContent = `${photo.resolution} • ${photo.fileSize}`;
            updateStats();
          };
          img.onerror = () => {
            state.failedSet.add(photo.url);
            thumb.innerHTML = `<div class="photo-err">Gagal memuat foto.</div>`;
            dimsEl.textContent = 'Gagal dimuat';
            updateStats();
          };
          img.src = objUrl;
        } catch {
          state.failedSet.add(photo.url);
          thumb.innerHTML = `<div class="photo-err">Gagal memuat foto.<br/>Coba refresh atau cek koneksi.</div>`;
          dimsEl.textContent = 'Gagal dimuat';
          updateStats();
        }
      };

      const obs = getPhotoObserver();
      if (obs) {
        pCard._loadPhoto = loadPhotoWithMeta;
        obs.observe(pCard);
      } else {
        loadPhotoWithMeta();
      }

      thumb.addEventListener('click', () => openLightbox(flatIdx));
      thumb.appendChild(img);

      const info = document.createElement('div');
      info.className = 'photo-info';
      info.innerHTML = `<div class="photo-filename" title="${escapeHtml(photo.filename)}">${escapeHtml(photo.filename)}</div>`;
      info.appendChild(dimsEl);
      info.appendChild(dateEl);

      const actions = document.createElement('div');
      actions.className = 'photo-actions';

      const dlBtn = document.createElement('a');
      dlBtn.className = 'btn btn-secondary btn-sm';
      dlBtn.href = proxyImgUrl(photo.url, true, photo.filename);
      dlBtn.download = photo.filename;
      dlBtn.textContent = 'Download';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-sm';
      copyBtn.textContent = 'Salin Link';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(photo.url);
          copyBtn.textContent = 'Tersalin!';
          setTimeout(() => (copyBtn.textContent = 'Salin Link'), 1200);
        } catch {}
      });

      actions.appendChild(dlBtn);
      actions.appendChild(copyBtn);
      info.appendChild(actions);

      pCard.appendChild(thumb);
      pCard.appendChild(info);
      photoGrid.appendChild(pCard);
    });

    card.appendChild(photoGrid);
    el.galleryList.appendChild(card);
  });

  updateStats();
}

function openLightbox(idx) {
  if (idx < 0 || idx >= state.flatPhotos.length) return;
  state.lbIndex = idx;
  state.lbScale = 1;
  state.lbRotate = 0;

  const { item, photo } = state.flatPhotos[idx];
  el.lbImg.src = proxyImgUrl(photo.url, false, photo.filename);
  el.lbTitle.textContent = `${item.title} — ${photo.stage}`;
  el.lbDownload.href = proxyImgUrl(photo.url, true, photo.filename);
  el.lbDownload.download = photo.filename;
  applyLbTransform();

  el.lbMeta.innerHTML = `
    <h3>Detail Foto</h3>
    ${item.waybillNo ? `
      <div class="meta-row">
        <span>No. Resi (Waybill)</span>
        <strong>${escapeHtml(item.waybillNo)}</strong>
        <div style="margin-top:6px">
          <button class="btn btn-primary btn-sm" id="lbCopyResiBtn" type="button">Salin Resi</button>
        </div>
      </div>` : ''}
    ${item.code ? `
      <div class="meta-row">
        <span>Kode Perbaikan / PPC</span>
        <strong>${escapeHtml(item.code)}</strong>
        <div style="margin-top:6px">
          <button class="btn btn-secondary btn-sm" id="lbCopyCodeBtn" type="button">Salin Kode</button>
        </div>
      </div>` : ''}
    <div class="meta-row"><span>Item</span><strong>#${item.index} (${escapeHtml(item.title)})</strong></div>
    <div class="meta-row"><span>Nama File</span><strong>${escapeHtml(photo.filename)}</strong></div>
    <div class="meta-row"><span>Folder</span><strong>${escapeHtml(photo.folder || '-')}</strong></div>
    <div class="meta-row"><span>Format</span><strong>${escapeHtml((photo.ext || '').toUpperCase())}</strong></div>
    <div class="meta-row"><span>Update Foto</span><strong>${escapeHtml(photo.lastModified || '-')}</strong></div>
    <div class="meta-row"><span>Ukuran / Resolusi</span><strong>${escapeHtml(photo.fileSize || '-')} / ${escapeHtml(photo.resolution || '-')}</strong></div>
    ${item.description ? `<div class="meta-row"><span>Deskripsi</span><strong>${escapeHtml(item.description)}</strong></div>` : ''}
    <div class="meta-row"><span>URL Asli</span><strong>${escapeHtml(photo.url)}</strong></div>
  `;

  const lbCopyResiBtn = document.getElementById('lbCopyResiBtn');
  if (lbCopyResiBtn) {
    lbCopyResiBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.waybillNo);
        lbCopyResiBtn.textContent = 'Resi Tersalin!';
        setTimeout(() => (lbCopyResiBtn.textContent = 'Salin Resi'), 1200);
      } catch {}
    });
  }
  const lbCopyCodeBtn = document.getElementById('lbCopyCodeBtn');
  if (lbCopyCodeBtn) {
    lbCopyCodeBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.code);
        lbCopyCodeBtn.textContent = 'Kode Tersalin!';
        setTimeout(() => (lbCopyCodeBtn.textContent = 'Salin Kode'), 1200);
      } catch {}
    });
  }

  el.lightbox.classList.add('open');
  el.lightbox.setAttribute('aria-hidden', 'false');
}

function closeLightbox() {
  el.lightbox.classList.remove('open');
  el.lightbox.setAttribute('aria-hidden', 'true');
  el.lbImg.src = '';
}

function applyLbTransform() {
  el.lbImg.style.transform = `scale(${state.lbScale}) rotate(${state.lbRotate}deg)`;
  el.lbZoomReset.textContent = `${Math.round(state.lbScale * 100)}%`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadDefaultData() {
  try {
    const res = await fetch('/api/default-data');
    const data = await res.json();
    if (data && data.text) {
      el.linksInput.value = data.text;
      state.items = parseRawTextToItems(data.text);
      applyFilters();
      syncAllPhotoMetadata(state.items);
    }
  } catch (err) {
    console.error('Gagal memuat data bawaan:', err);
  }
}

async function fetchJfsDetails() {
  const authtoken = el.jfsTokenInput.value.trim();
  const waybills = el.jfsWaybillsInput.value
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!authtoken || waybills.length === 0) {
    el.jfsStatusText.textContent = 'Isi authtoken dan minimal 1 nomor resi.';
    return;
  }

  localStorage.setItem(STORAGE_TOKEN_KEY, authtoken);
  el.fetchJfsBtn.disabled = true;
  el.jfsStatusText.textContent = `Mengambil data ${waybills.length} resi dari JFS...`;

  try {
    const res = await fetch('/api/jfs/problem-detail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authtoken, waybillNos: waybills }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Gagal mengambil data JFS');

    const jfsItems = [];
    let counter = 1;
    data.results.forEach((r) => {
      if (!r.success || !Array.isArray(r.records)) return;
      r.records.forEach((rec) => {
        const photos = (rec.photos || []).map((p) => ({
          ...extractUrlInfo(p.url),
          stage: p.stage || 'Foto',
        }));
        jfsItems.push({
          ...rec,
          id: `jfs-${rec.waybillNo}-${counter}`,
          index: counter++,
          mode: 'jfs',
          title: `Resi ${rec.waybillNo}`,
          folder: photos[0]?.folder || 'PROBLEM_REGISTER',
          extraCols: [],
          photos,
        });
      });
    });

    if (jfsItems.length === 0) {
      el.jfsStatusText.textContent = 'Data tidak ditemukan atau token kedaluwarsa.';
      return;
    }

    state.items = jfsItems;
    el.jfsStatusText.textContent = `Berhasil memuat ${jfsItems.length} record dari JFS.`;
    applyFilters();
    syncAllPhotoMetadata(state.items);
  } catch (err) {
    el.jfsStatusText.textContent = `Error: ${err.message}`;
  } finally {
    el.fetchJfsBtn.disabled = false;
  }
}

// Event Listeners
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

el.toggleInputBtn.addEventListener('click', () => el.inputPanel.classList.toggle('collapsed'));
el.printBtn.addEventListener('click', () => window.print());
el.scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
el.parseLinksBtn.addEventListener('click', () => {
  state.items = parseRawTextToItems(el.linksInput.value);
  applyFilters();
  syncAllPhotoMetadata(state.items);
});
el.loadDefaultBtn.addEventListener('click', loadDefaultData);
el.clearLinksBtn.addEventListener('click', () => {
  el.linksInput.value = '';
  state.items = [];
  el.metaSyncStatus.textContent = '';
  applyFilters();
});
el.fetchJfsBtn.addEventListener('click', fetchJfsDetails);
el.fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    el.linksInput.value = String(reader.result || '');
    state.items = parseRawTextToItems(el.linksInput.value);
    applyFilters();
    syncAllPhotoMetadata(state.items);
  };
  reader.readAsText(file);
});

el.searchInput.addEventListener('input', () => applyFilters(true));
el.dateFilter.addEventListener('change', () => applyFilters(true));
[el.timeFrom, el.timeTo].forEach((inp) => {
  inp.addEventListener('input', () => applyFilters(true));
  inp.addEventListener('blur', () => {
    const norm = getTimeFilterValue(inp);
    if (norm) inp.value = norm;
    applyFilters(true);
  });
});
el.sortOrder.addEventListener('change', () => applyFilters(true));
el.extFilter.addEventListener('change', () => applyFilters(true));
el.resetFilterBtn.addEventListener('click', () => {
  el.searchInput.value = '';
  el.dateFilter.value = '';
  el.timeFrom.value = '';
  el.timeTo.value = '';
  el.sortOrder.value = 'default';
  el.extFilter.value = 'all';
  applyFilters(true);
});
el.pageSizeSelect.addEventListener('change', () => {
  state.currentPage = 1;
  renderGallery();
});

el.lbBackdrop.addEventListener('click', closeLightbox);
el.lbClose.addEventListener('click', closeLightbox);
el.lbPrev.addEventListener('click', () => openLightbox((state.lbIndex - 1 + state.flatPhotos.length) % state.flatPhotos.length));
el.lbNext.addEventListener('click', () => openLightbox((state.lbIndex + 1) % state.flatPhotos.length));
el.lbRotateLeft.addEventListener('click', () => { state.lbRotate -= 90; applyLbTransform(); });
el.lbRotateRight.addEventListener('click', () => { state.lbRotate += 90; applyLbTransform(); });
el.lbZoomIn.addEventListener('click', () => { state.lbScale = Math.min(4, state.lbScale + 0.25); applyLbTransform(); });
el.lbZoomOut.addEventListener('click', () => { state.lbScale = Math.max(0.25, state.lbScale - 0.25); applyLbTransform(); });
el.lbZoomReset.addEventListener('click', () => { state.lbScale = 1; state.lbRotate = 0; applyLbTransform(); });

document.addEventListener('keydown', (e) => {
  if (!el.lightbox.classList.contains('open')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') el.lbPrev.click();
  else if (e.key === 'ArrowRight') el.lbNext.click();
  else if (e.key === 'r') el.lbRotateRight.click();
  else if (e.key === 'R') el.lbRotateLeft.click();
});

// Init (mulai kosong, tanpa memuat data default secara otomatis)
el.jfsTokenInput.value = localStorage.getItem(STORAGE_TOKEN_KEY) || DEFAULT_TOKEN;
el.jfsWaybillsInput.value = '';
applyFilters();
