const state = {
  headers: [],
  rows: [],
};

const el = {
  waybillsInput: document.getElementById('waybillsInput'),
  waybillModeSelect: document.getElementById('waybillModeSelect'),
  sheetSelect: document.getElementById('sheetSelect'),
  gatewayAsalInput: document.getElementById('gatewayAsalInput'),
  gatewayTujuanInput: document.getElementById('gatewayTujuanInput'),
  outletPembukaInput: document.getElementById('outletPembukaInput'),
  outletTujuanInput: document.getElementById('outletTujuanInput'),
  nextStopInput: document.getElementById('nextStopInput'),
  limitSelect: document.getElementById('limitSelect'),
  searchBtn: document.getElementById('searchBtn'),
  copyAllAwbBtn: document.getElementById('copyAllAwbBtn'),
  exportBtn: document.getElementById('exportBtn'),
  resetBtn: document.getElementById('resetBtn'),
  statusText: document.getElementById('statusText'),
  tableBody: document.getElementById('tableBody'),
  statTotal: document.getElementById('statTotal'),
  statShown: document.getElementById('statShown'),
  statTime: document.getElementById('statTime'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTable() {
  if (state.rows.length === 0) {
    el.tableBody.innerHTML = '<tr><td colspan="20" style="text-align:center;color:var(--muted);padding:24px;">Tidak ada data yang cocok.</td></tr>';
    return;
  }

  el.tableBody.innerHTML = state.rows
    .map((item, idx) => {
      const c = item.cols || [];
      const wb = c[0] || '';
      return `
      <tr>
        <td>${idx + 1}</td>
        <td><span class="badge">${escapeHtml(item.sheet)}</span></td>
        <td><button class="copy-wb" type="button" data-wb="${escapeHtml(wb)}" title="Klik untuk salin">${escapeHtml(wb)}</button></td>
        <td>${escapeHtml(c[1] || '-')}</td>
        <td><strong>${escapeHtml(c[2] || '-')}</strong></td>
        <td>${escapeHtml(c[3] || '-')}</td>
        <td>${escapeHtml(c[4] || '-')}</td>
        <td>${escapeHtml(c[5] || '-')}</td>
        <td>${escapeHtml(c[6] || '-')}</td>
        <td>${escapeHtml(c[7] || '-')}</td>
        <td>${escapeHtml(c[8] || '-')}</td>
        <td>${escapeHtml(c[9] || '-')}</td>
        <td>${escapeHtml(c[10] || '-')}</td>
        <td>${escapeHtml(c[11] || '-')}</td>
        <td>${escapeHtml(c[12] || '-')}</td>
        <td>${escapeHtml(c[13] || '-')}</td>
        <td>${escapeHtml(c[14] || '-')}</td>
        <td>${escapeHtml(c[15] || '-')}</td>
        <td>${escapeHtml(c[16] || '-')}</td>
        <td>${escapeHtml(c[17] || '-')}</td>
      </tr>`;
    })
    .join('');

  el.tableBody.querySelectorAll('.copy-wb').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const wb = btn.dataset.wb || '';
      try {
        await navigator.clipboard.writeText(wb);
        const orig = btn.textContent;
        btn.textContent = 'Tersalin!';
        setTimeout(() => (btn.textContent = orig), 900);
      } catch {}
    });
  });
}

