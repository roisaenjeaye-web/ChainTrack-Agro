let token = localStorage.getItem('ct_token');
let user = JSON.parse(localStorage.getItem('ct_user') || 'null');

function refreshAuthBadges() {
  if (!user) return;
  document.getElementById('orgBadge').textContent = `${user.org_name} (${user.role.toUpperCase()})`;
  document.getElementById('walletBadge').textContent = `Wallet: ${user.wallet}`;
  const dropdownOrgEl = document.getElementById('dropdownOrgName');
  const dropdownWalletEl = document.getElementById('dropdownWallet');
  const avatarInitialsEl = document.getElementById('userAvatarInitials');
  if (dropdownOrgEl) dropdownOrgEl.textContent = `${user.org_name} (${user.role.toUpperCase()})`;
  if (dropdownWalletEl) dropdownWalletEl.textContent = user.email ? `${user.email} · ${user.wallet || ''}` : (user.wallet || '');
  if (avatarInitialsEl && user.org_name) {
    const initials = user.org_name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    avatarInitialsEl.textContent = initials || 'CT';
  }
}

if (!token || !user) {
  window.location.href = '/index.html';
} else {
  refreshAuthBadges();

  if (user.role === 'plantation') {
    document.getElementById('plantationCreatePanel').classList.remove('hidden');
    document.getElementById('navCreateBatch')?.classList.remove('hidden');
    const dateInput = document.getElementById('newHarvestDate');
    if (dateInput && !dateInput.value) {
      dateInput.value = new Date().toISOString().slice(0, 10);
    }
    initDefaultBatchItems();
  }

  if (user.role === 'admin') {
    document.getElementById('navAdmin')?.classList.remove('hidden');
  }
}

function addBatchItemRow(defaultName = '', defaultQty = '') {
  const container = document.getElementById('batchItemsRows');
  if (!container) return;

  const row = document.createElement('div');
  row.className = 'batch-item-row grid grid-cols-[1fr_84px_auto] sm:grid-cols-[1fr_140px_auto] gap-2 items-center';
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
let currentBatchScope = 'all';
let toastTimer = null;
let fruitChartInstance = null;
let statusChartInstance = null;
let dashboardMapInstance = null;
let ftfMapInstance = null;
let sidebarCollapsed = localStorage.getItem('ct_sidebar_collapsed') === 'true';

function applySidebarCollapse() {
  const sidebar = document.getElementById('appSidebar');
  if (!sidebar) return;
  sidebar.classList.toggle('lg:w-[60px]', sidebarCollapsed);
  sidebar.classList.toggle('lg:w-[252px]', !sidebarCollapsed);
  sidebar.querySelectorAll('.sidebar-label').forEach((el) => {
    el.classList.toggle('lg:hidden', sidebarCollapsed);
  });
}

applySidebarCollapse();

function toggleCollapseSidebar() {
  sidebarCollapsed = !sidebarCollapsed;
  localStorage.setItem('ct_sidebar_collapsed', String(sidebarCollapsed));
  applySidebarCollapse();
  setTimeout(() => {
    dashboardMapInstance?.invalidateSize?.();
    ftfMapInstance?.invalidateSize?.();
  }, 220);
}

function setMobileSidebar(open) {
  const sidebar = document.getElementById('appSidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (!sidebar || !backdrop) return;
  if (open) {
    document.getElementById('userMenuDropdown')?.classList.add('hidden');
    document.getElementById('notifDropdown')?.classList.add('hidden');
  }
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
  document.getElementById('notifDropdown')?.classList.add('hidden');
  document.getElementById('userMenuDropdown')?.classList.toggle('hidden');
}

function toggleNotifications() {
  document.getElementById('userMenuDropdown')?.classList.add('hidden');
  document.getElementById('notifDropdown')?.classList.toggle('hidden');
}

document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('userMenuDropdown');
  const btn = document.getElementById('userMenuBtn');
  if (dropdown && btn && !dropdown.contains(e.target) && !btn.contains(e.target)) {
    dropdown.classList.add('hidden');
  }
  const nDrop = document.getElementById('notifDropdown');
  const nBtn = document.getElementById('notifBtn');
  if (nDrop && nBtn && !nDrop.contains(e.target) && !nBtn.contains(e.target)) {
    nDrop.classList.add('hidden');
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    document.getElementById('batchSearchInput')?.focus();
  }
  if (e.key === 'Escape') {
    setMobileSidebar(false);
    closeQrModal();
    closeProfileModal();
    closeDocPreviewModal();
  }
});

