const STORAGE_TOKEN_KEY = 'pfv_jfs_authtoken_v1';
const DEFAULT_TOKEN = '';

const state = {
  currentPage: 1,
  totalPages: 1,
  totalRecords: 0,
  records: [],
};

const el = {
  tokenInput: document.getElementById('tokenInput'),
  regionInput: document.getElementById('regionInput'),
  enableSelect: document.getElementById('enableSelect'),
  sizeSelect: document.getElementById('sizeSelect'),
  loadBtn: document.getElementById('loadBtn'),
  exportPageBtn: document.getElementById('exportPageBtn'),
  exportAllBtn: document.getElementById('exportAllBtn'),
  statusText: document.getElementById('statusText'),
  searchInput: document.getElementById('searchInput'),
  pagination: document.getElementById('pagination'),
  tableBody: document.getElementById('tableBody'),
  statTotal: document.getElementById('statTotal'),
  statShown: document.getElementById('statShown'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getFilteredRecords() {
  const q = el.searchInput.value.trim().toLowerCase();
  if (!q) return state.records;
  return state.records.filter((r) =>
    [r.code, r.centerName, r.centerCode, r.networkName, r.province, r.city, r.area, r.township]
      .join(' ')
      .toLowerCase()
      .includes(q)
  );
}

function renderTable() {
  const rows = getFilteredRecords();
  el.statTotal.textContent = String(state.totalRecords);
  el.statShown.textContent = String(rows.length);

  if (rows.length === 0) {
    el.tableBody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:24px;">Tidak ada data yang cocok.</td></tr>';
    return;
  }

  const offset = (state.currentPage - 1) * Number(el.sizeSelect.value);
  el.tableBody.innerHTML = rows
    .map(
      (r, idx) => `
      <tr>
        <td>${offset + idx + 1}</td>
        <td><strong>${escapeHtml(r.code)}</strong></td>
        <td>${escapeHtml(r.centerName || '-')}</td>
        <td>${escapeHtml(r.centerCode || '-')}</td>
        <td>${escapeHtml(r.networkName || '-')}</td>
        <td>${escapeHtml(r.province || '-')}</td>
        <td>${escapeHtml(r.city || '-')}</td>
        <td>${escapeHtml(r.area || '-')}</td>
        <td>${escapeHtml(r.township || '-')}</td>
        <td>${escapeHtml(r.updateTime || r.modifiedTime || '-')}</td>
      </tr>`
    )
    .join('');
}

function renderPagination() {
  el.pagination.innerHTML = '';
  if (state.totalPages <= 1) return;

  const mkBtn = (label, page, disabled = false, active = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `page-btn${active ? ' active' : ''}`;
    b.textContent = label;
    b.disabled = disabled;
    b.addEventListener('click', () => loadPage(page));
    return b;
  };

  el.pagination.appendChild(mkBtn('‹ Prev', state.currentPage - 1, state.currentPage === 1));
  const start = Math.max(1, state.currentPage - 2);
  const end = Math.min(state.totalPages, state.currentPage + 2);
  for (let p = start; p <= end; p++) {
    el.pagination.appendChild(mkBtn(String(p), p, false, p === state.currentPage));
  }
  el.pagination.appendChild(mkBtn('Next ›', state.currentPage + 1, state.currentPage === state.totalPages));
}

async function loadPage(page = 1) {
  const authtoken = el.tokenInput.value.trim();
  if (!authtoken) {
    el.statusText.textContent = 'Isi authtoken JFS terlebih dahulu.';
    return;
  }
  localStorage.setItem(STORAGE_TOKEN_KEY, authtoken);

  el.loadBtn.disabled = true;
  el.statusText.textContent = `Memuat halaman ${page}...`;

  try {
    const resp = await fetch('/api/jfs/second-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authtoken,
        current: page,
        size: Number(el.sizeSelect.value),
        region: el.regionInput.value.trim(),
        isEnable: el.enableSelect.value,
        fetchAll: false,
      }),
    });
    const json = await resp.json();
    if (!json.success || !json.data) {
      throw new Error(json.error || 'Gagal memuat data');
    }

    state.currentPage = Number(json.data.current || page);
    state.totalPages = Number(json.data.pages || 1);
    state.totalRecords = Number(json.data.total || 0);
    state.records = json.data.records || [];

    el.statusText.textContent = `Halaman ${state.currentPage}/${state.totalPages} dimuat (${state.records.length} baris).`;
    renderTable();
    renderPagination();
  } catch (err) {
    el.statusText.textContent = `Error: ${err.message}`;
  } finally {
    el.loadBtn.disabled = false;
  }
}