async function runSearch() {
  const payload = {
    waybills: el.waybillsInput.value.trim(),
    waybillMode: el.waybillModeSelect.value,
    sheetFile: el.sheetSelect.value,
    outletPembuka: el.outletPembukaInput.value.trim(),
    nextStop: el.nextStopInput.value.trim(),
    gatewayAsal: el.gatewayAsalInput.value.trim(),
    gatewayTujuan: el.gatewayTujuanInput.value.trim(),
    outletTujuan: el.outletTujuanInput.value.trim(),
    limit: Number(el.limitSelect.value),
  };

  el.searchBtn.disabled = true;
  el.statusText.textContent = 'Mencari spesifik di Raw Data...';

  try {
    const resp = await fetch('/api/raw-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await resp.json();
    if (!json.success) throw new Error(json.error || 'Gagal mencari data');

    state.headers = json.headers || [];
    state.rows = json.rows || [];
    el.statTotal.textContent = Number(json.totalMatched || 0).toLocaleString('id-ID');
    el.statShown.textContent = Number(json.returnedCount || 0).toLocaleString('id-ID');
    el.statTime.textContent = `${(Number(json.elapsedMs || 0) / 1000).toFixed(2)} dtk`;

    const extra =
      json.totalMatched > json.returnedCount
        ? ` (ditampilkan ${json.returnedCount.toLocaleString('id-ID')} baris pertama — naikkan Maksimal Baris kalau perlu lebih)`
        : '';
    el.statusText.textContent = `Ketemu ${Number(json.totalMatched).toLocaleString('id-ID')} data dari ${json.filesScanned} file dalam ${(json.elapsedMs / 1000).toFixed(2)} detik${extra}.`;
    renderTable();
  } catch (err) {
    el.statusText.textContent = `Error: ${err.message}`;
  } finally {
    el.searchBtn.disabled = false;
  }
}

function exportExcel() {
  if (!window.XLSX) {
    alert('Library Excel belum termuat.');
    return;
  }
  if (state.rows.length === 0) {
    el.statusText.textContent = 'Belum ada hasil pencarian untuk di-download.';
    return;
  }

  const outRows = state.rows.map((item, idx) => {
    const obj = { No: idx + 1, 'Sumber Sheet': item.sheet };
    for (let i = 0; i < 18; i++) {
      const h = state.headers[i] || `Kolom_${i + 1}`;
      obj[h] = item.cols[i] || '';
    }
    return obj;
  });

  const ws = window.XLSX.utils.json_to_sheet(outRows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, 'Hasil_Raw_Data');
  const stamp = new Date().toISOString().slice(0, 10);
  window.XLSX.writeFile(wb, `Hasil_Cari_RawData_${stamp}.xlsx`);
}

async function copyAllAwb() {
  if (state.rows.length === 0) {
    el.statusText.textContent = 'Belum ada hasil pencarian untuk disalin AWB-nya.';
    return;
  }
  const uniqueAwbs = [...new Set(state.rows.map((r) => (r.cols?.[0] || '').trim()).filter(Boolean))];
  if (uniqueAwbs.length === 0) {
    el.statusText.textContent = 'Tidak ada nomor AWB pada hasil pencarian.';
    return;
  }
  try {
    await navigator.clipboard.writeText(uniqueAwbs.join('\n'));
    const orig = el.copyAllAwbBtn.textContent;
    el.copyAllAwbBtn.textContent = `Tersalin (${uniqueAwbs.length})`;
    el.statusText.textContent = `${uniqueAwbs.length.toLocaleString('id-ID')} nomor AWB sesuai hasil pencarian berhasil disalin.`;
    setTimeout(() => (el.copyAllAwbBtn.textContent = orig), 1500);
  } catch {
    el.statusText.textContent = 'Gagal menyalin ke clipboard.';
  }
}

el.searchBtn.addEventListener('click', runSearch);
el.copyAllAwbBtn.addEventListener('click', copyAllAwb);
el.exportBtn.addEventListener('click', exportExcel);
el.resetBtn.addEventListener('click', () => {
  [
    el.waybillsInput,
    el.gatewayAsalInput,
    el.gatewayTujuanInput,
    el.outletPembukaInput,
    el.outletTujuanInput,
    el.nextStopInput,
  ].forEach((i) => (i.value = ''));
  el.sheetSelect.value = '';
  state.rows = [];
  el.statTotal.textContent = '0';
  el.statShown.textContent = '0';
  el.statTime.textContent = '-';
  el.statusText.textContent = 'Filter direset.';
  renderTable();
});

document.querySelectorAll('input').forEach((inp) => {
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });
});

function fillDatalist(listId, values) {
  const dl = document.getElementById(listId);
  if (!dl || !Array.isArray(values)) return;
  const frag = document.createDocumentFragment();
  for (const val of values) {
    if (!val) continue;
    const opt = document.createElement('option');
    opt.value = val;
    frag.appendChild(opt);
  }
  dl.innerHTML = '';
  dl.appendChild(frag);
}

async function loadRawOptions() {
  try {
    const res = await fetch('/api/raw-options');
    const data = await res.json();
    if (!res.ok || !data.success || !data.options) return;
    fillDatalist('dlOutletPembuka', data.options.outletPembuka);
    fillDatalist('dlNextStop', data.options.nextStop);
    fillDatalist('dlGatewayAsal', data.options.gatewayAsal);
    fillDatalist('dlGatewayTujuan', data.options.gatewayTujuan);
    fillDatalist('dlOutletTujuan', data.options.outletTujuan);
    el.statusText.innerHTML = 'Daftar pilihan siap. Isi minimal 1 kolom pencarian lalu klik <strong>Cari</strong>.';
  } catch (err) {
    el.statusText.textContent = 'Isi minimal 1 kolom pencarian lalu klik Cari.';
  }
}

