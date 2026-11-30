const token = localStorage.getItem('ct_token');
const user = JSON.parse(localStorage.getItem('ct_user') || 'null');

if (!token || !user) {
  window.location.href = '/index.html';
}

document.getElementById('orgBadge').textContent = `${user.org_name} (${user.role.toUpperCase()})`;
document.getElementById('walletBadge').textContent = `Wallet: ${user.wallet}`;

if (user.role === 'plantation') {
  document.getElementById('plantationCreatePanel').classList.remove('hidden');
  const dateInput = document.getElementById('newHarvestDate');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }
}

let toastTimer = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimestamp(ts) {
  if (!ts) return '-';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return escapeHtml(ts);
  return date.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });
}

function getStatusBadgeClass(status) {
  switch (status) {
    case 'Completed':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'ShippedToWarehouse':
    case 'ShippedToSupermarket':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    case 'HarvestedAndPacked':
    case 'ReceivedAtWarehouse':
      return 'bg-teal-500/20 text-teal-300 border-teal-500/40';
    default:
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  }
}

function showToast(message, isError = false) {
  const toast = document.getElementById('statusToast');
  if (!toast) return;
  toast.textContent = message;
  toast.className = isError
    ? 'rounded-xl px-4 py-3 text-sm font-medium border bg-rose-950/70 text-rose-300 border-rose-800'
    : 'rounded-xl px-4 py-3 text-sm font-medium border bg-emerald-950/70 text-emerald-300 border-emerald-800';
  toast.classList.remove('hidden');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 5000);
}

async function copyTxHash(txHash, btn) {
  try {
    await navigator.clipboard.writeText(txHash);
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = 'Tersalin!';
      setTimeout(() => { btn.textContent = prev; }, 1500);
    }
    showToast('Transaction Hash berhasil disalin ke clipboard.');
  } catch {
    showToast('Gagal menyalin otomatis. Silakan salin manual dari kotak hash.', true);
  }
}

function logout() {
  localStorage.clear();
  window.location.href = '/index.html';
}

function suggestNextTrackingNumber(batches) {
  const input = document.getElementById('newTrackingNumber');
  if (!input || !Array.isArray(batches) || batches.length === 0) return;
  const existing = new Set(batches.map((b) => b.tracking_number));
  let idx = batches.length + 1;
  while (existing.has(`CT-2026-${String(idx).padStart(3, '0')}`)) {
    idx++;
  }
  input.value = `CT-2026-${String(idx).padStart(3, '0')}`;
}