function exportRecordsToExcel(records, filename) {
  if (!window.XLSX) {
    alert('Library Excel (XLSX) belum termuat.');
    return;
  }
  const rows = records.map((r, idx) => ({
    No: idx + 1,
    'Kode Rute': r.code || '',
    'GW / Center': r.centerName || '',
    'Kode GW': r.centerCode || '',
    'Gerai': r.networkName || '',
    'Kode Gerai': r.networkCode || '',
    'Pick Network': r.pickNetworkCode || '',
    'Send Center': r.sendCenterName || '',
    'Provinsi': r.province || '',
    'Kota / Kabupaten': r.city || '',
    'Kecamatan': r.area || '',
    'Kelurahan': r.township || '',
    'Kode Pos': r.zipcode || '',
    'Status Aktif': r.isEnable === 1 ? 'Aktif' : 'Nonaktif',
    'Dibuat Oleh': r.createByName || '',
    'Waktu Dibuat': r.createTime || '',
    'Waktu Update': r.updateTime || r.modifiedTime || '',
    'Catatan': r.remark || '',
  }));

  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'NineCode');
  window.XLSX.writeFile(wb, filename);
}

async function exportAllExcel() {
  const authtoken = el.tokenInput.value.trim();
  if (!authtoken) {
    el.statusText.textContent = 'Isi authtoken JFS terlebih dahulu.';
    return;
  }
  localStorage.setItem(STORAGE_TOKEN_KEY, authtoken);

  el.exportAllBtn.disabled = true;
  el.statusText.textContent = 'Mengambil semua data NineCode dari JFS (mohon tunggu)...';

  try {
    const resp = await fetch('/api/jfs/second-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authtoken,
        region: el.regionInput.value.trim(),
        isEnable: el.enableSelect.value,
        fetchAll: true,
      }),
    });
    const json = await resp.json();
    if (!json.success || !Array.isArray(json.records)) {
      throw new Error(json.error || 'Gagal mengambil semua data');
    }

    const stamp = new Date().toISOString().slice(0, 10);
    exportRecordsToExcel(json.records, `JFS_NineCode_All_${stamp}.xlsx`);
    el.statusText.textContent = `Berhasil export ${json.records.length} data ke Excel!`;
  } catch (err) {
    el.statusText.textContent = `Error export: ${err.message}`;
  } finally {
    el.exportAllBtn.disabled = false;
  }
}

el.loadBtn.addEventListener('click', () => loadPage(1));
el.sizeSelect.addEventListener('change', () => loadPage(1));
el.searchInput.addEventListener('input', renderTable);
el.exportPageBtn.addEventListener('click', () => {
  const rows = getFilteredRecords();
  if (rows.length === 0) {
    el.statusText.textContent = 'Belum ada data di tabel untuk di-export.';
    return;
  }
  exportRecordsToExcel(rows, `JFS_NineCode_Page_${state.currentPage}.xlsx`);
});
el.exportAllBtn.addEventListener('click', exportAllExcel);

el.tokenInput.value = localStorage.getItem(STORAGE_TOKEN_KEY) || DEFAULT_TOKEN;
loadPage(1);
