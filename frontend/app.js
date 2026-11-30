const token = localStorage.getItem('ct_token');
const user = JSON.parse(localStorage.getItem('ct_user') || 'null');

if (!token || !user) {
  window.location.href = '/index.html';
} else {
  document.getElementById('orgBadge').textContent = `${user.org_name} (${user.role.toUpperCase()})`;
  document.getElementById('walletBadge').textContent = `Wallet: ${user.wallet}`;

  const dropdownOrgEl = document.getElementById('dropdownOrgName');
  const dropdownWalletEl = document.getElementById('dropdownWallet');
  const avatarInitialsEl = document.getElementById('userAvatarInitials');
  if (dropdownOrgEl) dropdownOrgEl.textContent = `${user.org_name} (${user.role.toUpperCase()})`;
  if (dropdownWalletEl) dropdownWalletEl.textContent = user.wallet || '';
  if (avatarInitialsEl && user.org_name) {
    const initials = user.org_name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    avatarInitialsEl.textContent = initials || 'CT';
  }

  if (user.role === 'plantation') {
    document.getElementById('plantationCreatePanel').classList.remove('hidden');
    document.getElementById('navCreateBatch')?.classList.remove('hidden');
    const dateInput = document.getElementById('newHarvestDate');
    if (dateInput && !dateInput.value) {
      dateInput.value = new Date().toISOString().slice(0, 10);
    }
  }
}

let allBatches = [];
let toastTimer = null;
let sidebarCollapsed = localStorage.getItem('ct_sidebar_collapsed') === 'true';

function applySidebarCollapse() {
  const sidebar = document.getElementById('appSidebar');
  if (!sidebar) return;
  sidebar.classList.toggle('w-[60px]', sidebarCollapsed);
  sidebar.classList.toggle('w-[252px]', !sidebarCollapsed);
  sidebar.querySelectorAll('.sidebar-label').forEach((el) => {
    el.classList.toggle('lg:hidden', sidebarCollapsed);
  });
}

applySidebarCollapse();

function toggleCollapseSidebar() {
  sidebarCollapsed = !sidebarCollapsed;
  localStorage.setItem('ct_sidebar_collapsed', String(sidebarCollapsed));
  applySidebarCollapse();
}

function setMobileSidebar(open) {
  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (!sidebar || !backdrop) return;
  sidebar.classList.toggle('-translate-x-full', !open);
  sidebar.classList.toggle('translate-x-0', open);
  backdrop.classList.toggle('hidden', !open);
}

function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('ct_theme', isDark ? 'dark' : 'light');
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
}

function toggleUserMenu() {
  document.getElementById('userMenuDropdown')?.classList.toggle('hidden');
}

document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('userMenuDropdown');
  const btn = document.getElementById('userMenuBtn');
  if (dropdown && btn && !dropdown.contains(e.target) && !btn.contains(e.target)) {
    dropdown.classList.add('hidden');
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    document.getElementById('batchSearchInput')?.focus();
  }
});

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
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30';
    case 'ShippedToWarehouse':
    case 'ShippedToSupermarket':
      return 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30';
    case 'HarvestedAndPacked':
    case 'ReceivedAtWarehouse':
      return 'bg-primary/15 text-primary border-primary/30';
    default:
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30';
  }
}