async function loadBatches() {
  const container = document.getElementById('batchesContainer');
  try {
    const res = await fetch('/api/batches', {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (res.status === 401) {
      logout();
      return;
    }

    const batches = await res.json();
    if (!res.ok) {
      throw new Error(batches.error || 'Gagal memuat data batch');
    }

    container.innerHTML = '';

    if (batches.length === 0) {
      container.innerHTML = `
        <div class="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400 text-sm">
          Belum ada batch pengiriman tercatat.
        </div>`;
      return;
    }

    if (user.role === 'plantation') {
      suggestNextTrackingNumber(batches);
    }

    batches.forEach(batch => {
      const itemsHtml = (batch.items || []).map(item => `
        <div class="bg-slate-950 p-3 rounded-lg border border-slate-800 flex justify-between items-center">
          <div>
            <p class="font-semibold text-sm">${escapeHtml(item.fruit_name)}</p>
            <p class="text-xs text-slate-400">Awal: ${escapeHtml(item.quantity_kg)} kg</p>
          </div>
          <div class="text-right">
            <span class="text-xs px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800">
              Terverifikasi: ${escapeHtml(item.verified_kg)} kg
            </span>
          </div>
        </div>
      `).join('');

      const historyHtml = (batch.histories || []).map(h => `
        <div class="border-l-2 border-emerald-500 pl-3 py-1">
          <p class="text-xs font-bold text-emerald-400">${escapeHtml(h.status)} — <span class="text-slate-300">${escapeHtml(h.location)}</span></p>
          <p class="text-xs text-slate-400">${escapeHtml(h.notes)}</p>
          <p class="text-[11px] text-slate-500">${formatTimestamp(h.timestamp)} (${escapeHtml(h.actor_role)})</p>
        </div>
      `).join('');

      const txHtml = (batch.transactions || []).map(tx => `
        <div class="text-xs bg-slate-950 p-2.5 rounded border border-slate-800 font-mono break-all">
          <div class="flex justify-between items-center text-amber-400 font-sans font-semibold mb-1">
            <span>${escapeHtml(tx.action)}</span>
            <div class="flex items-center gap-2">
              <span>Block #${escapeHtml(tx.block_number)}</span>
              <button type="button" onclick="copyTxHash('${escapeHtml(tx.tx_hash)}', this)"
                class="px-2 py-0.5 text-[10px] rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition">
                Salin
              </button>
            </div>
          </div>
          <p class="text-slate-400 text-[11px]">Hash: ${escapeHtml(tx.tx_hash)}</p>
          <p class="text-emerald-500 font-sans text-[11px] mt-0.5">${escapeHtml(tx.status)}</p>
        </div>
      `).join('');

      const actionButtons = renderRoleActions(batch);

      const card = document.createElement('div');
      card.className = 'bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-lg space-y-5';
      card.innerHTML = `
        <div class="flex flex-wrap justify-between items-start gap-4 border-b border-slate-800 pb-4">
          <div>
            <div class="flex items-center gap-3">
              <h3 class="text-xl font-bold text-white">${escapeHtml(batch.tracking_number)}</h3>
              <span class="px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeClass(batch.status)}">
                ${escapeHtml(batch.status)}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-1">
              Asal: <b>${escapeHtml(batch.plantation_name)}</b> → Gudang: <b>${escapeHtml(batch.warehouse_name)}</b> → Tujuan: <b>${escapeHtml(batch.supermarket_name)}</b>
            </p>
            <p class="text-xs text-slate-400 mt-0.5">
              Panen: ${escapeHtml(batch.harvest_date)} | Kondisi: ${escapeHtml(batch.condition_note)} | Lokasi Penyimpanan: <span class="text-emerald-400">${escapeHtml(batch.storage_location)}</span>
            </p>
          </div>
          <div class="text-right">
            <p class="text-2xl font-bold text-emerald-400">${escapeHtml(batch.total_weight_kg)} kg</p>
            <p class="text-[11px] font-mono text-slate-500">Doc Hash: ${escapeHtml((batch.offchain_hash || '').slice(0, 24))}...</p>
          </div>
        </div>

        <!-- Komposisi Buah -->
        <div>
          <h4 class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-2">Komposisi Buah-buahan Campuran (${(batch.items || []).length} Jenis)</h4>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3">${itemsHtml}</div>
        </div>

        <!-- Panel Aksi Organisasi -->
        ${actionButtons}

        <!-- Riwayat & Blockchain -->
        <div class="grid md:grid-cols-2 gap-6 pt-2">
          <div>
            <h4 class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3">Riwayat Tracking Distribusi</h4>
            <div class="space-y-3">${historyHtml}</div>
          </div>
          <div>
            <h4 class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-3">Bukti Transaksi Blockchain</h4>
            <div class="space-y-2 max-h-60 overflow-y-auto">${txHtml}</div>
          </div>
        </div>
      `;
      container.appendChild(card);
    });
  } catch (err) {
    container.innerHTML = `
      <div class="bg-rose-950/40 border border-rose-800 rounded-xl p-6 text-center space-y-3">
        <p class="text-sm text-rose-300 font-medium">${escapeHtml(err.message || 'Gagal memuat data dari server')}</p>
        <button type="button" onclick="loadBatches()" class="px-4 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-200 border border-slate-700">
          Coba Lagi
        </button>
      </div>`;
  }
}

function renderRoleActions(batch) {
  const weightLabel = `${Number(batch.total_weight_kg)} kg`;
  const fruitCount = (batch.items || []).length;

  if (user.role === 'plantation') {
    if (batch.status === 'Created') {
      return `<div class="bg-slate-800/60 p-4 rounded-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm">Tahap 1: Catat proses panen & pengemasan sebelum pengiriman.</span>
        <button type="button" onclick="updateStatus(${batch.id}, 'HarvestedAndPacked', 'Perkebunan A', 'Panen selesai & dikemas dalam crate berventilasi', null, this)"
          class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-slate-950 font-semibold rounded-lg text-xs transition">
          Catat Panen & Pengemasan
        </button>
      </div>`;
    }
    if (batch.status === 'HarvestedAndPacked') {
      return `<div class="bg-slate-800/60 p-4 rounded-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm">Tahap 2: Kirim batch ke Gudang Distribusi B.</span>
        <button type="button" onclick="updateStatus(${batch.id}, 'ShippedToWarehouse', 'Perjalanan ke Gudang B', 'Armada truk berpendingin berangkat menuju Gudang Distribusi B', null, this)"
          class="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 font-semibold rounded-lg text-xs transition">
          Kirim Batch ke Gudang
        </button>
      </div>`;
    }
  }

  if (user.role === 'warehouse') {
    if (batch.status === 'ShippedToWarehouse') {
      return `<div class="bg-slate-800/60 p-4 rounded-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm">Tahap 3: Terima batch & verifikasi total berat ${escapeHtml(weightLabel)} di Gudang B.</span>
        <button type="button" onclick="updateStatus(${batch.id}, 'ReceivedAtWarehouse', 'Gudang Distribusi B', 'Diterima di Gudang B. Kuantitas ${fruitCount} jenis buah (${escapeHtml(weightLabel)}) sesuai & kondisi segar', 'Cold Storage Zone B-04', this)"
          class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-slate-950 font-semibold rounded-lg text-xs transition">
          Terima & Verifikasi Kuantitas
        </button>
      </div>`;
    }
    if (batch.status === 'ReceivedAtWarehouse') {
      return `<div class="bg-slate-800/60 p-4 rounded-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm">Tahap 4: Kirim batch dari Cold Storage Zone B-04 ke Supermarket C.</span>
        <button type="button" onclick="updateStatus(${batch.id}, 'ShippedToSupermarket', 'Perjalanan ke Supermarket C', 'Dikirim dari Cold Storage Zone B-04 menuju Supermarket C', 'Dalam Pengiriman ke Supermarket', this)"
          class="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 font-semibold rounded-lg text-xs transition">
          Kirim ke Supermarket
        </button>
      </div>`;
    }
  }

  if (user.role === 'supermarket') {
    if (batch.status === 'ShippedToSupermarket') {
      return `<div class="bg-slate-800/60 p-4 rounded-lg border border-slate-700 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm">Tahap Final: Cocokkan jumlah (${escapeHtml(weightLabel)}) & konfirmasi penerimaan di Supermarket C.</span>
        <button type="button" onclick="updateStatus(${batch.id}, 'Completed', 'Supermarket C', 'Produk diterima & diverifikasi lengkap oleh Supermarket C. Siklus Selesai.', 'Display Buah Segar Supermarket C', this)"
          class="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-slate-950 font-semibold rounded-lg text-xs transition">
          Konfirmasi Penerimaan (Completed)
        </button>
      </div>`;
    }
  }

  return '';
}

async function updateStatus(batchId, status, location, notes, storage_location = null, btn = null) {
  const originalText = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Memproses...';
  }

  try {
    const res = await fetch(`/api/batches/${batchId}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ status, location, notes, storage_location })
    });

    if (res.status === 401) {
      logout();
      return;
    }

    const data = await res.json();
    if (res.ok) {
      showToast(`${data.message} (TX: ${data.txHash.slice(0, 18)}...)`);
      await loadBatches();
    } else {
      showToast(data.error || 'Gagal memperbarui status', true);
    }
  } catch {
    showToast('Gagal menghubungi server saat memperbarui status.', true);
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }
}

document.getElementById('createBatchForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('createBatchBtn');
  const rawItems = [
    { fruit_name: 'Pisang', quantity_kg: Number(document.getElementById('qtyPisang').value) },
    { fruit_name: 'Mangga', quantity_kg: Number(document.getElementById('qtyMangga').value) },
    { fruit_name: 'Jeruk', quantity_kg: Number(document.getElementById('qtyJeruk').value) },
    { fruit_name: 'Apel', quantity_kg: Number(document.getElementById('qtyApel').value) }
  ];
  const items = rawItems.filter((i) => Number.isFinite(i.quantity_kg) && i.quantity_kg > 0);

  if (items.length === 0) {
    showToast('Minimal satu jenis buah harus memiliki berat lebih dari 0 kg.', true);
    return;
  }

  const payload = {
    tracking_number: document.getElementById('newTrackingNumber').value.trim(),
    harvest_date: document.getElementById('newHarvestDate').value,
    condition_note: document.getElementById('newCondition').value.trim(),
    items
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan & Mencatat...';
  }

  try {
    const res = await fetch('/api/batches', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    if (res.status === 401) {
      logout();
      return;
    }

    const data = await res.json();
    if (res.ok) {
      showToast(`${data.message} (TX: ${data.txHash.slice(0, 18)}...)`);
      await loadBatches();
    } else {
      showToast(data.error || 'Gagal membuat batch baru', true);
    }
  } catch {
    showToast('Gagal menghubungi server saat membuat batch.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan & Catat ke Blockchain';
    }
  }
});

loadBatches();
