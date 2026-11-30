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
    initDefaultBatchItems();
  }
}

function addBatchItemRow(defaultName = '', defaultQty = '') {
  const container = document.getElementById('batchItemsRows');
  if (!container) return;

  const row = document.createElement('div');
  row.className = 'batch-item-row grid grid-cols-[1fr_110px_auto] sm:grid-cols-[1fr_140px_auto] gap-2 items-center';
  row.innerHTML = `
    <input type="text" maxlength="50" required placeholder="Nama barang (misal: Kopi Arabika, Durian, Beras)"
      value="${escapeHtml(defaultName)}"
      class="batch-item-name dropx-input h-9 px-3 py-1 text-xs sm:text-sm">
    <input type="number" min="0.01" step="any" required placeholder="Berat (kg)"
      value="${escapeHtml(defaultQty)}"
      oninput="updateCreateBatchTotal()"
      class="batch-item-qty dropx-input h-9 px-2.5 py-1 text-xs sm:text-sm">
    <button type="button" onclick="removeBatchItemRow(this)" aria-label="Hapus barang"
      class="flex h-9 w-9 items-center justify-center rounded-lg border bg-[var(--card)] text-red-500 transition-colors hover:bg-red-500/10">
      &times;
    </button>
  `;
  container.appendChild(row);
  updateCreateBatchTotal();
}

function removeBatchItemRow(btn) {
  const container = document.getElementById('batchItemsRows');
  if (!container) return;
  if (container.querySelectorAll('.batch-item-row').length <= 1) {
    showToast('Minimal harus ada 1 barang di dalam batch.', true);
    return;
  }
  btn.closest('.batch-item-row')?.remove();
  updateCreateBatchTotal();
}

function updateCreateBatchTotal() {
  const totalEl = document.getElementById('createBatchTotalWeight');
  if (!totalEl) return;
  let total = 0;
  document.querySelectorAll('#batchItemsRows .batch-item-qty').forEach((input) => {
    const val = Number(input.value);
    if (Number.isFinite(val) && val > 0) total += val;
  });
  totalEl.textContent = `Total: ${Number(total.toFixed(2))} kg`;
}

function initDefaultBatchItems() {
  const container = document.getElementById('batchItemsRows');
  if (!container || container.children.length > 0) return;
  [
    ['Pisang', 100],
    ['Mangga', 80],
    ['Jeruk', 70],
    ['Apel', 50]
  ].forEach(([name, qty]) => addBatchItemRow(name, qty));
}

let allBatches = [];
let currentView = 'overview';
let currentStatusFilter = 'all';
let toastTimer = null;
let fruitChartInstance = null;
let statusChartInstance = null;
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
  renderAnalyticsCharts(allBatches);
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
  if (e.key === 'Escape') {
    closeQrModal();
  }
});

function updateNavActiveState(view) {
  const navMap = {
    overview: 'navOverview',
    create: 'navCreateBatch',
    batches: 'navBatches',
    verify: 'navVerify',
    farmtofork: 'navFarmToFork'
  };
  const activeClasses = ['bg-primary/10', 'text-primary'];
  const inactiveClasses = ['hover:bg-[var(--sidebar-accent)]', 'hover:text-[var(--foreground)]'];

  Object.entries(navMap).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (key === view) {
      el.classList.add(...activeClasses);
      el.classList.remove(...inactiveClasses);
    } else {
      el.classList.remove(...activeClasses);
      el.classList.add(...inactiveClasses);
    }
  });
}

let suppressScrollSpyUntil = 0;

function flashSectionHighlight(el) {
  if (!el) return;
  el.classList.add('ring-2', 'ring-primary/50', 'rounded-xl', 'ring-offset-4', 'ring-offset-[var(--background)]', 'transition-shadow');
  setTimeout(() => {
    el.classList.remove('ring-2', 'ring-primary/50', 'ring-offset-4', 'ring-offset-[var(--background)]');
  }, 1100);
}

function scrollMainToTarget(targetEl) {
  const scrollArea = document.getElementById('mainScrollArea');
  if (!scrollArea) return;
  const top = targetEl ? Math.max(0, targetEl.offsetTop - 16) : 0;
  scrollArea.scrollTo({ top, behavior: 'smooth' });
}

function setDashboardView(view, selectedTracking = null) {
  currentView = view;
  setMobileSidebar(false);
  updateNavActiveState(view);

  const statsEl = document.getElementById('statsSection');
  const createEl = document.getElementById('plantationCreatePanel');
  const batchesEl = document.getElementById('batchesSection');
  const verifyEl = document.getElementById('verifySection');
  const ftfEl = document.getElementById('farmToForkSection');
  const crumbEl = document.getElementById('pageBreadcrumbCurrent');
  const titleEl = document.getElementById('pageTitle');
  const subtitleEl = document.getElementById('pageSubtitle');

  const isPlantation = user?.role === 'plantation';

  if (view === 'verify') {
    statsEl?.classList.add('hidden');
    createEl?.classList.add('hidden');
    batchesEl?.classList.add('hidden');
    ftfEl?.classList.add('hidden');
    verifyEl?.classList.remove('hidden');
    if (crumbEl) crumbEl.textContent = 'Verifikasi Hash Publik';
    if (titleEl) titleEl.textContent = 'Verifikasi Hash Blockchain';
    if (subtitleEl) subtitleEl.textContent = 'Audit keaslian catatan transaksi ledger & deteksi manipulasi database.';
    renderVerifyQuickList();
    scrollMainToTarget(null);
    setTimeout(() => document.getElementById('dashVerifyHashInput')?.focus({ preventScroll: true }), 50);
    return;
  }

  if (view === 'farmtofork') {
    statsEl?.classList.add('hidden');
    createEl?.classList.add('hidden');
    batchesEl?.classList.add('hidden');
    verifyEl?.classList.add('hidden');
    ftfEl?.classList.remove('hidden');
    if (crumbEl) crumbEl.textContent = 'Farm-to-Fork QR';
    if (titleEl) titleEl.textContent = 'Farm-to-Fork Traceability & QR Label';
    if (subtitleEl) subtitleEl.textContent = 'Pratinjau halaman jejak digital produk langsung di dashboard atau buka versi publik untuk scan QR.';
    populateFarmToForkSelect(selectedTracking);
    scrollMainToTarget(null);
    return;
  }

  // Untuk overview, create, dan batches: tampilkan ketiga bagian agar bisa di-scroll bersama
  statsEl?.classList.remove('hidden');
  if (createEl) createEl.classList.toggle('hidden', !isPlantation);
  batchesEl?.classList.remove('hidden');
  verifyEl?.classList.add('hidden');
  ftfEl?.classList.add('hidden');

  if (crumbEl) crumbEl.textContent = 'Dashboard';
  if (titleEl) titleEl.textContent = 'Monitoring Distribusi Buah & Ledger';
  if (subtitleEl) subtitleEl.textContent = 'Pantau batch pengiriman hasil panen dari Perkebunan hingga Supermarket secara transparan.';

  suppressScrollSpyUntil = Date.now() + 700;

  if (view === 'overview') {
    scrollMainToTarget(null);
  } else if (view === 'create') {
    scrollMainToTarget(isPlantation ? createEl : batchesEl);
    flashSectionHighlight(isPlantation ? createEl : batchesEl);
    setTimeout(() => document.getElementById('newTrackingNumber')?.focus({ preventScroll: true }), 250);
  } else if (view === 'batches') {
    applyFiltersAndRender();
    scrollMainToTarget(batchesEl);
    flashSectionHighlight(batchesEl);
  }
}