function updateNavActiveState(view) {
  const navMap = {
    overview: 'navOverview',
    create: 'navCreateBatch',
    batches: 'navBatches',
    verify: 'navVerify',
    farmtofork: 'navFarmToFork',
    admin: 'navAdmin'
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
  const adminEl = document.getElementById('adminSection');
  const crumbEl = document.getElementById('pageBreadcrumbCurrent');
  const titleEl = document.getElementById('pageTitle');
  const subtitleEl = document.getElementById('pageSubtitle');

  const isPlantation = user?.role === 'plantation';

  if (view === 'verify') {
    statsEl?.classList.add('hidden');
    createEl?.classList.add('hidden');
    batchesEl?.classList.add('hidden');
    ftfEl?.classList.add('hidden');
    adminEl?.classList.add('hidden');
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
    adminEl?.classList.add('hidden');
    ftfEl?.classList.remove('hidden');
    if (crumbEl) crumbEl.textContent = 'Farm-to-Fork QR';
    if (titleEl) titleEl.textContent = 'Farm-to-Fork Traceability & QR Label';
    if (subtitleEl) subtitleEl.textContent = 'Pratinjau halaman jejak digital produk langsung di dashboard atau buka versi publik untuk scan QR.';
    populateFarmToForkSelect(selectedTracking);
    scrollMainToTarget(null);
    return;
  }

  if (view === 'admin') {
    statsEl?.classList.add('hidden');
    createEl?.classList.add('hidden');
    batchesEl?.classList.add('hidden');
    verifyEl?.classList.add('hidden');
    ftfEl?.classList.add('hidden');
    adminEl?.classList.remove('hidden');
    if (crumbEl) crumbEl.textContent = 'Kelola Organisasi';
    if (titleEl) titleEl.textContent = 'Tata Kelola Organisasi Jaringan';
    if (subtitleEl) subtitleEl.textContent = 'Setujui, aktifkan, atau nonaktifkan node organisasi pada jaringan ChainTrack Agro.';
    loadAdminUsers();
    scrollMainToTarget(null);
    return;
  }

  // Untuk overview, create, dan batches: tampilkan ketiga bagian agar bisa di-scroll bersama
  statsEl?.classList.remove('hidden');
  if (createEl) createEl.classList.toggle('hidden', !isPlantation);
  batchesEl?.classList.remove('hidden');
  verifyEl?.classList.add('hidden');
  ftfEl?.classList.add('hidden');
  adminEl?.classList.add('hidden');

  if (crumbEl) crumbEl.textContent = 'Dashboard';
  if (titleEl) titleEl.textContent = 'Monitoring Distribusi Buah & Ledger';
  if (subtitleEl) subtitleEl.textContent = 'Pantau batch pengiriman hasil panen dari Perkebunan hingga Supermarket secara transparan.';

  suppressScrollSpyUntil = Date.now() + 700;

  if (view === 'overview') {
    scrollMainToTarget(null);
    setTimeout(() => dashboardMapInstance?.invalidateSize?.(), 200);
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

let scrollSpyTicking = false;
document.getElementById('mainScrollArea')?.addEventListener('scroll', () => {
  if (currentView === 'verify' || currentView === 'farmtofork' || currentView === 'admin' || Date.now() < suppressScrollSpyUntil) return;
  if (scrollSpyTicking) return;
  scrollSpyTicking = true;
  requestAnimationFrame(() => {
    scrollSpyTicking = false;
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
}, { passive: true });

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

  const currentIdx = FTF_STAGES.findIndex((s) => s.key === batch.status);
  const isTerminalIssue = batch.status === 'Rejected' || batch.status === 'Recalled';
  const integrity = batch.integrity || { verified: true, tampered: false };

  const issueBannerHtml = isTerminalIssue
    ? `
      <div class="dropx-card p-5 border border-red-500/40 bg-red-500/10 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h4 class="text-sm font-bold text-red-600 dark:text-red-400">
            ${batch.status === 'Rejected' ? 'Peringatan: Batch Ditolak (Rejected)' : 'Peringatan: Penarikan Produk (Recalled)'}
          </h4>
          <p class="text-xs text-[var(--muted-foreground)] mt-0.5">
            Siklus distribusi batch ini dihentikan oleh node terkait. Periksa riwayat distribusi di bawah untuk alasan detail.
          </p>
        </div>
        <span class="rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-xs font-bold text-red-600 dark:text-red-400">
          ${escapeHtml(batch.status)}
        </span>
      </div>`
    : '';

  const stepperHtml = FTF_STAGES.map((stage, idx) => {
    const done = !isTerminalIssue && currentIdx >= 0 && idx <= currentIdx;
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
        <div class="min-w-0 flex-1">
          <p class="font-semibold">${escapeHtml(t.temperature_c)}°C &bull; ${escapeHtml(t.humidity_pct)}% RH</p>
          <p class="text-[11px] text-[var(--muted-foreground)] break-words">${escapeHtml(t.location)} (${escapeHtml(t.sensor_id)}) &bull; ${formatTimestamp(t.recorded_at)}</p>
        </div>
        <span class="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
          t.status === 'NORMAL'
            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
            : 'bg-red-500/15 text-red-600 dark:text-red-400'
        }">${escapeHtml(t.status)}</span>
      </div>
    `).join('')
    : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada data log sensor suhu.</p>';

  const docsHtml = (batch.documents || []).length > 0
    ? batch.documents.map((d) => `
      <div class="rounded-lg border bg-[var(--muted)]/40 p-3 text-xs space-y-1 min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-semibold break-words">${escapeHtml(d.doc_name)}</span>
          <div class="flex items-center gap-1.5 shrink-0">
            ${d.file_data ? `<button type="button" onclick="openDocPreviewModal(${batch.id}, ${d.id})" class="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20">Pratinjau</button>` : ''}
            <span class="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">${escapeHtml(d.doc_type)}</span>
          </div>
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
    ${issueBannerHtml}

    <div class="dropx-card p-4 sm:p-5 border ${integrity.tampered ? 'border-red-500/40 bg-red-500/10' : 'border-emerald-500/40 bg-emerald-500/10'} flex flex-wrap items-center justify-between gap-3 sm:gap-4">
      <div class="flex items-center gap-3 min-w-0">
        <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${integrity.tampered ? 'bg-red-500 text-white' : 'bg-emerald-600 text-white'}">
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/></svg>
        </div>
        <div class="min-w-0">
          <h4 class="text-sm font-bold ${integrity.tampered ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}">
            ${integrity.tampered ? 'PERINGATAN: Data Off-Chain Terindikasi Dimanipulasi!' : 'Terverifikasi Otentik &amp; Integritas Terjaga'}
          </h4>
          <p class="text-xs text-[var(--muted-foreground)]">
            Audit segel SHA-256 cocok dengan catatan ledger untuk batch <b>${escapeHtml(batch.tracking_number)}</b>.
          </p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span class="rounded-full bg-[var(--card)] border px-3 py-1 font-mono text-[11px]">
          ${escapeHtml((integrity.computedSeal || '').slice(0, 22))}...
        </span>
        <button type="button" onclick="printBatchReport('${escapeHtml(batch.tracking_number)}')"
          class="rounded-lg border bg-[var(--card)] px-3 py-1 text-xs font-medium hover:border-primary/40 hover:text-primary">
          Cetak Sertifikat
        </button>
      </div>
    </div>

    <div class="dropx-card p-4 sm:p-6 grid gap-5 sm:gap-6 md:grid-cols-[1fr_auto] items-center">
      <div class="space-y-3 min-w-0">
        <div class="flex flex-wrap items-center gap-2.5">
          <h3 class="text-xl sm:text-2xl font-bold tracking-tight">${escapeHtml(batch.tracking_number)}</h3>
          <span class="rounded-full border px-3 py-0.5 text-xs font-semibold ${getStatusBadgeClass(batch.status)}">${escapeHtml(batch.status)}</span>
        </div>
        <p class="text-sm text-[var(--muted-foreground)]">
          <b class="text-[var(--foreground)]">${escapeHtml(batch.plantation_name)}</b> &rarr; <b class="text-[var(--foreground)]">${escapeHtml(batch.warehouse_name)}</b> &rarr; <b class="text-[var(--foreground)]">${escapeHtml(batch.supermarket_name)}</b>
        </p>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 pt-1 text-xs">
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

      <div class="flex flex-col items-center justify-self-center md:justify-self-auto rounded-xl border bg-white p-3 text-slate-900 shadow-sm">
        <img src="${qrUrl}" alt="QR Code ${escapeHtml(batch.tracking_number)}" class="h-32 w-32">
        <span class="mt-1.5 font-mono text-[11px] font-semibold">${escapeHtml(batch.tracking_number)}</span>
      </div>
    </div>

    <div class="dropx-card p-4 sm:p-6">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)] mb-4">Alur Perjalanan Farm-to-Fork</h4>
      <div class="grid grid-cols-3 sm:grid-cols-6 gap-3 sm:gap-4">${stepperHtml}</div>
    </div>

    <div class="dropx-card p-4 sm:p-6 space-y-3">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Peta Rute Distribusi Geospasial</h4>
      <div id="ftfRouteMap" class="h-52 sm:h-64 w-full rounded-xl border bg-[var(--muted)]/30 z-0"></div>
    </div>

    <div class="dropx-card p-4 sm:p-6 space-y-3">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Komposisi &amp; Rekonsiliasi Berat (${(batch.items || []).length} Barang)</h4>
      <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">${itemsHtml}</div>
    </div>

    <div class="grid gap-4 sm:gap-6 md:grid-cols-2">
      <div class="dropx-card min-w-0 p-4 sm:p-6 space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Monitoring Cold Chain</h4>
        <div class="space-y-2">${telemetryHtml}</div>
      </div>
      <div class="dropx-card min-w-0 p-4 sm:p-6 space-y-3">
        <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Dokumen &amp; Sertifikasi</h4>
        <div class="space-y-2">${docsHtml}</div>
      </div>
    </div>

    <div class="dropx-card p-4 sm:p-6 space-y-3">
      <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Riwayat Tracking Distribusi</h4>
      <div class="space-y-3 pl-1">${historyHtml}</div>
    </div>
  `;

  renderFtfRouteMap(batch);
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
    case 'Rejected':
    case 'Recalled':
      return 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30';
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
    ? 'fixed bottom-4 left-3.5 right-3.5 sm:left-auto sm:right-6 sm:max-w-md z-50 rounded-xl px-4 py-3 text-sm font-medium border border-red-500/35 bg-red-50 dark:bg-red-950/90 text-red-700 dark:text-red-300 shadow-lg backdrop-blur-sm animate-fade-in-up'
    : 'fixed bottom-4 left-3.5 right-3.5 sm:left-auto sm:right-6 sm:max-w-md z-50 rounded-xl px-4 py-3 text-sm font-medium border border-emerald-500/35 bg-emerald-50 dark:bg-emerald-950/90 text-emerald-700 dark:text-emerald-300 shadow-lg backdrop-blur-sm animate-fade-in-up';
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
  modal?.classList.add('flex');
}

function closeQrModal() {
  const modal = document.getElementById('qrModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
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
    const isNarrow = window.innerWidth < 640;
    if (statusChartInstance) statusChartInstance.destroy();
    statusChartInstance = new Chart(statusCtx, {
      type: 'doughnut',
      data: {
        labels: statusLabels.length ? statusLabels : ['Kosong'],
        datasets: [
          {
            data: statusData.length ? statusData : [1],
            backgroundColor: ['#f59e0b', '#6366f1', '#06b6d4', '#8b5cf6', '#3b82f6', '#10b981', '#ef4444', '#dc2626'],
            borderWidth: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '62%',
        plugins: {
          legend: { position: isNarrow ? 'bottom' : 'right', labels: { color: textColor, boxWidth: 10, padding: isNarrow ? 10 : 12, font: { size: 11 } } }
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

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file'));
    reader.readAsDataURL(file);
  });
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
  let fileData = null;

  const selectedFile = fileInput?.files?.[0];
  if (selectedFile) {
    if (!docName) docName = selectedFile.name;
    fileHash = await computeFileSha256(selectedFile);
    const allowedMime = /^(image\/(png|jpeg|jpg|webp|gif)|application\/pdf)$/i;
    if (selectedFile.size <= 512000 && allowedMime.test(selectedFile.type)) {
      try {
        fileData = await readFileAsDataUrl(selectedFile);
      } catch {
        fileData = null;
      }
    } else if (selectedFile.size > 512000) {
      showToast('Ukuran file > 500KB: hanya hash SHA-256 yang dicatat ke ledger (tanpa pratinjau).');
    }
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
      body: JSON.stringify({ doc_type: docType, doc_name: docName, file_hash: fileHash, file_data: fileData, notes })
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
        <div class="rounded-lg border bg-[var(--muted)]/50 p-3 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1.5 min-w-0">
          <div class="min-w-0">
            <p class="font-semibold text-sm truncate">${escapeHtml(item.fruit_name)}</p>
            <p class="text-xs text-[var(--muted-foreground)]">Awal: ${escapeHtml(item.quantity_kg)} kg</p>
            ${loss > 0 ? `<p class="text-[11px] font-medium text-amber-600 dark:text-amber-400">Susut: -${loss} kg</p>` : ''}
          </div>
          <div class="sm:text-right shrink-0">
            <span class="inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] sm:text-xs font-medium text-emerald-600 dark:text-emerald-400">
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
          <div class="flex items-center justify-between gap-2 rounded-lg border bg-[var(--muted)]/40 px-3 py-2 text-xs">
            <div class="min-w-0 flex-1">
              <span class="font-semibold">${escapeHtml(t.temperature_c)}°C &bull; ${escapeHtml(t.humidity_pct)}%</span>
              <span class="text-[var(--muted-foreground)] break-words"> · ${escapeHtml(t.location)} (${escapeHtml(t.sensor_id)})</span>
            </div>
            <span class="shrink-0 font-semibold ${t.status === 'NORMAL' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}">${escapeHtml(t.status)}</span>
          </div>
        `).join('')
      : '<p class="text-xs text-[var(--muted-foreground)]">Belum ada log suhu tercatat.</p>';

    const docsListHtml = (batch.documents || []).length > 0
      ? batch.documents.slice(0, 4).map((d) => `
          <div class="rounded-lg border bg-[var(--muted)]/40 px-3 py-2 text-xs space-y-0.5 min-w-0">
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <span class="font-semibold break-words min-w-0">${escapeHtml(d.doc_name)}</span>
              <div class="flex items-center gap-1.5 shrink-0">
                ${d.file_data ? `<button type="button" onclick="openDocPreviewModal(${batch.id}, ${d.id})" class="rounded bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20">Pratinjau</button>` : ''}
                <span class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">${escapeHtml(d.doc_type)}</span>
              </div>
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
          <div class="flex flex-wrap items-center gap-1.5">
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
    card.className = 'dropx-card min-w-0 p-4 sm:p-6 space-y-4 sm:space-y-5 animate-fade-in-up';
    card.innerHTML = `
      <div class="flex flex-wrap justify-between items-start gap-4 border-b pb-4">
        <div class="min-w-0 flex-1">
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
          <p class="text-xs text-[var(--muted-foreground)] mt-1.5 break-words">
            Asal: <b class="text-[var(--foreground)]">${escapeHtml(batch.plantation_name)}</b> → Gudang: <b class="text-[var(--foreground)]">${escapeHtml(batch.warehouse_name)}</b> → Tujuan: <b class="text-[var(--foreground)]">${escapeHtml(batch.supermarket_name)}</b>
          </p>
          <p class="text-xs text-[var(--muted-foreground)] mt-1 break-words">
            Panen: ${escapeHtml(batch.harvest_date)} | Kondisi: ${escapeHtml(batch.condition_note)} | Lokasi Penyimpanan: <span class="font-medium text-emerald-600 dark:text-emerald-400">${escapeHtml(batch.storage_location)}</span>
          </p>
        </div>
        <div class="flex flex-col items-start sm:items-end gap-2 w-full sm:w-auto">
          <div class="sm:text-right">
            <p class="text-xl sm:text-2xl font-bold text-primary">${escapeHtml(batch.total_weight_kg)} kg</p>
            <p class="text-[11px] font-mono text-[var(--muted-foreground)]">Doc Hash: ${escapeHtml((batch.offchain_hash || '').slice(0, 22))}...</p>
          </div>
          <div class="flex flex-wrap gap-1.5 sm:gap-2">
            <button type="button" onclick="openQrModal('${escapeHtml(batch.tracking_number)}')"
              class="inline-flex items-center gap-1.5 rounded-lg border bg-[var(--muted)] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              QR Trace
            </button>
            <button type="button" onclick="setDashboardView('farmtofork', '${escapeHtml(batch.tracking_number)}')"
              class="inline-flex items-center gap-1 rounded-lg border bg-[var(--muted)] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              Farm-to-Fork
            </button>
            <a href="/track.html?batch=${encodeURIComponent(batch.tracking_number)}" target="_blank" rel="noopener"
              title="Buka di halaman publik terpisah"
              class="inline-flex items-center gap-1 rounded-lg border bg-[var(--muted)] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              Publik &nearr;
            </a>
            <button type="button" onclick="printBatchReport('${escapeHtml(batch.tracking_number)}')"
              title="Cetak Waybill / Sertifikat"
              class="inline-flex items-center gap-1 rounded-lg border bg-[var(--muted)] px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors hover:border-primary/40 hover:text-primary">
              Cetak
            </button>
          </div>
        </div>
      </div>

      <!-- Komposisi Buah -->
      <div>
        <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-2.5">
          Komposisi Buah (${(batch.items || []).length} Jenis · Terverifikasi ${escapeHtml(batch.total_verified_kg)} kg${batch.shrinkage_kg > 0 ? ` · Susut ${escapeHtml(batch.shrinkage_kg)} kg` : ''})
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-3">${itemsHtml}</div>
      </div>

      <!-- Panel Aksi Organisasi -->
      ${actionButtons}

      <!-- Cold Chain IoT & Dokumen Proof -->
      <div class="grid md:grid-cols-2 gap-4">
        <div class="rounded-xl border bg-[var(--muted)]/25 p-3.5 sm:p-4 space-y-3 min-w-0">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Monitoring Cold Chain (IoT)</h4>
            <button type="button" onclick="toggleSectionEl('telForm_${batch.id}')"
              class="rounded-md border bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 hover:text-primary">
              + Catat Suhu
            </button>
          </div>
          <form id="telForm_${batch.id}" onsubmit="submitTelemetry(event, ${batch.id})" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border bg-[var(--card)] p-3">
            <input type="number" step="0.1" id="telTemp_${batch.id}" value="4.5" required placeholder="Suhu °C" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            <input type="number" step="0.1" id="telHum_${batch.id}" value="85" required placeholder="Kelembapan %" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            <input type="text" id="telLoc_${batch.id}" value="${escapeHtml(user?.org_name || 'Cold Storage')}" required placeholder="Lokasi" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            <input type="text" id="telSensor_${batch.id}" value="IOT-TH-01" required placeholder="Sensor ID" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            <button type="submit" id="telBtn_${batch.id}" class="sm:col-span-2 h-9 sm:h-8 rounded-lg bg-primary text-xs font-medium text-white hover:bg-primary-600">
              Simpan Log Sensor
            </button>
          </form>
          <div class="space-y-1.5">${telemetryListHtml}</div>
        </div>

        <div class="rounded-xl border bg-[var(--muted)]/25 p-3.5 sm:p-4 space-y-3 min-w-0">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">Lampiran Sertifikat &amp; Foto</h4>
            <button type="button" onclick="toggleSectionEl('docForm_${batch.id}')"
              class="rounded-md border bg-[var(--card)] px-2.5 py-1 text-[11px] font-medium hover:border-primary/40 hover:text-primary">
              + Lampirkan Bukti
            </button>
          </div>
          <form id="docForm_${batch.id}" onsubmit="submitDocument(event, ${batch.id})" class="hidden space-y-2 rounded-lg border bg-[var(--card)] p-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select id="docType_${batch.id}" class="dropx-input h-9 sm:h-8 px-2 text-xs">
                <option value="Surat Jalan">Surat Jalan</option>
                <option value="Sertifikat Mutu/Organik">Sertifikat Mutu/Organik</option>
                <option value="Foto Kondisi">Foto Kondisi</option>
              </select>
              <input type="text" id="docName_${batch.id}" placeholder="Nama Dokumen / Foto" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            </div>
            <input type="file" id="docFile_${batch.id}" class="block w-full text-[11px] text-[var(--muted-foreground)]">
            <input type="text" id="docNotes_${batch.id}" placeholder="Catatan singkat (opsional)" class="dropx-input h-9 sm:h-8 px-2 text-xs">
            <button type="submit" id="docBtn_${batch.id}" class="w-full h-9 sm:h-8 rounded-lg bg-primary text-xs font-medium text-white hover:bg-primary-600">
              Catat ke Ledger
            </button>
          </form>
          <div class="space-y-1.5">${docsListHtml}</div>
        </div>
      </div>

      <!-- Riwayat & Blockchain -->
      <div class="grid md:grid-cols-2 gap-5 sm:gap-6 pt-2">
        <div class="min-w-0">
          <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-3">Riwayat Tracking Distribusi</h4>
          <div class="space-y-3 pl-1">${historyHtml}</div>
        </div>
        <div class="min-w-0">
          <h4 class="text-[11px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold mb-3">Bukti Transaksi Blockchain</h4>
          <div class="space-y-2 max-h-60 overflow-y-auto smooth-scroll-touch pr-1">${txHtml}</div>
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
    if (currentStatusFilter === 'active' && ['Completed', 'Rejected', 'Recalled'].includes(b.status)) return false;
    if (!query) return true;
    return [b.tracking_number, b.status, b.storage_location, b.condition_note, b.plantation_name, b.warehouse_name, b.supermarket_name]
      .some((v) => String(v || '').toLowerCase().includes(query));
  });
  renderBatches(filtered);
}

async function loadBatches() {
  const container = document.getElementById('batchesContainer');
  try {
    const res = await fetch(`/api/batches?scope=${encodeURIComponent(currentBatchScope)}`, {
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
    renderDashboardRouteMap(allBatches);
    loadNotifications();

    if (user.role === 'plantation') {
      suggestNextTrackingNumber(allBatches);
    }

    if (currentView === 'verify') {
      renderVerifyQuickList();
    } else if (currentView === 'farmtofork') {
      populateFarmToForkSelect();
    } else if (currentView === 'admin' && user.role === 'admin') {
      loadAdminUsers();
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
  if (currentView === 'verify' || currentView === 'farmtofork' || currentView === 'admin') {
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

function renderEmergencyExceptionHtml(batch) {
  if (batch.status === 'Rejected' || batch.status === 'Recalled') return '';
  const canReject = batch.status !== 'Completed' && ['warehouse', 'supermarket', 'admin'].includes(user?.role);
  const canRecall = ['plantation', 'warehouse', 'supermarket', 'admin'].includes(user?.role);
  if (!canReject && !canRecall) return '';

  return `
    <div class="mt-2 pt-2 border-t border-dashed border-[var(--border)] space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span class="text-[var(--muted-foreground)]">Penanganan Eksepsi Mutu / Penarikan:</span>
        <div class="flex flex-wrap gap-1.5">
          ${canReject ? `<button type="button" onclick="toggleRejectBox(${batch.id}, 'Rejected')" class="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 font-medium text-red-600 dark:text-red-400 hover:bg-red-500/20">Tolak Batch (Reject)</button>` : ''}
          ${canRecall ? `<button type="button" onclick="toggleRejectBox(${batch.id}, 'Recalled')" class="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/20">Tarik Produk (Recall)</button>` : ''}
        </div>
      </div>
      <div id="rejectBox_${batch.id}" class="hidden rounded-lg border border-red-500/30 bg-red-500/5 p-3 space-y-2">
        <p id="rejectModeLabel_${batch.id}" class="text-xs font-semibold text-red-600 dark:text-red-400">Alasan Eksepsi</p>
        <input type="text" id="rejectReason_${batch.id}" placeholder="Contoh: Suhu di atas batas aman / buah rusak berat saat inspeksi"
          class="dropx-input h-8 w-full px-2.5 text-xs">
        <div class="flex justify-end gap-2">
          <button type="button" onclick="toggleSectionEl('rejectBox_${batch.id}')" class="rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--muted)]">Batal</button>
          <button type="button" id="rejectConfirmBtn_${batch.id}" onclick="submitRejectOrRecall(${batch.id}, this)"
            class="rounded-md bg-red-600 hover:bg-red-700 px-3 py-1 text-[11px] font-semibold text-white">
            Konfirmasi ke Ledger
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderRoleActions(batch) {
  const weightLabel = `${Number(batch.total_weight_kg)} kg`;
  const emergencyHtml = renderEmergencyExceptionHtml(batch);

  if (user.role === 'plantation') {
    if (batch.status === 'Created') {
      return `<div class="rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm font-medium">Tahap 1: Catat proses panen &amp; pengemasan sebelum pengiriman.</span>
          <button type="button" onclick="handleStageAction(${batch.id}, 'harvested', this)"
            class="h-9 px-4 bg-primary hover:bg-primary-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
            Catat Panen &amp; Pengemasan
          </button>
        </div>
        ${emergencyHtml}
      </div>`;
    }
    if (batch.status === 'HarvestedAndPacked') {
      return `<div class="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm font-medium">Tahap 2: Kirim batch ke ${escapeHtml(batch.warehouse_name)}.</span>
          <button type="button" onclick="handleStageAction(${batch.id}, 'ship_warehouse', this)"
            class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
            Kirim Batch ke Gudang
          </button>
        </div>
        ${emergencyHtml}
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
        ${emergencyHtml}
      </div>`;
    }
    if (batch.status === 'ReceivedAtWarehouse') {
      return `<div class="rounded-xl border border-amber-500/25 bg-amber-500/10 p-4 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm font-medium">Tahap 4: Kirim batch dari Cold Storage Zone B-04 ke ${escapeHtml(batch.supermarket_name)}.</span>
          <button type="button" onclick="handleStageAction(${batch.id}, 'ship_supermarket', this)"
            class="h-9 px-4 bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-white font-medium rounded-lg text-xs shadow-sm transition-colors">
            Kirim ke Supermarket
          </button>
        </div>
        ${emergencyHtml}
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
        ${emergencyHtml}
      </div>`;
    }
  }

  if (batch.status === 'Rejected' || batch.status === 'Recalled') {
    const reason = batch.histories?.[0]?.notes || 'Tidak ada catatan tambahan.';
    return `<div class="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-400 space-y-1">
      <div class="flex items-center justify-between gap-2 font-bold">
        <span>${batch.status === 'Rejected' ? 'BATCH DITOLAK (REJECTED)' : 'PENARIKAN PRODUK (RECALLED)'}</span>
        <span>${escapeHtml(batch.status)}</span>
      </div>
      <p class="text-[var(--foreground)]">Keterangan: ${escapeHtml(reason)}</p>
    </div>`;
  }

  const waitingInfo = {
    Created: 'Menunggu Perkebunan mencatat panen & pengemasan.',
    HarvestedAndPacked: `Menunggu Perkebunan mengirim batch ke ${batch.warehouse_name}.`,
    ShippedToWarehouse: `Batch dalam perjalanan — menunggu verifikasi penerimaan di ${batch.warehouse_name}.`,
    ReceivedAtWarehouse: `Menunggu Gudang mengirim batch ke ${batch.supermarket_name}.`,
    ShippedToSupermarket: `Batch dalam perjalanan — menunggu konfirmasi penerimaan di ${batch.supermarket_name}.`,
    Completed: `Siklus distribusi batch selesai dan telah diverifikasi di ${batch.supermarket_name}.`
  };

  return `<div class="rounded-xl border bg-[var(--muted)]/50 px-4 py-3 text-xs text-[var(--muted-foreground)] space-y-2">
    <div class="flex items-center justify-between gap-2">
      <span>${escapeHtml(waitingInfo[batch.status] || 'Status batch sedang diproses.')}</span>
      <span class="font-medium text-[var(--foreground)]">${escapeHtml(batch.status)}</span>
    </div>
    ${emergencyHtml}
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

const pendingRejectMode = {};

function toggleRejectBox(batchId, mode) {
  const box = document.getElementById(`rejectBox_${batchId}`);
  const label = document.getElementById(`rejectModeLabel_${batchId}`);
  if (!box) return;
  pendingRejectMode[batchId] = mode;
  box.classList.remove('hidden');
  if (label) {
    label.textContent = mode === 'Rejected'
      ? 'Konfirmasi Penolakan Batch (Rejected) — Dicatat Permanen ke Ledger'
      : 'Konfirmasi Penarikan Produk (Recalled) — Dicatat Permanen ke Ledger';
  }
  document.getElementById(`rejectReason_${batchId}`)?.focus();
}

function submitRejectOrRecall(batchId, btn) {
  const mode = pendingRejectMode[batchId] || 'Rejected';
  const reason = (document.getElementById(`rejectReason_${batchId}`)?.value || '').trim();
  if (reason.length < 5) {
    showToast('Mohon isi alasan penolakan/penarikan minimal 5 karakter.', true);
    return;
  }
  const location = user?.org_name || 'Inspeksi Mutu';
  const storage = mode === 'Rejected' ? 'Ditolak di Node Penerima' : 'Status Recall Aktif';
  return updateStatus(batchId, mode, location, reason, storage, null, btn);
}

function setBatchScope(scope) {
  currentBatchScope = scope === 'mine' ? 'mine' : 'all';
  const activeCls = ['bg-[var(--card)]', 'shadow-sm', 'text-[var(--foreground)]'];
  const inactiveCls = ['text-[var(--muted-foreground)]'];

  const allEl = document.getElementById('scopeAll');
  const mineEl = document.getElementById('scopeMine');
  [
    ['all', allEl],
    ['mine', mineEl]
  ].forEach(([key, el]) => {
    if (!el) return;
    if (key === currentBatchScope) {
      el.classList.add(...activeCls);
      el.classList.remove(...inactiveCls);
    } else {
      el.classList.remove(...activeCls);
      el.classList.add(...inactiveCls);
    }
  });

  loadBatches();
}

async function exportBatchesCsv() {
  try {
    const res = await fetch(`/api/batches/export/csv?scope=${encodeURIComponent(currentBatchScope)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401) { logout(); return; }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal mengekspor laporan CSV.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chaintrack-batches-${currentBatchScope}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Laporan CSV berhasil diunduh.');
  } catch (err) {
    showToast(err.message || 'Gagal mengunduh CSV.', true);
  }
}

async function loadNotifications() {
  const listEl = document.getElementById('notifList');
  const dotEl = document.getElementById('notifDot');
  if (!token) return;

  try {
    const res = await fetch('/api/notifications', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    const items = Array.isArray(data.notifications) ? data.notifications : [];
    const unreadCount = Number(data.unreadCount || 0);

    if (dotEl) {
      dotEl.classList.toggle('hidden', unreadCount <= 0);
    }

    if (listEl) {
      if (items.length === 0) {
        listEl.innerHTML = '<div class="px-4 py-6 text-center text-xs text-[var(--muted-foreground)]">Belum ada notifikasi aktivitas rantai pasok.</div>';
      } else {
        listEl.innerHTML = items.map((n) => {
          const isAlert = ['ALERT', 'RECALL', 'REJECT'].includes(String(n.type || '').toUpperCase());
          return `
            <div class="px-4 py-3 border-b last:border-b-0 ${n.is_read ? 'opacity-75' : 'bg-primary/5'} hover:bg-[var(--muted)]/60 transition-colors">
              <div class="flex items-start justify-between gap-2">
                <span class="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  isAlert ? 'bg-red-500/15 text-red-600 dark:text-red-400' : 'bg-primary/15 text-primary'
                }">${escapeHtml(n.type || 'INFO')}</span>
                <span class="text-[10px] text-[var(--muted-foreground)]">${formatTimestamp(n.created_at)}</span>
              </div>
              <p class="mt-1 text-xs font-semibold">${escapeHtml(n.title)}</p>
              <p class="mt-0.5 text-[11px] text-[var(--muted-foreground)]">${escapeHtml(n.message)}</p>
              ${n.tracking_number ? `<button type="button" onclick="document.getElementById('notifDropdown')?.classList.add('hidden'); setDashboardView('farmtofork', '${escapeHtml(n.tracking_number)}')" class="mt-1.5 text-[11px] font-semibold text-primary hover:underline">Lihat ${escapeHtml(n.tracking_number)} &rarr;</button>` : ''}
            </div>
          `;
        }).join('');
      }
    }
  } catch {
    // Non-fatal
  }
}

async function markNotificationsRead() {
  try {
    const res = await fetch('/api/notifications/read', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.ok) {
      await loadNotifications();
    }
  } catch {
    // Non-fatal
  }
}

function openProfileModal() {
  document.getElementById('userMenuDropdown')?.classList.add('hidden');
  if (document.getElementById('profOrgName')) document.getElementById('profOrgName').value = user?.org_name || '';
  if (document.getElementById('profLocation')) document.getElementById('profLocation').value = user?.location || '';
  if (document.getElementById('profLat')) document.getElementById('profLat').value = user?.latitude ?? '';
  if (document.getElementById('profLng')) document.getElementById('profLng').value = user?.longitude ?? '';

  const modal = document.getElementById('profileModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeProfileModal() {
  const modal = document.getElementById('profileModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

document.getElementById('profileForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('saveProfileBtn');
  const org_name = document.getElementById('profOrgName')?.value.trim() || '';
  const location = document.getElementById('profLocation')?.value.trim() || '';
  const latRaw = document.getElementById('profLat')?.value;
  const lngRaw = document.getElementById('profLng')?.value;
  const latitude = latRaw === '' ? null : Number(latRaw);
  const longitude = lngRaw === '' ? null : Number(lngRaw);

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
  }
  try {
    const res = await fetch('/api/me', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ org_name, location, latitude, longitude })
    });
    if (res.status === 401) { logout(); return; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui profil.');

    token = data.token;
    user = data.user;
    localStorage.setItem('ct_token', token);
    localStorage.setItem('ct_user', JSON.stringify(user));
    refreshAuthBadges();
    closeProfileModal();
    showToast(data.message || 'Profil organisasi berhasil diperbarui.');
    await loadNetworkInfoAndOrganizations();
    await loadBatches();
  } catch (err) {
    showToast(err.message || 'Gagal menyimpan profil.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan Profil & Koordinat';
    }
  }
});

document.getElementById('passwordForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('savePassBtn');
  const currentPassword = document.getElementById('profCurPass')?.value || '';
  const newPassword = document.getElementById('profNewPass')?.value || '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Mengubah...';
  }
  try {
    const res = await fetch('/api/me/password', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    if (res.status === 401) { logout(); return; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengganti password.');
    document.getElementById('passwordForm')?.reset();
    showToast(data.message || 'Password berhasil diubah.');
  } catch (err) {
    showToast(err.message || 'Gagal mengubah password.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Ubah Password';
    }
  }
});

async function loadAdminUsers() {
  const tbody = document.getElementById('adminUsersTableBody');
  if (!tbody || user?.role !== 'admin') return;

  try {
    const res = await fetch('/api/admin/users', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401) { logout(); return; }
    const users = await res.json();
    if (!res.ok) throw new Error(users.error || 'Gagal memuat daftar node.');

    if (!Array.isArray(users) || users.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-6 text-center text-xs text-[var(--muted-foreground)]">Tidak ada node terdaftar.</td></tr>';
      return;
    }

    tbody.innerHTML = users.map((u) => {
      const verified = Number(u.is_verified) === 1 || u.is_verified === true;
      const isSelf = Number(u.id) === Number(user.id);
      return `
        <tr class="border-b last:border-b-0 hover:bg-[var(--muted)]/30">
          <td class="px-4 py-3 text-xs font-semibold">
            ${escapeHtml(u.org_name)}
          </td>
          <td class="px-4 py-3 text-xs">
            <p class="font-medium">@${escapeHtml(u.username)}</p>
            <p class="text-[11px] text-[var(--muted-foreground)]">${escapeHtml(u.email)}</p>
          </td>
          <td class="px-4 py-3 text-xs">
            <span class="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold uppercase text-primary">${escapeHtml(u.role)}</span>
          </td>
          <td class="px-4 py-3 text-xs">
            <p>${escapeHtml(u.location || '-')}</p>
            <p class="font-mono text-[10px] text-[var(--muted-foreground)]">${escapeHtml((u.wallet_address || '').slice(0, 14))}...</p>
          </td>
          <td class="px-4 py-3 text-xs">
            <span class="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
              verified
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
            }">${verified ? 'Verified' : 'Suspended'}</span>
          </td>
          <td class="px-4 py-3 text-right">
            ${isSelf
              ? '<span class="text-[11px] text-[var(--muted-foreground)]">Akun Anda</span>'
              : `<button type="button" onclick="toggleUserVerify(${u.id}, ${verified ? 'false' : 'true'})"
                  class="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    verified
                      ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                  }">
                  ${verified ? 'Suspend Node' : 'Aktifkan Node'}
                </button>`}
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-6 text-center text-xs text-red-500">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function toggleUserVerify(userId, nextVerify) {
  try {
    const res = await fetch(`/api/admin/users/${userId}/verify`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ is_verified: nextVerify })
    });
    if (res.status === 401) { logout(); return; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui status node.');
    showToast(data.message || 'Status node diperbarui.');
    await loadAdminUsers();
  } catch (err) {
    showToast(err.message || 'Gagal memperbarui node.', true);
  }
}

function renderDashboardRouteMap(batches) {
  const container = document.getElementById('dashboardRouteMap');
  if (!container || typeof L === 'undefined') return;

  if (dashboardMapInstance) {
    dashboardMapInstance.remove();
    dashboardMapInstance = null;
  }

  const isMobileMap = L.Browser.mobile || window.innerWidth < 768;
  const map = L.map(container, {
    scrollWheelZoom: false,
    dragging: !isMobileMap,
    tap: false
  }).setView([-6.8, 107.6], 7);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  const bounds = [];
  const palette = ['#6366f1', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899'];

  (batches || []).slice(0, 10).forEach((batch, bIdx) => {
    const coords = (batch.routeCoordinates || []).filter(
      (c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))
    );
    if (coords.length === 0) return;

    const latlngs = coords.map((c) => [Number(c.lat), Number(c.lng)]);
    const color = batch.status === 'Rejected' || batch.status === 'Recalled'
      ? '#ef4444'
      : palette[bIdx % palette.length];

    if (latlngs.length > 1) {
      L.polyline(latlngs, { color, weight: 3, opacity: 0.8 }).addTo(map);
    }

    coords.forEach((c) => {
      const pt = [Number(c.lat), Number(c.lng)];
      bounds.push(pt);
      L.circleMarker(pt, {
        radius: 6,
        color,
        fillColor: color,
        fillOpacity: 0.85,
        weight: 2
      })
        .bindPopup(
          `<div style="font-size:12px;"><b>${escapeHtml(batch.tracking_number)}</b> (${escapeHtml(batch.status)})<br>` +
          `${escapeHtml(c.stage)}: ${escapeHtml(c.name)}<br><small>${escapeHtml(c.location || '')}</small></div>`
        )
        .addTo(map);
    });
  });

  if (bounds.length > 0) {
    map.fitBounds(bounds, { padding: [26, 26], maxZoom: 11 });
  }
  dashboardMapInstance = map;
  setTimeout(() => map.invalidateSize(), 200);
}

function renderFtfRouteMap(batch) {
  const container = document.getElementById('ftfRouteMap');
  if (!container || typeof L === 'undefined') return;

  if (ftfMapInstance) {
    ftfMapInstance.remove();
    ftfMapInstance = null;
  }

  const coords = (batch?.routeCoordinates || []).filter(
    (c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))
  );
  const center = coords.length > 0 ? [Number(coords[0].lat), Number(coords[0].lng)] : [-6.9, 107.6];
  const isMobileMap = L.Browser.mobile || window.innerWidth < 768;
  const map = L.map(container, {
    scrollWheelZoom: false,
    dragging: !isMobileMap,
    tap: false
  }).setView(center, 8);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  if (coords.length > 0) {
    const latlngs = coords.map((c) => [Number(c.lat), Number(c.lng)]);
    const lineColor = batch.status === 'Rejected' || batch.status === 'Recalled' ? '#ef4444' : '#6366f1';
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: lineColor, weight: 4, opacity: 0.85 }).addTo(map);
    }
    coords.forEach((c, idx) => {
      L.circleMarker([Number(c.lat), Number(c.lng)], {
        radius: 7,
        color: lineColor,
        fillColor: '#ffffff',
        fillOpacity: 1,
        weight: 3
      })
        .bindPopup(
          `<div style="font-size:12px;"><b>${idx + 1}. ${escapeHtml(c.stage)}</b><br>${escapeHtml(c.name)}<br><small>${escapeHtml(c.location || '')}</small></div>`
        )
        .addTo(map);
    });
    map.fitBounds(latlngs, { padding: [30, 30], maxZoom: 11 });
  }

  ftfMapInstance = map;
  setTimeout(() => map.invalidateSize(), 200);
}

let activeDocBlobUrl = null;

function docDataUrlToBlobUrl(dataUrl) {
  const [header, b64] = String(dataUrl).split(',');
  const mime = header?.match(/:(.*?);/)?.[1] || 'application/pdf';
  const bin = atob(b64 || '');
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function openDocPreviewModal(batchId, docId) {
  const batch = allBatches.find((b) => Number(b.id) === Number(batchId));
  const doc = (batch?.documents || []).find((d) => Number(d.id) === Number(docId));
  if (!doc || !doc.file_data) {
    showToast('Pratinjau file tidak tersedia untuk dokumen ini.', true);
    return;
  }
  if (activeDocBlobUrl) {
    URL.revokeObjectURL(activeDocBlobUrl);
    activeDocBlobUrl = null;
  }

  const modal = document.getElementById('docPreviewModal');
  const titleEl = document.getElementById('docPreviewTitle');
  const bodyEl = document.getElementById('docPreviewBody');
  if (!modal || !bodyEl) return;

  if (titleEl) titleEl.textContent = `${doc.doc_type} — ${doc.doc_name}`;
  bodyEl.innerHTML = '';

  const isImg = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(doc.file_data);
  const isPdf = /^data:application\/pdf;base64,/i.test(doc.file_data);

  if (isImg) {
    const img = document.createElement('img');
    img.src = doc.file_data;
    img.alt = doc.doc_name;
    img.className = 'max-h-[62dvh] mx-auto rounded-xl border object-contain';
    bodyEl.appendChild(img);
  } else if (isPdf) {
    activeDocBlobUrl = docDataUrlToBlobUrl(doc.file_data);
    const linkBar = document.createElement('div');
    linkBar.className = 'w-full flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-[var(--muted)]/50 p-3 text-xs';
    const hint = document.createElement('span');
    hint.className = 'text-[var(--muted-foreground)]';
    hint.textContent = 'Pratinjau PDF (jika layar kosong di browser HP, klik Buka PDF).';
    const dlBtn = document.createElement('a');
    dlBtn.href = activeDocBlobUrl;
    dlBtn.target = '_blank';
    dlBtn.rel = 'noopener';
    dlBtn.download = doc.doc_name || 'dokumen.pdf';
    dlBtn.className = 'rounded-lg bg-primary px-3 py-1.5 font-semibold text-white hover:bg-primary-600';
    dlBtn.textContent = 'Buka / Unduh PDF';
    linkBar.appendChild(hint);
    linkBar.appendChild(dlBtn);
    bodyEl.appendChild(linkBar);

    const frame = document.createElement('iframe');
    frame.src = activeDocBlobUrl;
    frame.className = 'w-full h-[54dvh] sm:h-[60vh] rounded-xl border bg-white';
    bodyEl.appendChild(frame);
  } else {
    const p = document.createElement('p');
    p.className = 'text-xs text-[var(--muted-foreground)]';
    p.textContent = 'Format pratinjau tidak didukung.';
    bodyEl.appendChild(p);
  }

  const meta = document.createElement('div');
  meta.className = 'w-full text-xs text-[var(--muted-foreground)] font-mono break-all text-center';
  meta.textContent = `SHA-256: ${doc.file_hash} | Diunggah oleh ${doc.uploaded_by}`;
  bodyEl.appendChild(meta);

  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeDocPreviewModal() {
  const modal = document.getElementById('docPreviewModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
  if (activeDocBlobUrl) {
    URL.revokeObjectURL(activeDocBlobUrl);
    activeDocBlobUrl = null;
  }
}

function printBatchReport(trackingNumber) {
  const batch = allBatches.find((b) => b.tracking_number === trackingNumber);
  if (!batch) return;

  const win = window.open('', '_blank', 'width=960,height=740');
  if (!win) {
    showToast('Popup diblokir browser. Mengalihkan ke halaman sertifikat publik...', true);
    window.open(`/track.html?batch=${encodeURIComponent(trackingNumber)}`, '_blank', 'noopener');
    return;
  }

  const qrUrl = `${window.location.origin}/api/public/batch/${encodeURIComponent(batch.tracking_number)}/qr`;
  const itemsRows = (batch.items || []).map((i) => `
    <tr>
      <td>${escapeHtml(i.fruit_name)}</td>
      <td>${escapeHtml(i.quantity_kg)} kg</td>
      <td>${escapeHtml(i.verified_kg)} kg</td>
    </tr>
  `).join('');

  const histRows = (batch.histories || []).map((h) => `
    <tr>
      <td>${escapeHtml(h.status)}</td>
      <td>${escapeHtml(h.location)}</td>
      <td>${escapeHtml(h.notes)}</td>
      <td>${escapeHtml(formatTimestamp(h.timestamp))}</td>
    </tr>
  `).join('');

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Waybill & Sertifikat ${escapeHtml(batch.tracking_number)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 28px; line-height: 1.5; }
    .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #4f46e5; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 20px; }
    .sub { font-size: 12px; color: #475569; margin-top: 4px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 18px; font-size: 13px; }
    .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
    th { background: #f1f5f9; }
    .mono { font-family: monospace; font-size: 11px; word-break: break-all; }
    @media print { .noprint { display: none; } }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>CHAINTRACK AGRO — SERTIFIKAT &amp; WAYBILL BATCH</h1>
      <div class="sub">Dokumen Audit Rantai Pasok Terverifikasi SHA-256</div>
      <div class="sub">No. Batch: <b>${escapeHtml(batch.tracking_number)}</b> &bull; Status: <b>${escapeHtml(batch.status)}</b></div>
    </div>
    <img src="${qrUrl}" alt="QR" width="96" height="96" onload="setTimeout(() => window.print(), 250)">
  </div>
  <div class="grid">
    <div class="box"><b>Perkebunan Asal:</b> ${escapeHtml(batch.plantation_name)}<br><b>Tanggal Panen:</b> ${escapeHtml(batch.harvest_date)}</div>
    <div class="box"><b>Gudang Tujuan:</b> ${escapeHtml(batch.warehouse_name)}<br><b>Supermarket Tujuan:</b> ${escapeHtml(batch.supermarket_name)}</div>
    <div class="box"><b>Berat Awal / Verifikasi:</b> ${escapeHtml(batch.total_weight_kg)} kg / ${escapeHtml(batch.total_verified_kg)} kg<br><b>Susut:</b> ${escapeHtml(batch.shrinkage_kg)} kg</div>
    <div class="box"><b>Segel SHA-256:</b><div class="mono">${escapeHtml(batch.integrity?.computedSeal || batch.sealed_hash || '-')}</div></div>
  </div>
  <h3>Komposisi Komoditas</h3>
  <table><thead><tr><th>Nama Buah</th><th>Berat Awal</th><th>Terverifikasi</th></tr></thead><tbody>${itemsRows}</tbody></table>
  <h3>Riwayat Perjalanan &amp; Audit</h3>
  <table><thead><tr><th>Tahap</th><th>Lokasi</th><th>Catatan</th><th>Waktu</th></tr></thead><tbody>${histRows}</tbody></table>
  <button class="noprint" onclick="window.print()">Cetak Dokumen</button>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

let lastWindowIsNarrow = window.innerWidth < 640;
let uiResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(uiResizeTimer);
  uiResizeTimer = setTimeout(() => {
    dashboardMapInstance?.invalidateSize?.();
    ftfMapInstance?.invalidateSize?.();
    const nowNarrow = window.innerWidth < 640;
    if (nowNarrow !== lastWindowIsNarrow) {
      lastWindowIsNarrow = nowNarrow;
      renderAnalyticsCharts(allBatches);
    }
  }, 180);
});

if (token && user) {
  loadNetworkInfoAndOrganizations();
  loadBatches();
  loadNotifications();
}