loadRawOptions();

function startExtractPolling(triggerBtn, defaultLabel) {
  const poll = setInterval(async () => {
    try {
      const stRes = await fetch('/api/extract-raw-data/status');
      const st = await stRes.json();
      if (!st.running) {
        clearInterval(poll);
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = defaultLabel;
        }
        if (st.lastError) {
          el.statusText.textContent = 'Extract gagal: ' + st.lastError;
        } else {
          el.statusText.textContent = 'Extract selesai! Memuat ulang daftar dropdown...';
          await loadRawOptions();
        }
      }
    } catch (_) {}
  }, 2500);
}

const extractRawBtn = document.getElementById('extractRawBtn');
if (extractRawBtn) {
  extractRawBtn.addEventListener('click', async () => {
    extractRawBtn.disabled = true;
    extractRawBtn.textContent = 'Extracting...';
    el.statusText.textContent = 'Menjalankan extract_raw_data.py di server...';
    try {
      const startRes = await fetch('/api/extract-raw-data', { method: 'POST' });
      const startData = await startRes.json();
      if (!startRes.ok || !startData.success) {
        throw new Error(startData.error || 'Gagal memulai extract');
      }
      const poll = setInterval(async () => {
        try {
          const stRes = await fetch('/api/extract-raw-data/status');
          const st = await stRes.json();
          if (!st.running) {
            clearInterval(poll);
            extractRawBtn.disabled = false;
            extractRawBtn.textContent = 'Extract Raw';
            if (st.lastError) {
              el.statusText.textContent = 'Extract gagal: ' + st.lastError;
            } else {
              el.statusText.textContent = 'Extract selesai! Memuat ulang daftar dropdown...';
              await loadRawOptions();
            }
          }
        } catch (_) {}
      }, 2500);
      startExtractPolling(extractRawBtn, 'Extract Server');
    } catch (err) {
      extractRawBtn.disabled = false;
      extractRawBtn.textContent = 'Extract Raw';
      extractRawBtn.textContent = 'Extract Server';
      el.statusText.textContent = 'Error extract: ' + err.message;
    }
  });
}

const uploadExtractBtn = document.getElementById('uploadExtractBtn');
const uploadExtractInput = document.getElementById('uploadExtractInput');
if (uploadExtractBtn && uploadExtractInput) {
  uploadExtractBtn.addEventListener('click', () => uploadExtractInput.click());
  uploadExtractInput.addEventListener('change', () => {
    const file = uploadExtractInput.files && uploadExtractInput.files[0];
    uploadExtractInput.value = '';
    if (!file) return;

    uploadExtractBtn.disabled = true;
    uploadExtractBtn.textContent = 'Uploading 0%...';
    el.statusText.textContent = `Mengunggah ${file.name} ke server...`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/extract-raw-upload', true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    xhr.upload.onprogress = (evt) => {
      if (!evt.lengthComputable) return;
      const pct = Math.round((evt.loaded / evt.total) * 100);
      const loadedMb = (evt.loaded / 1048576).toFixed(1);
      const totalMb = (evt.total / 1048576).toFixed(1);
      uploadExtractBtn.textContent = `Uploading ${pct}%...`;
      el.statusText.textContent = `Mengunggah ${file.name}: ${pct}% (${loadedMb} / ${totalMb} MB)...`;
    };

    xhr.onload = () => {
      try {
        const resData = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && resData.success) {
          uploadExtractBtn.textContent = 'Extracting...';
          el.statusText.textContent = 'File diterima server! Sedang menjalankan extract_raw_data.py...';
          startExtractPolling(uploadExtractBtn, 'Upload & Extract (.xlsx)');
        } else {
          throw new Error(resData.error || `HTTP ${xhr.status}`);
        }
      } catch (err) {
        uploadExtractBtn.disabled = false;
        uploadExtractBtn.textContent = 'Upload & Extract (.xlsx)';
        el.statusText.textContent = 'Gagal upload: ' + err.message;
      }
    };

    xhr.onerror = () => {
      uploadExtractBtn.disabled = false;
      uploadExtractBtn.textContent = 'Upload & Extract (.xlsx)';
      el.statusText.textContent = 'Koneksi upload terputus.';
    };

    xhr.send(file);
  });
}