document.getElementById('mainScrollArea')?.addEventListener('scroll', () => {
  if (currentView === 'verify' || currentView === 'farmtofork' || Date.now() < suppressScrollSpyUntil) return;
  const scrollArea = document.getElementById('mainScrollArea');
  const createEl = document.getElementById('plantationCreatePanel');
  const batchesEl = document.getElementById('batchesSection');
  if (!scrollArea || !batchesEl) return;

  const pos = scrollArea.scrollTop + 120;
  if (pos >= batchesEl.offsetTop) {
    updateNavActiveState('batches');
  } else if (createEl && !createEl.classList.contains('hidden') && pos >= createEl.offsetTop) {
    updateNavActiveState('create');
  } else {
    updateNavActiveState('overview');
  }
});

const FTF_STAGES = [
  { key: 'Created', label: 'Dibuat' },
  { key: 'HarvestedAndPacked', label: 'Panen & Kemas' },
  { key: 'ShippedToWarehouse', label: 'Kirim ke Gudang' },
  { key: 'ReceivedAtWarehouse', label: 'Verifikasi Gudang' },
  { key: 'ShippedToSupermarket', label: 'Kirim Supermarket' },
  { key: 'Completed', label: 'Selesai' }
];

function populateFarmToForkSelect(preferredTracking = null) {
  const select = document.getElementById('ftfBatchSelect');
  const content = document.getElementById('ftfContent');
  if (!select) return;

  if (allBatches.length === 0) {
    select.innerHTML = '<option value="">Belum ada batch</option>';
    if (content) {
      content.innerHTML = '<div class="dropx-card p-8 text-center text-sm text-[var(--muted-foreground)]">Belum ada data batch untuk ditampilkan.</div>';
    }
    return;
  }

  const currentVal = preferredTracking || select.value || allBatches[0].tracking_number;
  select.innerHTML = allBatches.map((b) => `
    <option value="${escapeHtml(b.tracking_number)}">
      ${escapeHtml(b.tracking_number)} — ${escapeHtml(b.status)} (${escapeHtml(b.total_weight_kg)} kg)
    </option>
  `).join('');

  if (allBatches.some((b) => b.tracking_number === currentVal)) {
    select.value = currentVal;
  }
  renderFarmToForkInDashboard(select.value);
}