function showToast(message, isError = false) {
  const toast = document.getElementById('statusToast');
  if (!toast) return;
  toast.textContent = message;
  toast.className = isError
    ? 'rounded-xl px-4 py-3 text-sm font-medium border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
    : 'rounded-xl px-4 py-3 text-sm font-medium border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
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
  localStorage.removeItem('ct_token');
  localStorage.removeItem('ct_user');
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

function updateSummaryStats(batches) {
  const totalBatches = batches.length;
  const totalWeight = batches.reduce((sum, b) => sum + Number(b.total_weight_kg || 0), 0);
  const completedCount = batches.filter((b) => b.status === 'Completed').length;
  const totalTx = batches.reduce((sum, b) => sum + (b.transactions || []).length, 0);

  const elBatches = document.getElementById('statTotalBatches');
  const elWeight = document.getElementById('statTotalWeight');
  const elCompleted = document.getElementById('statCompletedBatches');
  const elTx = document.getElementById('statTotalTx');
  const elSideBadge = document.getElementById('sidebarBatchCount');

  if (elBatches) elBatches.textContent = totalBatches;
  if (elWeight) elWeight.textContent = `${totalWeight.toLocaleString('id-ID')} kg`;
  if (elCompleted) elCompleted.textContent = completedCount;
  if (elTx) elTx.textContent = totalTx;
  if (elSideBadge) elSideBadge.textContent = totalBatches;
}

function renderBatches(batches) {
  const container = document.getElementById('batchesContainer');
  container.innerHTML = '';

  if (batches.length === 0) {
    container.innerHTML = `
      <div class="dropx-card p-10 text-center text-sm text-[var(--muted-foreground)]">
        Belum ada batch pengiriman yang cocok.
      </div>`;
    return;
  }

  batches.forEach((batch) => {
    const itemsHtml = (batch.items || []).map((item) => `
      <div class="rounded-lg border bg-[var(--muted)]/50 p-3 flex justify-between items-center">
        <div>
          <p class="font-semibold text-sm">${escapeHtml(item.fruit_name)}</p>
          <p class="text-xs text-[var(--muted-foreground)]">Awal: ${escapeHtml(item.quantity_kg)} kg</p>
        </div>
        <div class="text-right">
          <span class="inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Terverifikasi: ${escapeHtml(item.verified_kg)} kg
          </span>
        </div>
      </div>
    `).join('');

    const historyHtml = (batch.histories || []).map((h) => `
      <div class="relative border-l-2 border-primary/50 pl-4 py-1">
        <span class="absolute -left-[5px] top-2 h-2 w-2 rounded-full bg-primary"></span>
        <p class="text-xs font-semibold text-primary">${escapeHtml(h.status)} — <span class="text-[var(--foreground)]">${escapeHtml(h.location)}</span></p>
        <p class="text-xs text-[var(--muted-foreground)] mt-0.5">${escapeHtml(h.notes)}</p>
        <p class="text-[11px] text-[var(--muted-foreground)] opacity-80 mt-0.5">${formatTimestamp(h.timestamp)} (${escapeHtml(h.actor_role)})</p>
      </div>
    `).join('');

    const txHtml = (batch.transactions || []).map((tx) => `
      <div class="rounded-lg border bg-[var(--muted)]/50 p-3 text-xs font-mono break-all">
        <div class="flex justify-between items-center font-sans font-semibold mb-1">
          <span class="text-primary">${escapeHtml(tx.action)}</span>
          <div class="flex items-center gap-2">
            <span class="text-[var(--muted-foreground)]">Block #${escapeHtml(tx.block_number)}</span>
            <button type="button" onclick="copyTxHash('${escapeHtml(tx.tx_hash)}', this)"
              class="rounded-md border bg-[var(--card)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:border-primary/40 hover:text-primary">
              Salin
            </button>
          </div>
        </div>
        <p class="text-[var(--muted-foreground)] text-[11px]">Hash: ${escapeHtml(tx.tx_hash)}</p>
        <p class="text-emerald-600 dark:text-emerald-400 font-sans text-[11px] font-medium mt-1">${escapeHtml(tx.status)}</p>
      </div>
    `).join('');

    const actionButtons = renderRoleActions(batch);

    const card = document.createElement('div');
    card.className = 'dropx-card p-6 space-y-5 animate-fade-in-up';
    card.innerHTML = `
      <div class="flex flex-wrap justify-between items-start gap-4 border-b pb-4">
        <div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h3 class="text-lg font-bold tracking-tight">${escapeHtml(batch.tracking_number)}</h3>
            <span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadgeClass(batch.status)}">
              ${escapeHtml(batch.status)}
            </span>
          </div>
          <p class="text-xs text-[var(--muted-foreground)] mt-1.5">
            Asal: <b class="text-[var(--foreground)]">${escapeHtml(batch.plantation_name)}</b> → Gudang: <b class="text-[var(--foreground)]">${escapeHtml(batch.warehouse_name)}</b> → Tujuan: <b class="text-[var(--foreground)]">${escapeHtml(batch.supermarket_name)}</b>
          </p>
          <p class="text-xs text-[var(--muted-foreground)] mt-1">
            Panen: ${escapeHtml(batch.harvest_date)} | Kondisi: ${escapeHtml(batch.condition_note)} | Lokasi Penyimpanan: <span class="font-medium text-emerald-600 dark:text-emerald-400">${escapeHtml(batch.storage_location)}</span>
          </p>
        </div>
        <div class="text-right">
          <p class="text-2xl font-bold text-primary">${escapeHtml(batch.total_weight_kg)} kg</p>
          <p class="text-[11px] font-mono text-[var(--muted-foreground)]">Doc Hash: ${escapeHtml((batch.offchain_hash || '').slice(0, 24))}...</p>
        </div>
      </div>

      <!-- Komposisi Buah -->
      <div>
        <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-2.5">Komposisi Buah-buahan Campuran (${(batch.items || []).length} Jenis)</h4>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">${itemsHtml}</div>
      </div>

      <!-- Panel Aksi Organisasi -->
      ${actionButtons}

      <!-- Riwayat & Blockchain -->
      <div class="grid md:grid-cols-2 gap-6 pt-2">
        <div>
          <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-3">Riwayat Tracking Distribusi</h4>
          <div class="space-y-3 pl-1">${historyHtml}</div>
        </div>
        <div>
          <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-3">Bukti Transaksi Blockchain</h4>
          <div class="space-y-2 max-h-60 overflow-y-auto pr-1">${txHtml}</div>
        </div>
      </div>
    `;
    container.appendChild(card);
  });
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

    allBatches = batches;
    updateSummaryStats(allBatches);

    if (user.role === 'plantation') {
      suggestNextTrackingNumber(allBatches);
    }

    const query = (document.getElementById('batchSearchInput')?.value || '').trim().toLowerCase();
    const filtered = query
      ? allBatches.filter((b) =>
          [b.tracking_number, b.status, b.storage_location, b.condition_note]
            .some((v) => String(v || '').toLowerCase().includes(query))
        )
      : allBatches;

    renderBatches(filtered);
  } catch (err) {
    container.innerHTML = `
      <div class="dropx-card border-red-500/30 bg-red-500/10 p-6 text-center space-y-3">
        <p class="text-sm text-red-600 dark:text-red-400 font-medium">${escapeHtml(err.message || 'Gagal memuat data dari server')}</p>
        <button type="button" onclick="loadBatches()" class="rounded-lg border bg-[var(--card)] px-4 py-1.5 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
          Coba Lagi
        </button>
      </div>`;
  }
}