function renderFarmToForkInDashboard(trackingNumber) {
  const content = document.getElementById('ftfContent');
  const downloadEl = document.getElementById('ftfDownloadQr');
  const publicEl = document.getElementById('ftfOpenPublicLink');
  if (!content) return;

  const batch = allBatches.find((b) => b.tracking_number === trackingNumber) || allBatches[0];
  if (!batch) return;

  const qrUrl = `/api/public/batch/${encodeURIComponent(batch.tracking_number)}/qr`;
  const publicUrl = `/track.html?batch=${encodeURIComponent(batch.tracking_number)}`;
  if (downloadEl) {
    downloadEl.href = qrUrl;
    downloadEl.setAttribute('download', `QR-${batch.tracking_number}.svg`);
  }
  if (publicEl) {
    publicEl.href = publicUrl;
  }

  const currentIdx = Math.max(0, FTF_STAGES.findIndex((s) => s.key === batch.status));
  const integrity = batch.integrity || { verified: true, tampered: false };

  const stepperHtml = FTF_STAGES.map((stage, idx) => {
    const done = idx <= currentIdx;
    return `
      <div class="flex flex-col items-center text-center">
        <div class="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold border ${
          done ? 'bg-primary text-white border-primary' : 'bg-[var(--muted)] text-[var(--muted-foreground)]'
        }">
          ${idx + 1}
        </div>
        <p class="mt-1.5 text-[11px] font-medium ${done ? 'text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'}">${stage.label}</p>
      </div>
    `;
  }).join('');

  const itemsHtml = (batch.items || []).map((item) => {
    const loss = Number((Number(item.quantity_kg) - Number(item.verified_kg)).toFixed(2));
    return `
      <div class="rounded-xl border bg-[var(--muted)]/50 p-4 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold text-sm">${escapeHtml(item.fruit_name)}</span>
          <span class="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            ${escapeHtml(item.verified_kg)} kg
          </span>
        </div>
        <p class="text-xs text-[var(--muted-foreground)]">Awal: ${escapeHtml(item.quantity_kg)} kg</p>
        ${loss > 0 ? `<p class="text-[11px] font-medium text-amber-600 dark:text-amber-400">Susut/Sortir: -${loss} kg</p>` : ''}
      </div>
    `;
  }).join('');

  const telemetryHtml = (batch.telemetry || []).length > 0
    ? batch.telemetry.map((t) => `
      <div class="flex items-center justify-between gap-3 rounded-lg border bg-[var(--muted)]/40 px-3.5 py-2.5 text-xs">
        <div>
          <p class="font-semibold">${escapeHtml(t.temperature_c)}°C &bull; ${escapeHtml(t.humidity_pct)}% RH</p>
          <p class="text-[11px] text-[var(--muted-foreground)]">${escapeHtml(t.location)} (${escapeHtml(t.sensor_id)}) &bull; ${formatTimestamp(t.recorded_at)}</p>
        </div>
        <span class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
          t.status === 'NORMAL'
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-red-500/15 text-red-600 dark:text-red-400'
        }">${escapeHtml(t.status)}</span>
      </div>
    `).join('')
    : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada data log sensor suhu.</p>';

  const docsHtml = (batch.documents || []).length > 0
    ? batch.documents.map((d) => `
      <div class="rounded-lg border bg-[var(--muted)]/40 p-3 text-xs space-y-1">
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold">${escapeHtml(d.doc_name)}</span>
          <span class="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">${escapeHtml(d.doc_type)}</span>
        </div>
        <p class="text-[11px] text-[var(--muted-foreground)]">${escapeHtml(d.notes || '-')} &bull; Oleh ${escapeHtml(d.uploaded_by)}</p>
        <p class="font-mono text-[10px] text-[var(--muted-foreground)] break-all">${escapeHtml(d.file_hash)}</p>
      </div>
    `).join('')
    : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada dokumen lampiran.</p>';

  const historyHtml = (batch.histories || []).map((h) => `
    <div class="relative border-l-2 border-primary/50 pl-4 py-1">
      <span class="absolute -left-[5px] top-2 h-2 w-2 rounded-full bg-primary"></span>
      <p class="text-xs font-semibold text-primary">${escapeHtml(h.status)} — <span class="text-[var(--foreground)]">${escapeHtml(h.location)}</span></p>
      <p class="text-xs text-[var(--muted-foreground)]">${escapeHtml(h.notes)}</p>
      <p class="text-[11px] text-[var(--muted-foreground)] opacity-80">${formatTimestamp(h.timestamp)}</p>
    </div>
  `).join('');

  content.innerHTML = `
    <div class="dropx-card p-5 border ${integrity.tampered ? 'border-red-500/40 bg-red-500/10' : 'border-emerald-500/40 bg-emerald-500/10'} flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${integrity.tampered ? 'bg-red-500 text-white' : 'bg-emerald-600 text-white'}">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/></svg>
        </div>
        <div>
          <h4 class="text-sm font-bold ${integrity.tampered ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}">
            ${integrity.tampered ? 'PERINGATAN: Data Off-Chain Terindikasi Dimanipulasi!' : 'Terverifikasi Otentik &amp; Integritas Terjaga'}
          </h4>
          <p class="text-xs text-[var(--muted-foreground)]">
            Audit segel SHA-256 cocok dengan catatan ledger untuk batch <b>${escapeHtml(batch.tracking_number)}</b>.
          </p>
        </div>
      </div>
      <span class="rounded-full bg-[var(--card)] border px-3 py-1 font-mono text-[11px]">
        ${escapeHtml((integrity.computedSeal || '').slice(0, 22))}...
      </span>
    </div>

    <div class="dropx-card p-6 grid gap-6 md:grid-cols-[1fr_auto] items-center">
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-2.5">
          <h3 class="text-2xl font-bold tracking-tight">${escapeHtml(batch.tracking_number)}</h3>
          <span class="rounded-full border px-3 py-0.5 text-xs font-semibold ${getStatusBadgeClass(batch.status)}">${escapeHtml(batch.status)}</span>
        </div>
        <p class="text-sm text-[var(--muted-foreground)]">
          <b class="text-[var(--foreground)]">${escapeHtml(batch.plantation_name)}</b> &rarr; <b class="text-[var(--foreground)]">${escapeHtml(batch.warehouse_name)}</b> &rarr; <b class="text-[var(--foreground)]">${escapeHtml(batch.supermarket_name)}</b>
        </p>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
          <div class="rounded-lg border bg-[var(--muted)]/40 p-2.5">
            <p class="text-[var(--muted-foreground)]">Tanggal Panen</p>
            <p class="font-semibold mt-0.5">${escapeHtml(batch.harvest_date)}</p>
          </div>
          <div class="rounded-lg border bg-[var(--muted)]/40 p-2.5">
            <p class="text-[var(--muted-foreground)]">Berat Awal</p>
            <p class="font-semibold mt-0.5">${escapeHtml(batch.total_weight_kg)} kg</p>
          </div>
          <div class="rounded-lg border bg-[var(--muted)]/40 p-2.5">
            <p class="text-[var(--muted-foreground)]">Terverifikasi</p>
            <p class="font-semibold mt-0.5 text-emerald-600 dark:text-emerald-400">${escapeHtml(batch.total_verified_kg)} kg</p>
          </div>
          <div class="rounded-lg border bg-[var(--muted)]/40 p-2.5">
            <p class="text-[var(--muted-foreground)]">Susut</p>
            <p class="font-semibold mt-0.5">${escapeHtml(batch.shrinkage_kg)} kg</p>
          </div>
        </div>
        <p class="text-xs text-[var(--muted-foreground)]">
          Kondisi: <span class="text-[var(--foreground)] font-medium">${escapeHtml(batch.condition_note)}</span> &bull; Posisi: <span class="text-primary font-medium">${escapeHtml(batch.storage_location)}</span>
        </p>
      </div>

      <div class="flex flex-col items-center rounded-xl border bg-white p-3 text-slate-900 shadow-sm">
        <img src="${qrUrl}" alt="QR Code ${escapeHtml(batch.tracking_number)}" class="h-32 w-32">
        <span class="mt-1.5 font-mono text-[11px] font-semibold">${escapeHtml(batch.tracking_number)}</span>
      </div>
    </div>

    <div class="dropx-card p-6">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)] mb-4">Alur Perjalanan Farm-to-Fork</h4>
      <div class="grid grid-cols-3 sm:grid-cols-6 gap-4">${stepperHtml}</div>
    </div>

    <div class="dropx-card p-6 space-y-3">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Komposisi &amp; Rekonsiliasi Berat (${(batch.items || []).length} Barang)</h4>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-3">${itemsHtml}</div>
    </div>

    <div class="grid gap-6 md:grid-cols-2">
      <div class="dropx-card p-6 space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Monitoring Cold Chain</h4>
        <div class="space-y-2">${telemetryHtml}</div>
      </div>
      <div class="dropx-card p-6 space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Dokumen &amp; Sertifikasi</h4>
        <div class="space-y-2">${docsHtml}</div>
      </div>
    </div>

    <div class="dropx-card p-6 space-y-3">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Riwayat Tracking Distribusi</h4>
      <div class="space-y-3 pl-1">${historyHtml}</div>
    </div>
  `;
}

function setStatusFilter(filter) {
  currentStatusFilter = filter;
  const map = {
    all: 'filterAll',
    active: 'filterActive',
    completed: 'filterCompleted'
  };
  const activeCls = ['bg-[var(--card)]', 'shadow-sm', 'text-[var(--foreground)]'];
  const inactiveCls = ['text-[var(--muted-foreground)]'];

  Object.entries(map).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (key === filter) {
      el.classList.add(...activeCls);
      el.classList.remove(...inactiveCls);
    } else {
      el.classList.remove(...activeCls);
      el.classList.add(...inactiveCls);
    }
  });

  applyFiltersAndRender();
}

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

function openQrModal(trackingNumber) {
  const modal = document.getElementById('qrModal');
  const qrUrl = `/api/public/batch/${encodeURIComponent(trackingNumber)}/qr`;
  const publicUrl = `/track.html?batch=${encodeURIComponent(trackingNumber)}`;

  document.getElementById('qrModalTitle').textContent = `QR Label — ${trackingNumber}`;
  document.getElementById('qrModalImg').src = qrUrl;
  document.getElementById('qrModalTracking').textContent = trackingNumber;
  document.getElementById('qrModalDownload').href = qrUrl;
  document.getElementById('qrModalDownload').setAttribute('download', `QR-${trackingNumber}.svg`);
  document.getElementById('qrModalOpenPublic').href = publicUrl;
  modal?.classList.remove('hidden');
}