document.getElementById('batchSearchInput')?.addEventListener('input', (e) => {
  const query = e.target.value.trim().toLowerCase();
  const filtered = query
    ? allBatches.filter((b) =>
        [b.tracking_number, b.status, b.storage_location, b.condition_note]
          .some((v) => String(v || '').toLowerCase().includes(query))
      )
    : allBatches;
  renderBatches(filtered);
});

function renderRoleActions(batch) {
  const weightLabel = `${Number(batch.total_weight_kg)} kg`;

  if (user.role === 'plantation') {
    if (batch.status === 'Created') {
      return `<div class="rounded-xl border border-primary/25 bg-primary/5 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap 1: Catat proses panen &amp; pengemasan sebelum pengiriman.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'harvested', this)"
          class="h-9 px-4 bg-primary hover:bg-primary-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Catat Panen &amp; Pengemasan
        </button>
      </div>`;
    }
    if (batch.status === 'HarvestedAndPacked') {
      return `<div class="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap 2: Kirim batch ke Gudang Distribusi B.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'ship_warehouse', this)"
          class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Kirim Batch ke Gudang
        </button>
      </div>`;
    }
  }

  if (user.role === 'warehouse') {
    if (batch.status === 'ShippedToWarehouse') {
      return `<div class="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap 3: Terima batch &amp; verifikasi total berat ${escapeHtml(weightLabel)} di ${escapeHtml(user.org_name)}.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'received_warehouse', this)"
          class="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Terima &amp; Verifikasi Kuantitas
        </button>
      </div>`;
    }
    if (batch.status === 'ReceivedAtWarehouse') {
      return `<div class="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap 4: Kirim batch dari Cold Storage Zone B-04 ke Supermarket C.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'ship_supermarket', this)"
          class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Kirim ke Supermarket
        </button>
      </div>`;
    }
  }

  if (user.role === 'supermarket') {
    if (batch.status === 'ShippedToSupermarket') {
      return `<div class="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap Final: Cocokkan jumlah (${escapeHtml(weightLabel)}) &amp; konfirmasi penerimaan di ${escapeHtml(user.org_name)}.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'completed', this)"
          class="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Konfirmasi Penerimaan (Completed)
        </button>
      </div>`;
    }
  }

  return '';
}

function handleStageAction(batchId, stageKey, btn) {
  const batch = allBatches.find((b) => b.id === batchId);
  const weightLabel = batch ? `${Number(batch.total_weight_kg)} kg` : '';
  const fruitCount = batch ? (batch.items || []).length : 0;
  const orgName = user?.org_name || 'Organisasi';

  const actions = {
    harvested: [
      'HarvestedAndPacked',
      orgName,
      'Panen selesai & dikemas dalam crate berventilasi',
      null
    ],
    ship_warehouse: [
      'ShippedToWarehouse',
      'Perjalanan ke Gudang B',
      'Armada truk berpendingin berangkat menuju Gudang Distribusi B',
      null
    ],
    received_warehouse: [
      'ReceivedAtWarehouse',
      orgName,
      `Diterima di ${orgName}. Kuantitas ${fruitCount} jenis buah (${weightLabel}) sesuai & kondisi segar`,
      'Cold Storage Zone B-04'
    ],
    ship_supermarket: [
      'ShippedToSupermarket',
      'Perjalanan ke Supermarket C',
      'Dikirim dari Cold Storage Zone B-04 menuju Supermarket C',
      'Dalam Pengiriman ke Supermarket'
    ],
    completed: [
      'Completed',
      orgName,
      `Produk diterima & diverifikasi lengkap oleh ${orgName}. Siklus Selesai.`,
      `Display Buah Segar ${orgName}`
    ]
  };

  const params = actions[stageKey];
  if (!params) return;
  return updateStatus(batchId, params[0], params[1], params[2], params[3], btn);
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

if (token && user) {
  loadBatches();
}