function closeQrModal() {
  document.getElementById('qrModal')?.classList.add('hidden');
}

function openVerifyForHash(txHash) {
  setDashboardView('verify');
  const input = document.getElementById('dashVerifyHashInput');
  if (input) input.value = txHash;
  verifyDashboardTx();
}

function renderVerifyQuickList() {
  const container = document.getElementById('dashVerifyQuickList');
  const feedEl = document.getElementById('dashVerifyLedgerFeed');
  const totalBadge = document.getElementById('dashLedgerTotalBadge');
  const recentTxs = [];
  for (const b of allBatches) {
    for (const tx of b.transactions || []) {
      recentTxs.push({
        tracking: b.tracking_number,
        action: tx.action,
        block: tx.block_number,
        status: tx.status,
        hash: tx.tx_hash,
        tampered: Boolean(b.integrity?.tampered)
      });
    }
  }

  if (totalBadge) totalBadge.textContent = `${recentTxs.length} TX`;

  if (container) {
    if (recentTxs.length === 0) {
      container.innerHTML = '';
    } else {
      const chips = recentTxs.slice(0, 6).map((t) => `
        <button type="button" onclick="openVerifyForHash('${escapeHtml(t.hash)}')"
          class="rounded-lg border bg-[var(--muted)] px-2.5 py-1 text-[11px] font-medium transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary">
          ${escapeHtml(t.tracking)} · ${escapeHtml(t.action)}
        </button>
      `).join('');
      container.innerHTML = `
        <p class="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Pilih Cepat TX Hash Batch:</p>
        <div class="flex flex-wrap gap-2">${chips}</div>
      `;
    }
  }

  if (feedEl) {
    if (recentTxs.length === 0) {
      feedEl.innerHTML = '<p class="text-xs text-[var(--muted-foreground)]">Belum ada transaksi tercatat di ledger.</p>';
    } else {
      feedEl.innerHTML = recentTxs.slice().reverse().map((t) => `
        <div class="rounded-lg border bg-[var(--muted)]/40 p-3 text-xs space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-primary">${escapeHtml(t.tracking)} · ${escapeHtml(t.action)}</span>
            <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              t.tampered
                ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            }">
              ${t.tampered ? '⚠ Tampered' : `Block #${escapeHtml(t.block)}`}
            </span>
          </div>
          <p class="font-mono text-[11px] text-[var(--muted-foreground)] truncate">${escapeHtml(t.hash)}</p>
          <div class="flex items-center justify-between gap-2 pt-0.5">
            <span class="text-[11px] text-[var(--muted-foreground)] truncate">${escapeHtml(t.status)}</span>
            <button type="button" onclick="openVerifyForHash('${escapeHtml(t.hash)}')"
              class="shrink-0 rounded-md bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/20 transition-colors">
              Audit TX
            </button>
          </div>
        </div>
      `).join('');
    }
  }
}

async function verifyDashboardTx() {
  const input = document.getElementById('dashVerifyHashInput');
  const box = document.getElementById('dashVerifyResult');
  const btn = document.getElementById('dashVerifyBtn');
  if (!input || !box || !btn) return;

  const hash = input.value.trim();
  box.classList.remove('hidden');

  if (!hash) {
    box.innerHTML = '<span class="font-bold text-red-500">INPUT KOSONG:</span> Masukkan hash transaksi terlebih dahulu.';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Memeriksa Ledger...';

  try {
    const res = await fetch(`/api/verify/${encodeURIComponent(hash)}`);
    const data = await res.json();
    if (data.valid) {
      const isTampered = Boolean(data.record.tampered);
      box.innerHTML = `<span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold ${isTampered ? 'bg-red-500/15 text-red-600 dark:text-red-400' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'}">
          ${isTampered ? 'TERINDIKASI MANIPULASI' : 'VALID &amp; TERVERIFIKASI'}
        </span>
        <div class="mt-2.5 space-y-1">
          <div>Batch: <b>${escapeHtml(data.record.tracking_number)}</b> (${escapeHtml(data.record.total_weight_kg)} kg)</div>
          <div>Aksi: ${escapeHtml(data.record.action)} | Block: #${escapeHtml(data.record.block_number)}</div>
          <div>Status Ledger: ${escapeHtml(data.record.status)}</div>
          <div>Integritas Off-Chain: <b>${escapeHtml(data.record.integrity_status || 'INTACT')}</b></div>
          <div>Status Batch: <b>${escapeHtml(data.record.current_batch_status)}</b></div>
          <div class="pt-1 flex flex-wrap gap-3">
            <a href="/track.html?batch=${encodeURIComponent(data.record.tracking_number)}" target="_blank" rel="noopener" class="font-semibold text-primary hover:underline">Buka Halaman Farm-to-Fork &rarr;</a>
            ${data.record.explorer_url ? `<a href="${escapeHtml(data.record.explorer_url)}" target="_blank" rel="noopener" class="font-semibold text-emerald-600 hover:underline">Lihat Block Explorer &rarr;</a>` : ''}
          </div>
        </div>`;
    } else {
      box.innerHTML = `<span class="font-bold text-red-500">TIDAK DITEMUKAN:</span> ${escapeHtml(data.message || 'Hash tidak valid')}`;
    }
  } catch {
    box.innerHTML = '<span class="font-bold text-red-500">ERROR:</span> Gagal menghubungi server verifikasi.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verifikasi ke Ledger';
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
  const totalShrinkage = batches.reduce((sum, b) => sum + Number(b.shrinkage_kg || 0), 0);
  const completedCount = batches.filter((b) => b.status === 'Completed').length;
  const totalTx = batches.reduce((sum, b) => sum + (b.transactions || []).length, 0);

  const elBatches = document.getElementById('statTotalBatches');
  const elWeight = document.getElementById('statTotalWeight');
  const elShrink = document.getElementById('statShrinkageNote');
  const elCompleted = document.getElementById('statCompletedBatches');
  const elTx = document.getElementById('statTotalTx');
  const elSideBadge = document.getElementById('sidebarBatchCount');

  if (elBatches) elBatches.textContent = totalBatches;
  if (elWeight) elWeight.textContent = `${totalWeight.toLocaleString('id-ID')} kg`;
  if (elShrink) {
    elShrink.textContent = totalShrinkage > 0
      ? `Total susut tercatat: ${totalShrinkage.toLocaleString('id-ID')} kg`
      : 'Akumulasi komoditas buah segar';
  }
  if (elCompleted) elCompleted.textContent = completedCount;
  if (elTx) elTx.textContent = totalTx;
  if (elSideBadge) elSideBadge.textContent = totalBatches;
}

function renderAnalyticsCharts(batches) {
  if (typeof Chart === 'undefined' || !Array.isArray(batches)) return;

  const isDark = document.documentElement.classList.contains('dark');
  const textColor = isDark ? '#94a3b8' : '#6b7280';
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(107, 114, 128, 0.12)';

  const fruitTotals = new Map();
  for (const batch of batches) {
    for (const item of batch.items || []) {
      const prev = fruitTotals.get(item.fruit_name) || { initial: 0, verified: 0 };
      prev.initial += Number(item.quantity_kg || 0);
      prev.verified += Number(item.verified_kg || 0);
      fruitTotals.set(item.fruit_name, prev);
    }
  }

  const fruitLabels = [...fruitTotals.keys()];
  const initialData = fruitLabels.map((k) => fruitTotals.get(k).initial);
  const verifiedData = fruitLabels.map((k) => fruitTotals.get(k).verified);

  const fruitCtx = document.getElementById('fruitVolumeChart');
  if (fruitCtx) {
    if (fruitChartInstance) fruitChartInstance.destroy();
    fruitChartInstance = new Chart(fruitCtx, {
      type: 'bar',
      data: {
        labels: fruitLabels.length ? fruitLabels : ['Belum ada data'],
        datasets: [
          {
            label: 'Berat Awal (kg)',
            data: initialData.length ? initialData : [0],
            backgroundColor: '#6366f1',
            borderRadius: 6
          },
          {
            label: 'Terverifikasi (kg)',
            data: verifiedData.length ? verifiedData : [0],
            backgroundColor: '#10b981',
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: textColor, boxWidth: 12, font: { size: 11 } } }
        },
        scales: {
          x: { ticks: { color: textColor, font: { size: 11 } }, grid: { display: false } },
          y: { ticks: { color: textColor, font: { size: 11 } }, grid: { color: gridColor } }
        }
      }
    });
  }

  const statusCounts = new Map();
  for (const batch of batches) {
    statusCounts.set(batch.status, (statusCounts.get(batch.status) || 0) + 1);
  }
  const statusLabels = [...statusCounts.keys()];
  const statusData = statusLabels.map((k) => statusCounts.get(k));

  const statusCtx = document.getElementById('statusPipelineChart');
  if (statusCtx) {
    if (statusChartInstance) statusChartInstance.destroy();
    statusChartInstance = new Chart(statusCtx, {
      type: 'doughnut',
      data: {
        labels: statusLabels.length ? statusLabels : ['Kosong'],
        datasets: [
          {
            data: statusData.length ? statusData : [1],
            backgroundColor: ['#f59e0b', '#6366f1', '#06b6d4', '#8b5cf6', '#3b82f6', '#10b981'],
            borderWidth: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '65%',
        plugins: {
          legend: { position: 'right', labels: { color: textColor, boxWidth: 12, font: { size: 11 } } }
        }
      }
    });
  }
}

async function loadNetworkInfoAndOrganizations() {
  try {
    const healthRes = await fetch('/api/health');
    if (healthRes.ok) {
      const h = await healthRes.json();
      const badge = document.getElementById('blockchainModeBadge');
      if (badge && h.blockchain) {
        const modeMap = {
          'smart-contract': 'Smart Contract',
          'evm-rpc': 'EVM RPC',
          'cloud-ledger': 'Cloud Ledger'
        };
        badge.textContent = modeMap[h.blockchain.mode] || 'Ledger';
      }
    }
  } catch {
    // Non-fatal
  }

  if (user?.role !== 'plantation') return;
  try {
    const orgRes = await fetch('/api/organizations', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!orgRes.ok) return;
    const orgs = await orgRes.json();

    const wSelect = document.getElementById('targetWarehouseSelect');
    const sSelect = document.getElementById('targetSupermarketSelect');
    if (wSelect && Array.isArray(orgs.warehouses) && orgs.warehouses.length > 0) {
      const uniqueW = [...new Set(orgs.warehouses.map((u) => u.org_name))];
      wSelect.innerHTML = uniqueW.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    }
    if (sSelect && Array.isArray(orgs.supermarkets) && orgs.supermarkets.length > 0) {
      const uniqueS = [...new Set(orgs.supermarkets.map((u) => u.org_name))];
      sSelect.innerHTML = uniqueS.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    }
  } catch {
    // Non-fatal fallback to default options
  }
}

function toggleSectionEl(id) {
  document.getElementById(id)?.classList.toggle('hidden');
}

async function computeFileSha256(file) {
  if (!file || !window.crypto?.subtle) return '';
  const buffer = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest('SHA-256', buffer);
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return 'sha256:' + hex;
}

async function submitTelemetry(e, batchId) {
  e.preventDefault();
  const temp = Number(document.getElementById(`telTemp_${batchId}`)?.value);
  const hum = Number(document.getElementById(`telHum_${batchId}`)?.value);
  const loc = document.getElementById(`telLoc_${batchId}`)?.value.trim();
  const sensor = document.getElementById(`telSensor_${batchId}`)?.value.trim();
  const btn = document.getElementById(`telBtn_${batchId}`);

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
  }

  try {
    const res = await fetch(`/api/batches/${batchId}/telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ temperature_c: temp, humidity_pct: hum, location: loc, sensor_id: sensor })
    });
    if (res.status === 401) { logout(); return; }
    const data = await res.json();
    if (res.ok) {
      showToast(data.message, data.status === 'ALERT');
      await loadBatches();
    } else {
      showToast(data.error || 'Gagal mencatat sensor suhu', true);
    }
  } catch {
    showToast('Gagal menghubungi server telemetri.', true);
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = 'Simpan Log Sensor';
    }
  }
}

async function submitDocument(e, batchId) {
  e.preventDefault();
  const docType = document.getElementById(`docType_${batchId}`)?.value;
  const docNameInput = document.getElementById(`docName_${batchId}`);
  const fileInput = document.getElementById(`docFile_${batchId}`);
  const notes = document.getElementById(`docNotes_${batchId}`)?.value.trim();
  const btn = document.getElementById(`docBtn_${batchId}`);

  let docName = docNameInput?.value.trim() || '';
  let fileHash = '';

  const selectedFile = fileInput?.files?.[0];
  if (selectedFile) {
    if (!docName) docName = selectedFile.name;
    fileHash = await computeFileSha256(selectedFile);
  }

  if (!docName) {
    showToast('Pilih file atau isi nama dokumen terlebih dahulu.', true);
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Mencatat Hash...';
  }

  try {
    const res = await fetch(`/api/batches/${batchId}/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ doc_type: docType, doc_name: docName, file_hash: fileHash, notes })
    });
    if (res.status === 401) { logout(); return; }
    const data = await res.json();
    if (res.ok) {
      showToast(`${data.message} (${data.fileHash.slice(0, 18)}...)`);
      await loadBatches();
    } else {
      showToast(data.error || 'Gagal mencatat dokumen', true);
    }
  } catch {
    showToast('Gagal menghubungi server dokumen.', true);
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = 'Catat ke Ledger';
    }
  }
}

function updateLiveWeightSummary(batchId) {
  const batch = allBatches.find((b) => b.id === batchId);
  const summaryEl = document.getElementById(`verifySummary_${batchId}`);
  if (!batch || !summaryEl) return;

  let verifiedSum = 0;
  for (const item of batch.items || []) {
    const input = document.getElementById(`verifyItem_${batchId}_${item.id}`);
    verifiedSum += Number(input?.value || 0);
  }
  const initialSum = Number(batch.total_weight_kg || 0);
  const loss = Number((initialSum - verifiedSum).toFixed(2));
  summaryEl.textContent = `Total Terverifikasi: ${verifiedSum} kg` + (loss > 0 ? ` (Susut: ${loss} kg)` : '');
}

function renderBatches(batches) {
  const container = document.getElementById('batchesContainer');
  const countEl = document.getElementById('visibleBatchCount');
  if (countEl) countEl.textContent = batches.length;

  container.innerHTML = '';

  if (batches.length === 0) {
    container.innerHTML = `
      <div class="dropx-card p-10 text-center text-sm text-[var(--muted-foreground)]">
        Belum ada batch pengiriman yang cocok.
      </div>`;
    return;
  }

  batches.forEach((batch) => {
    const integrity = batch.integrity || { verified: true, tampered: false };

    const itemsHtml = (batch.items || []).map((item) => {
      const loss = Number((Number(item.quantity_kg) - Number(item.verified_kg)).toFixed(2));
      return `
        <div class="rounded-lg border bg-[var(--muted)]/50 p-3 flex justify-between items-center gap-2">
          <div>
            <p class="font-semibold text-sm">${escapeHtml(item.fruit_name)}</p>
            <p class="text-xs text-[var(--muted-foreground)]">Awal: ${escapeHtml(item.quantity_kg)} kg</p>
            ${loss > 0 ? `<p class="text-[11px] font-medium text-amber-600 dark:text-amber-400">Susut: -${loss} kg</p>` : ''}
          </div>
          <div class="text-right">
            <span class="inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              Terverifikasi: ${escapeHtml(item.verified_kg)} kg
            </span>
          </div>
        </div>
      `;
    }).join('');

    const latestTel = (batch.telemetry || [])[0];
    const telemetryBadge = latestTel
      ? `<span class="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
          latestTel.status === 'NORMAL'
            ? 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
            : 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
        }">
          ${escapeHtml(latestTel.temperature_c)}°C · ${escapeHtml(latestTel.humidity_pct)}% RH (${escapeHtml(latestTel.status)})
        </span>`
      : '';

    const telemetryListHtml = (batch.telemetry || []).length > 0
      ? batch.telemetry.slice(0, 4).map((t) => `
          <div class="flex items-center justify-between rounded-lg border bg-[var(--muted)]/40 px-3 py-2 text-xs">
            <div>
              <span class="font-semibold">${escapeHtml(t.temperature_c)}°C &bull; ${escapeHtml(t.humidity_pct)}%</span>
              <span class="text-[var(--muted-foreground)]"> · ${escapeHtml(t.location)} (${escapeHtml(t.sensor_id)})</span>
            </div>
            <span class="font-semibold ${t.status === 'NORMAL' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}">${escapeHtml(t.status)}</span>
          </div>
        `).join('')
      : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada log suhu tercatat.</p>';

    const docsListHtml = (batch.documents || []).length > 0
      ? batch.documents.slice(0, 4).map((d) => `
          <div class="rounded-lg border bg-[var(--muted)]/40 px-3 py-2 text-xs space-y-0.5">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold truncate">${escapeHtml(d.doc_name)}</span>
              <span class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary shrink-0">${escapeHtml(d.doc_type)}</span>
            </div>
            <p class="font-mono text-[10px] text-[var(--muted-foreground)] truncate">${escapeHtml(d.file_hash)}</p>
          </div>
        `).join('')
      : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada dokumen terlampir.</p>';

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
        <div class="flex flex-wrap justify-between items-center gap-2 font-sans font-semibold mb-1">
          <span class="text-primary">${escapeHtml(tx.action)}</span>
          <div class="flex items-center gap-1.5">
            <span class="text-[var(--muted-foreground)]">Block #${escapeHtml(tx.block_number)}</span>
            ${tx.explorer_url ? `<a href="${escapeHtml(tx.explorer_url)}" target="_blank" rel="noopener" class="rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20">Explorer</a>` : ''}
            <button type="button" onclick="openVerifyForHash('${escapeHtml(tx.tx_hash)}')"
              class="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 transition-colors hover:bg-emerald-500/20">
              Verifikasi
            </button>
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
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-lg font-bold tracking-tight">${escapeHtml(batch.tracking_number)}</h3>
            <span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadgeClass(batch.status)}">
              ${escapeHtml(batch.status)}
            </span>
            <span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              integrity.tampered
                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            }">
              ${integrity.tampered ? '⚠ Data Dimanipulasi' : '✓ Integritas Terjaga'}
            </span>
            ${telemetryBadge}
          </div>
          <p class="text-xs text-[var(--muted-foreground)] mt-1.5">
            Asal: <b class="text-[var(--foreground)]">${escapeHtml(batch.plantation_name)}</b> → Gudang: <b class="text-[var(--foreground)]">${escapeHtml(batch.warehouse_name)}</b> → Tujuan: <b class="text-[var(--foreground)]">${escapeHtml(batch.supermarket_name)}</b>
          </p>
          <p class="text-xs text-[var(--muted-foreground)] mt-1">
            Panen: ${escapeHtml(batch.harvest_date)} | Kondisi: ${escapeHtml(batch.condition_note)} | Lokasi Penyimpanan: <span class="font-medium text-emerald-600 dark:text-emerald-400">${escapeHtml(batch.storage_location)}</span>
          </p>
        </div>
        <div class="flex flex-col items-end gap-2">
          <div class="text-right">
            <p class="text-2xl font-bold text-primary">${escapeHtml(batch.total_weight_kg)} kg</p>
            <p class="text-[11px] font-mono text-[var(--muted-foreground)]">Doc Hash: ${escapeHtml((batch.offchain_hash || '').slice(0, 22))}...</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" onclick="openQrModal('${escapeHtml(batch.tracking_number)}')"
              class="inline-flex items-center gap-1.5 rounded-lg border bg-[var(--muted)] px-2.5 py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              QR Trace
            </button>
            <button type="button" onclick="setDashboardView('farmtofork', '${escapeHtml(batch.tracking_number)}')"
              class="inline-flex items-center gap-1 rounded-lg border bg-[var(--muted)] px-2.5 py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              Farm-to-Fork
            </button>
            <a href="/track.html?batch=${encodeURIComponent(batch.tracking_number)}" target="_blank" rel="noopener"
              title="Buka di halaman publik terpisah"
              class="inline-flex items-center gap-1 rounded-lg border bg-[var(--muted)] px-2.5 py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              Publik &nearr;
            </a>
          </div>
        </div>
      </div>

      <!-- Komposisi Buah -->
      <div>
        <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-2.5">
          Komposisi Buah (${(batch.items || []).length} Jenis · Terverifikasi ${escapeHtml(batch.total_verified_kg)} kg${batch.shrinkage_kg > 0 ? ` · Susut ${escapeHtml(batch.shrinkage_kg)} kg` : ''})
        </h4>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">${itemsHtml}</div>
      </div>

      <!-- Panel Aksi Organisasi -->
      ${actionButtons}

      <!-- Cold Chain IoT & Dokumen Proof -->
      <div class="grid md:grid-cols-2 gap-4">
        <div class="rounded-xl border bg-[var(--muted)]/25 p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Monitoring Cold Chain (IoT)</h4>
            <button type="button" onclick="toggleSectionEl('telForm_${batch.id}')"
              class="rounded-md border bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 hover:text-primary">
              + Catat Suhu
            </button>
          </div>
          <form id="telForm_${batch.id}" onsubmit="submitTelemetry(event, ${batch.id})" class="hidden grid grid-cols-2 gap-2 rounded-lg border bg-[var(--card)] p-3">
            <input type="number" step="0.1" id="telTemp_${batch.id}" value="4.5" required placeholder="Suhu °C" class="dropx-input h-8 px-2 text-xs">
            <input type="number" step="0.1" id="telHum_${batch.id}" value="85" required placeholder="Kelembapan %" class="dropx-input h-8 px-2 text-xs">
            <input type="text" id="telLoc_${batch.id}" value="${escapeHtml(user?.org_name || 'Cold Storage')}" required placeholder="Lokasi" class="dropx-input h-8 px-2 text-xs">
            <input type="text" id="telSensor_${batch.id}" value="IOT-TH-01" required placeholder="Sensor ID" class="dropx-input h-8 px-2 text-xs">
            <button type="submit" id="telBtn_${batch.id}" class="col-span-2 h-8 rounded-lg bg-primary text-xs font-medium text-white hover:bg-primary-600">
              Simpan Log Sensor
            </button>
          </form>
          <div class="space-y-1.5">${telemetryListHtml}</div>
        </div>

        <div class="rounded-xl border bg-[var(--muted)]/25 p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Lampiran Sertifikat &amp; Foto</h4>
            <button type="button" onclick="toggleSectionEl('docForm_${batch.id}')"
              class="rounded-md border bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 hover:text-primary">
              + Lampirkan Bukti
            </button>
          </div>
          <form id="docForm_${batch.id}" onsubmit="submitDocument(event, ${batch.id})" class="hidden space-y-2 rounded-lg border bg-[var(--card)] p-3">
            <div class="grid grid-cols-2 gap-2">
              <select id="docType_${batch.id}" class="dropx-input h-8 px-2 text-xs">
                <option value="Surat Jalan">Surat Jalan</option>
                <option value="Sertifikat Mutu/Organik">Sertifikat Mutu/Organik</option>
                <option value="Foto Kondisi">Foto Kondisi</option>
              </select>
              <input type="text" id="docName_${batch.id}" placeholder="Nama Dokumen / Foto" class="dropx-input h-8 px-2 text-xs">
            </div>
            <input type="file" id="docFile_${batch.id}" class="block w-full text-[11px] text-[var(--muted-foreground)]">
            <input type="text" id="docNotes_${batch.id}" placeholder="Catatan singkat (opsional)" class="dropx-input h-8 px-2 text-xs">
            <button type="submit" id="docBtn_${batch.id}" class="w-full h-8 rounded-lg bg-primary text-xs font-medium text-white hover:bg-primary-600">
              Catat ke Ledger
            </button>
          </form>
          <div class="space-y-1.5">${docsListHtml}</div>
        </div>
      </div>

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

function applyFiltersAndRender() {
  const query = (document.getElementById('batchSearchInput')?.value || '').trim().toLowerCase();
  const filtered = allBatches.filter((b) => {
    if (currentStatusFilter === 'completed' && b.status !== 'Completed') return false;
    if (currentStatusFilter === 'active' && b.status === 'Completed') return false;
    if (!query) return true;
    return [b.tracking_number, b.status, b.storage_location, b.condition_note, b.plantation_name, b.warehouse_name, b.supermarket_name]
      .some((v) => String(v || '').toLowerCase().includes(query));
  });
  renderBatches(filtered);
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
    renderAnalyticsCharts(allBatches);

    if (user.role === 'plantation') {
      suggestNextTrackingNumber(allBatches);
    }

    if (currentView === 'verify') {
      renderVerifyQuickList();
    } else if (currentView === 'farmtofork') {
      populateFarmToForkSelect();
    }

    applyFiltersAndRender();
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

document.getElementById('batchSearchInput')?.addEventListener('input', () => {
  if (currentView === 'verify' || currentView === 'farmtofork') {
    setDashboardView('batches');
  } else {
    applyFiltersAndRender();
  }
});

function renderVerifyInputsHtml(batch) {
  const fields = (batch.items || []).map((item) => `
    <div class="space-y-1">
      <label for="verifyItem_${batch.id}_${item.id}" class="text-[11px] font-medium text-[var(--muted-foreground)]">
        ${escapeHtml(item.fruit_name)} (Awal ${escapeHtml(item.quantity_kg)} kg)
      </label>
      <input type="number" min="0" step="any"
        id="verifyItem_${batch.id}_${item.id}"
        value="${escapeHtml(item.verified_kg)}"
        oninput="updateLiveWeightSummary(${batch.id})"
        class="dropx-input h-8 px-2 text-xs">
    </div>
  `).join('');

  return `
    <div class="w-full grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-emerald-500/20">
      ${fields}
    </div>
    <p id="verifySummary_${batch.id}" class="text-xs font-medium text-[var(--muted-foreground)]">
      Total Terverifikasi: ${escapeHtml(batch.total_verified_kg)} kg${batch.shrinkage_kg > 0 ? ` (Susut: ${escapeHtml(batch.shrinkage_kg)} kg)` : ''}
    </p>
  `;
}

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
        <span class="text-sm font-medium">Tahap 2: Kirim batch ke ${escapeHtml(batch.warehouse_name)}.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'ship_warehouse', this)"
          class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Kirim Batch ke Gudang
        </button>
      </div>`;
    }
  }

  if (user.role === 'warehouse') {
    if (batch.status === 'ShippedToWarehouse') {
      return `<div class="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm font-medium">Tahap 3: Terima batch &amp; verifikasi berat aktual per buah (Awal ${escapeHtml(weightLabel)}) di ${escapeHtml(user.org_name)}.</span>
          <button type="button" onclick="handleStageAction(${batch.id}, 'received_warehouse', this)"
            class="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
            Terima &amp; Verifikasi Kuantitas
          </button>
        </div>
        ${renderVerifyInputsHtml(batch)}
      </div>`;
    }
    if (batch.status === 'ReceivedAtWarehouse') {
      return `<div class="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm font-medium">Tahap 4: Kirim batch dari Cold Storage Zone B-04 ke ${escapeHtml(batch.supermarket_name)}.</span>
        <button type="button" onclick="handleStageAction(${batch.id}, 'ship_supermarket', this)"
          class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
          Kirim ke Supermarket
        </button>
      </div>`;
    }
  }

  if (user.role === 'supermarket') {
    if (batch.status === 'ShippedToSupermarket') {
      return `<div class="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm font-medium">Tahap Final: Verifikasi berat diterima (${escapeHtml(weightLabel)}) &amp; konfirmasi di ${escapeHtml(user.org_name)}.</span>
          <button type="button" onclick="handleStageAction(${batch.id}, 'completed', this)"
            class="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
            Konfirmasi Penerimaan (Completed)
          </button>
        </div>
        ${renderVerifyInputsHtml(batch)}
      </div>`;
    }
  }

  const waitingInfo = {
    Created: 'Menunggu Perkebunan mencatat panen & pengemasan.',
    HarvestedAndPacked: `Menunggu Perkebunan mengirim batch ke ${batch.warehouse_name}.`,
    ShippedToWarehouse: `Batch dalam perjalanan — menunggu verifikasi penerimaan di ${batch.warehouse_name}.`,
    ReceivedAtWarehouse: `Menunggu Gudang mengirim batch ke ${batch.supermarket_name}.`,
    ShippedToSupermarket: `Batch dalam perjalanan — menunggu konfirmasi penerimaan di ${batch.supermarket_name}.`,
    Completed: `Siklus distribusi batch selesai dan telah diverifikasi di ${batch.supermarket_name}.`
  };

  return `<div class="rounded-xl border bg-[var(--muted)]/50 px-4 py-3 text-xs text-[var(--muted-foreground)] flex items-center justify-between gap-2">
    <span>${escapeHtml(waitingInfo[batch.status] || 'Status batch sedang diproses.')}</span>
    <span class="font-medium text-[var(--foreground)]">${escapeHtml(batch.status)}</span>
  </div>`;
}

function collectVerifiedItems(batch) {
  if (!batch || !Array.isArray(batch.items)) return null;
  const items = [];
  for (const item of batch.items) {
    const input = document.getElementById(`verifyItem_${batch.id}_${item.id}`);
    if (input) {
      items.push({ id: item.id, verified_kg: Math.max(0, Number(input.value) || 0) });
    }
  }
  return items.length > 0 ? items : null;
}

function handleStageAction(batchId, stageKey, btn) {
  const batch = allBatches.find((b) => b.id === batchId);
  const fruitCount = batch ? (batch.items || []).length : 0;
  const orgName = user?.org_name || 'Organisasi';
  const verifiedItems = collectVerifiedItems(batch);
  const totalVerified = verifiedItems
    ? Number(verifiedItems.reduce((s, i) => s + i.verified_kg, 0).toFixed(2))
    : Number(batch?.total_weight_kg || 0);
  const loss = Number((Number(batch?.total_weight_kg || 0) - totalVerified).toFixed(2));
  const lossText = loss > 0 ? ` (susut ${loss} kg)` : '';

  const actions = {
    harvested: [
      'HarvestedAndPacked',
      orgName,
      'Panen selesai & dikemas dalam crate berventilasi',
      null,
      null
    ],
    ship_warehouse: [
      'ShippedToWarehouse',
      `Perjalanan ke ${batch?.warehouse_name || 'Gudang'}`,
      `Armada truk berpendingin berangkat menuju ${batch?.warehouse_name || 'Gudang Distribusi'}`,
      null,
      null
    ],
    received_warehouse: [
      'ReceivedAtWarehouse',
      orgName,
      `Diterima di ${orgName}. Kuantitas ${fruitCount} jenis buah terverifikasi ${totalVerified} kg${lossText}`,
      'Cold Storage Zone B-04',
      verifiedItems
    ],
    ship_supermarket: [
      'ShippedToSupermarket',
      `Perjalanan ke ${batch?.supermarket_name || 'Supermarket'}`,
      `Dikirim dari Cold Storage Zone B-04 menuju ${batch?.supermarket_name || 'Supermarket'}`,
      'Dalam Pengiriman ke Supermarket',
      null
    ],
    completed: [
      'Completed',
      orgName,
      `Produk diterima & diverifikasi (${totalVerified} kg${lossText}) oleh ${orgName}. Siklus Selesai.`,
      `Display Buah Segar ${orgName}`,
      verifiedItems
    ]
  };

  const params = actions[stageKey];
  if (!params) return;
  return updateStatus(batchId, params[0], params[1], params[2], params[3], params[4], btn);
}

async function updateStatus(batchId, status, location, notes, storage_location = null, verified_items = null, btn = null) {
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
      body: JSON.stringify({ status, location, notes, storage_location, verified_items })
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
  const rawItems = Array.from(document.querySelectorAll('#batchItemsRows .batch-item-row')).map((row) => ({
    fruit_name: row.querySelector('.batch-item-name')?.value.trim() || '',
    quantity_kg: Number(row.querySelector('.batch-item-qty')?.value)
  }));
  const items = rawItems.filter((i) => i.fruit_name && Number.isFinite(i.quantity_kg) && i.quantity_kg > 0);

  if (items.length === 0) {
    showToast('Minimal satu barang dengan nama & berat > 0 kg wajib diisi.', true);
    return;
  }

  const payload = {
    tracking_number: document.getElementById('newTrackingNumber').value.trim(),
    harvest_date: document.getElementById('newHarvestDate').value,
    condition_note: document.getElementById('newCondition').value.trim(),
    target_warehouse_name: document.getElementById('targetWarehouseSelect')?.value || 'Gudang Distribusi B',
    target_supermarket_name: document.getElementById('targetSupermarketSelect')?.value || 'Supermarket C',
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
  loadNetworkInfoAndOrganizations();
  loadBatches();
}
