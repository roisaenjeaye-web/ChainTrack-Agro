require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { ethers } = require('ethers');
const { pool, initDatabase, computeBatchSealHash } = require('./database/db');
const { recordOnBlockchain, getBlockchainInfo } = require('./services/blockchainService');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'chaintrack_agro_secret_2026';
const ALLOWED_ROLES = new Set(['plantation', 'warehouse', 'supermarket']);
const COLD_CHAIN_MIN_C = 0;
const COLD_CHAIN_MAX_C = 8;

const DEFAULT_ROLE_COORDS = {
  plantation: { location: 'Malang, Jawa Timur', latitude: -7.9666, longitude: 112.6326 },
  warehouse: { location: 'Surabaya, Jawa Timur', latitude: -7.2575, longitude: 112.7521 },
  supermarket: { location: 'Jakarta Selatan', latitude: -6.2088, longitude: 106.8456 },
  admin: { location: 'Jakarta Pusat', latitude: -6.1754, longitude: 106.8272 }
};

app.disable('x-powered-by');
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Inisialisasi DB otomatis sebelum API request dijalankan
app.use(async (req, res, next) => {
  if (req.path.startsWith('/api') && req.path !== '/api/health') {
    try {
      await initDatabase();
    } catch (err) {
      console.error('Koneksi database gagal:', err.message);
      return res.status(500).json({ error: 'Koneksi database gagal: ' + err.message });
    }
  }
  next();
});

// Static frontend
app.use(express.static(path.join(__dirname, '../frontend')));

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token tidak ditemukan' });
  }
  try {
    req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token tidak valid atau kedaluwarsa' });
  }
}

function buildAuthPayload(user) {
  const payload = {
    id: user.id,
    username: user.username,
    email: user.email || null,
    role: user.role,
    org_name: user.org_name,
    wallet: user.wallet_address,
    location: user.location || null,
    latitude: user.latitude != null ? Number(user.latitude) : null,
    longitude: user.longitude != null ? Number(user.longitude) : null
  };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '12h' });
  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      email: user.email || null,
      role: user.role,
      org_name: user.org_name,
      wallet: user.wallet_address,
      location: user.location || null,
      latitude: user.latitude != null ? Number(user.latitude) : null,
      longitude: user.longitude != null ? Number(user.longitude) : null
    }
  };
}

function groupByBatchId(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.batch_id)) map.set(row.batch_id, []);
    map.get(row.batch_id).push(row);
  }
  return map;
}

function csvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

async function createNotification({ user_role = 'all', org_name = null, batch_id = null, tracking_number = null, type = 'INFO', title, message }) {
  try {
    await pool.query(
      `INSERT INTO notifications (user_role, org_name, batch_id, tracking_number, type, title, message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user_role, org_name, batch_id, tracking_number, type, title, message]
    );
    if (process.env.ALERT_WEBHOOK_URL) {
      fetch(process.env.ALERT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracking_number, type, title, message, timestamp: new Date().toISOString() }),
        signal: AbortSignal.timeout(2000)
      }).catch(() => {});
    }
  } catch (err) {
    console.error('Notification insert error:', err.message);
  }
}

/**
 * Melengkapi array batch dengan items, histories, transactions, telemetry, documents,
 * koordinat rute organisasi, kalkulasi susut, dan audit integritas tamper detection.
 */
async function enrichBatches(batches) {
  if (!batches || batches.length === 0) return [];

  const batchIds = batches.map((b) => b.id);
  const [[items], [histories], [txs], [telemetry], [documents], [orgUsers]] = await Promise.all([
    pool.query("SELECT * FROM batch_items WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM tracking_histories WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM blockchain_transactions WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM cold_chain_logs WHERE batch_id IN (?) ORDER BY id DESC", [batchIds]),
    pool.query("SELECT * FROM batch_documents WHERE batch_id IN (?) ORDER BY id DESC", [batchIds]),
    pool.query("SELECT org_name, role, location, latitude, longitude FROM users WHERE role IN ('plantation','warehouse','supermarket')")
  ]);

  const orgGeoMap = new Map();
  for (const u of orgUsers) {
    if (u.org_name && u.latitude != null && u.longitude != null) {
      orgGeoMap.set(u.org_name, {
        name: u.org_name,
        location: u.location || u.org_name,
        lat: Number(u.latitude),
        lng: Number(u.longitude)
      });
    }
  }

  const resolvePoint = (orgName, role) => {
    const found = orgGeoMap.get(orgName);
    if (found) return found;
    const def = DEFAULT_ROLE_COORDS[role] || DEFAULT_ROLE_COORDS.plantation;
    return { name: orgName, location: def.location, lat: def.latitude, lng: def.longitude };
  };

  const itemsMap = groupByBatchId(items);
  const historiesMap = groupByBatchId(histories);
  const txsMap = groupByBatchId(txs);
  const telemetryMap = groupByBatchId(telemetry);
  const docsMap = groupByBatchId(documents);

  for (const batch of batches) {
    batch.items = itemsMap.get(batch.id) || [];
    batch.histories = historiesMap.get(batch.id) || [];
    batch.transactions = txsMap.get(batch.id) || [];
    batch.telemetry = telemetryMap.get(batch.id) || [];
    batch.documents = docsMap.get(batch.id) || [];

    const totalInitial = Number(batch.total_weight_kg || 0);
    const totalVerified = batch.items.reduce((sum, item) => sum + Number(item.verified_kg || 0), 0);
    batch.total_verified_kg = Number(totalVerified.toFixed(2));
    batch.shrinkage_kg = Number((totalInitial - totalVerified).toFixed(2));

    const computedSeal = computeBatchSealHash(batch);
    const tampered = Boolean(batch.sealed_hash && computedSeal !== batch.sealed_hash);
    batch.integrity = {
      verified: !tampered,
      tampered,
      expectedSeal: batch.sealed_hash || null,
      computedSeal
    };

    batch.routeCoordinates = [
      { stage: 'Perkebunan', ...resolvePoint(batch.plantation_name, 'plantation') },
      { stage: 'Gudang', ...resolvePoint(batch.warehouse_name, 'warehouse') },
      { stage: 'Supermarket', ...resolvePoint(batch.supermarket_name, 'supermarket') }
    ];
  }

  return batches;
}

async function queryBatchesForUser(user, scope = 'all') {
  const [batches] = await pool.query(`
    SELECT b.*,
      COALESCE(b.origin_org_name, p.name) AS plantation_name,
      COALESCE(b.target_warehouse_name, w.name) AS warehouse_name,
      COALESCE(b.target_supermarket_name, s.name) AS supermarket_name
    FROM product_batches b
    LEFT JOIN plantations p ON b.plantation_id = p.id
    LEFT JOIN warehouses w ON b.warehouse_id = w.id
    LEFT JOIN supermarkets s ON b.supermarket_id = s.id
    ORDER BY b.id DESC
  `);

  const filtered = scope === 'mine' && user && user.role !== 'admin'
    ? batches.filter((b) =>
        b.plantation_name === user.org_name ||
        b.warehouse_name === user.org_name ||
        b.supermarket_name === user.org_name
      )
    : batches;

  return enrichBatches(filtered);
}

app.get('/api/health', asyncHandler(async (req, res) => {
  await initDatabase();
  await pool.query('SELECT 1');
  res.json({
    status: 'ok',
    database: 'connected',
    environment: process.env.VERCEL ? 'vercel' : (process.env.NODE_ENV || 'development'),
    blockchain: getBlockchainInfo(),
    timestamp: new Date().toISOString()
  });
}));

app.post('/api/login', asyncHandler(async (req, res) => {
  const rawIdentifier = typeof req.body?.identifier === 'string'
    ? req.body.identifier
    : (typeof req.body?.username === 'string' ? req.body.username : (typeof req.body?.email === 'string' ? req.body.email : ''));
  const identifier = rawIdentifier.trim();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!identifier || !password) {
    return res.status(400).json({ error: 'Email/Username dan password wajib diisi' });
  }

  const normalizedEmail = identifier.toLowerCase();
  const [users] = await pool.query(
    "SELECT * FROM users WHERE username = ? OR email = ? LIMIT 1",
    [identifier, normalizedEmail]
  );
  const user = users[0];
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: 'Email/Username atau password salah' });
  }

  if (user.is_verified === 0) {
    return res.status(403).json({ error: 'Akun organisasi belum disetujui atau sedang dinonaktifkan oleh Admin' });
  }

  res.json(buildAuthPayload(user));
}));

app.post('/api/register', asyncHandler(async (req, res) => {
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const usernameInput = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : null;
  const org_name = typeof req.body?.org_name === 'string' ? req.body.org_name.trim() : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
  const rawWallet = typeof req.body?.wallet_address === 'string' ? req.body.wallet_address.trim() : '';
  const customLocation = typeof req.body?.location === 'string' && req.body.location.trim()
    ? req.body.location.trim().slice(0, 150)
    : null;

  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    return res.status(400).json({ error: 'Format email tidak valid (contoh: nama@gmail.com)' });
  }

  const username = usernameInput || (rawEmail ? rawEmail.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40) : '');

  if ((!rawEmail && !username) || !password || !org_name || !role) {
    return res.status(400).json({ error: 'Email/Username, password, nama organisasi, dan peran wajib diisi' });
  }

  if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username)) {
    return res.status(400).json({ error: 'Username harus 3–50 karakter (huruf, angka, _, ., -)' });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password minimal 6 karakter' });
  }

  if (confirmPassword !== null && password !== confirmPassword) {
    return res.status(400).json({ error: 'Konfirmasi password tidak cocok' });
  }

  if (org_name.length < 2 || org_name.length > 100) {
    return res.status(400).json({ error: 'Nama organisasi harus 2–100 karakter' });
  }

  if (!ALLOWED_ROLES.has(role)) {
    return res.status(400).json({ error: 'Peran harus plantation, warehouse, atau supermarket' });
  }

  let walletAddress = rawWallet;
  if (walletAddress) {
    if (!ethers.isAddress(walletAddress)) {
      return res.status(400).json({ error: 'Format alamat wallet Ethereum/Besu tidak valid (harus 0x... 42 karakter)' });
    }
    walletAddress = ethers.getAddress(walletAddress);
  } else {
    walletAddress = ethers.Wallet.createRandom().address;
  }

  if (rawEmail) {
    const [existingEmail] = await pool.query("SELECT id FROM users WHERE email = ?", [rawEmail]);
    if (existingEmail.length > 0) {
      return res.status(409).json({ error: 'Email sudah terdaftar, silakan gunakan email lain atau langsung login' });
    }
  }

  const [existing] = await pool.query("SELECT id FROM users WHERE username = ?", [username]);
  if (existing.length > 0) {
    return res.status(409).json({ error: 'Username sudah terdaftar, silakan gunakan username lain' });
  }

  const defGeo = DEFAULT_ROLE_COORDS[role] || DEFAULT_ROLE_COORDS.plantation;
  const location = customLocation || defGeo.location;
  const latitude = Number.isFinite(Number(req.body?.latitude)) ? Number(req.body.latitude) : defGeo.latitude;
  const longitude = Number.isFinite(Number(req.body?.longitude)) ? Number(req.body.longitude) : defGeo.longitude;

  const passwordHash = bcrypt.hashSync(password, 10);
  try {
    const [result] = await pool.query(
      "INSERT INTO users (username, email, password, role, org_name, wallet_address, location, latitude, longitude, is_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [username, rawEmail || null, passwordHash, role, org_name, walletAddress, location, latitude, longitude]
    );

    const createdUser = {
      id: result.insertId,
      username,
      email: rawEmail || null,
      role,
      org_name,
      wallet_address: walletAddress,
      location,
      latitude,
      longitude
    };

    res.status(201).json({
      message: 'Registrasi berhasil',
      ...buildAuthPayload(createdUser)
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Email atau username sudah terdaftar' });
    }
    throw err;
  }
}));

app.get('/api/me', authMiddleware, asyncHandler(async (req, res) => {
  const [users] = await pool.query(
    "SELECT id, username, email, role, org_name, wallet_address, location, latitude, longitude, is_verified FROM users WHERE id = ?",
    [req.user.id]
  );
  if (users.length === 0) {
    return res.status(404).json({ error: 'Akun tidak ditemukan' });
  }
  const u = users[0];
  res.json({
    user: {
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      org_name: u.org_name,
      wallet: u.wallet_address,
      location: u.location,
      latitude: u.latitude != null ? Number(u.latitude) : null,
      longitude: u.longitude != null ? Number(u.longitude) : null,
      is_verified: Boolean(u.is_verified)
    }
  });
}));

app.put('/api/me', authMiddleware, asyncHandler(async (req, res) => {
  const org_name = typeof req.body?.org_name === 'string' ? req.body.org_name.trim() : '';
  const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 150) : null;
  const latRaw = req.body?.latitude;
  const lngRaw = req.body?.longitude;
  const latitude = latRaw !== '' && latRaw != null && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null;
  const longitude = lngRaw !== '' && lngRaw != null && Number.isFinite(Number(lngRaw)) ? Number(lngRaw) : null;

  if (!org_name || org_name.length < 2 || org_name.length > 100) {
    return res.status(400).json({ error: 'Nama organisasi harus 2–100 karakter' });
  }

  await pool.query(
    "UPDATE users SET org_name = ?, location = COALESCE(?, location), latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude) WHERE id = ?",
    [org_name, location, latitude, longitude, req.user.id]
  );

  const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [req.user.id]);
  res.json({
    message: 'Profil organisasi berhasil diperbarui',
    ...buildAuthPayload(rows[0])
  });
}));

app.put('/api/me/password', authMiddleware, asyncHandler(async (req, res) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Password lama dan password baru wajib diisi' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Password baru minimal 6 karakter' });
  }

  const [rows] = await pool.query("SELECT id, password FROM users WHERE id = ?", [req.user.id]);
  if (rows.length === 0 || !bcrypt.compareSync(currentPassword, rows[0].password)) {
    return res.status(401).json({ error: 'Password saat ini salah' });
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  await pool.query("UPDATE users SET password = ? WHERE id = ?", [hash, req.user.id]);
  res.json({ message: 'Password berhasil diperbarui' });
}));

// Admin Node Governance
app.get('/api/admin/users', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Akses khusus Admin' });
  }
  const [users] = await pool.query(
    "SELECT id, username, email, role, org_name, wallet_address, location, is_verified FROM users ORDER BY id DESC"
  );
  res.json(users);
}));

app.patch('/api/admin/users/:id/verify', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Akses khusus Admin' });
  }
  const targetId = Number(req.params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ error: 'ID pengguna tidak valid' });
  }
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Tidak dapat menonaktifkan akun sendiri' });
  }

  const verified = req.body?.is_verified ? 1 : 0;
  const [result] = await pool.query("UPDATE users SET is_verified = ? WHERE id = ?", [verified, targetId]);
  if (result.affectedRows === 0) {
    return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  }
  res.json({ message: verified ? 'Organisasi disetujui / diaktifkan' : 'Organisasi dinonaktifkan' });
}));

app.get('/api/organizations', authMiddleware, asyncHandler(async (req, res) => {
  const [users] = await pool.query(
    "SELECT id, username, org_name, role, wallet_address, location, latitude, longitude FROM users WHERE is_verified = 1 ORDER BY id ASC"
  );
  res.json({
    plantations: users.filter((u) => u.role === 'plantation'),
    warehouses: users.filter((u) => u.role === 'warehouse'),
    supermarkets: users.filter((u) => u.role === 'supermarket')
  });
}));

// Notifications Bell API
app.get('/api/notifications', authMiddleware, asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT * FROM notifications
     WHERE user_role = 'all' OR user_role = ? OR org_name = ?
     ORDER BY id DESC LIMIT 25`,
    [req.user.role, req.user.org_name]
  );
  const unreadCount = rows.filter((n) => !n.is_read).length;
  res.json({ notifications: rows, unreadCount });
}));

app.post('/api/notifications/read', authMiddleware, asyncHandler(async (req, res) => {
  await pool.query(
    "UPDATE notifications SET is_read = 1 WHERE user_role = 'all' OR user_role = ? OR org_name = ?",
    [req.user.role, req.user.org_name]
  );
  res.json({ message: 'Notifikasi ditandai sudah dibaca' });
}));

app.get('/api/batches', authMiddleware, asyncHandler(async (req, res) => {
  const scope = req.query.scope === 'mine' ? 'mine' : 'all';
  res.json(await queryBatchesForUser(req.user, scope));
}));

app.get('/api/batches/export/csv', authMiddleware, asyncHandler(async (req, res) => {
  const scope = req.query.scope === 'mine' ? 'mine' : 'all';
  const batches = await queryBatchesForUser(req.user, scope);

  const headers = [
    'Nomor Batch',
    'Asal Perkebunan',
    'Gudang Tujuan',
    'Supermarket Tujuan',
    'Tanggal Panen',
    'Status',
    'Berat Awal (kg)',
    'Berat Terverifikasi (kg)',
    'Susut (kg)',
    'Integritas',
    'Suhu Terakhir (C)',
    'Jumlah TX Blockchain'
  ];

  const lines = [headers.map(csvCell).join(',')];
  for (const b of batches) {
    const latestTemp = b.telemetry?.[0]?.temperature_c ?? '-';
    lines.push(
      [
        b.tracking_number,
        b.plantation_name,
        b.warehouse_name,
        b.supermarket_name,
        b.harvest_date,
        b.status,
        b.total_weight_kg,
        b.total_verified_kg,
        b.shrinkage_kg,
        b.integrity?.tampered ? 'TAMPERED' : 'INTACT',
        latestTemp,
        (b.transactions || []).length
      ]
        .map(csvCell)
        .join(',')
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="chaintrack-agro-batches.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
}));

app.post('/api/batches', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'plantation') {
    return res.status(403).json({ error: 'Akses khusus Perkebunan' });
  }

  const tracking_number = typeof req.body?.tracking_number === 'string' ? req.body.tracking_number.trim() : '';
  const harvest_date = typeof req.body?.harvest_date === 'string' ? req.body.harvest_date.trim() : '';
  const condition_note = typeof req.body?.condition_note === 'string' ? req.body.condition_note.trim() : '';
  const target_warehouse_name = typeof req.body?.target_warehouse_name === 'string' && req.body.target_warehouse_name.trim()
    ? req.body.target_warehouse_name.trim()
    : 'Gudang Distribusi B';
  const target_supermarket_name = typeof req.body?.target_supermarket_name === 'string' && req.body.target_supermarket_name.trim()
    ? req.body.target_supermarket_name.trim()
    : 'Supermarket C';
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

  const validItems = rawItems
    .map((item) => ({
      fruit_name: typeof item?.fruit_name === 'string' ? item.fruit_name.trim().slice(0, 50) : '',
      quantity_kg: Number(item?.quantity_kg)
    }))
    .filter((item) => item.fruit_name && Number.isFinite(item.quantity_kg) && item.quantity_kg > 0);

  if (!tracking_number || !harvest_date || !condition_note || validItems.length === 0) {
    return res.status(400).json({ error: 'Nomor batch, tanggal panen, kondisi, dan minimal 1 barang (> 0 kg) wajib diisi' });
  }

  const [existing] = await pool.query("SELECT id FROM product_batches WHERE tracking_number = ?", [tracking_number]);
  if (existing.length > 0) {
    return res.status(400).json({ error: 'Nomor batch sudah terdaftar' });
  }

  const totalWeight = validItems.reduce((sum, item) => sum + item.quantity_kg, 0);
  const offchainHash = 'sha256:' + crypto.createHash('sha256').update(`${tracking_number}-${harvest_date}-${condition_note}`).digest('hex');
  const sealedHash = computeBatchSealHash({
    tracking_number,
    harvest_date,
    condition_note,
    total_weight_kg: totalWeight
  });

  const bcResult = await recordOnBlockchain('plantation', 'CREATE_BATCH', {
    tracking_number,
    totalWeight,
    items: validItems,
    offchainHash,
    sealedHash
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const orgLocation = req.user.org_name || 'Perkebunan A';
    const [result] = await conn.query(
      `INSERT INTO product_batches (
        tracking_number, plantation_id, warehouse_id, supermarket_id,
        total_weight_kg, harvest_date, condition_note, storage_location,
        status, offchain_hash, sealed_hash,
        origin_org_name, target_warehouse_name, target_supermarket_name
      ) VALUES (?, 1, 1, 1, ?, ?, ?, ?, 'Created', ?, ?, ?, ?, ?)`,
      [
        tracking_number,
        totalWeight,
        harvest_date,
        condition_note,
        `Area Panen ${orgLocation}`,
        offchainHash,
        sealedHash,
        orgLocation,
        target_warehouse_name,
        target_supermarket_name
      ]
    );
    const batchId = result.insertId;

    const itemValues = validItems.map((i) => [batchId, i.fruit_name, i.quantity_kg, i.quantity_kg]);
    await conn.query("INSERT INTO batch_items (batch_id, fruit_name, quantity_kg, verified_kg) VALUES ?", [itemValues]);

    await conn.query(
      "INSERT INTO tracking_histories (batch_id, status, location, notes, actor_role) VALUES (?, 'Created', ?, ?, 'plantation')",
      [batchId, orgLocation, `Batch dibuat (${validItems.length} komoditas, total ${totalWeight} kg)`]
    );

    await conn.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, explorer_url, mode) VALUES (?, 'CREATE_BATCH', ?, ?, ?, ?, ?)",
      [batchId, bcResult.txHash, bcResult.blockNumber, bcResult.status, bcResult.explorerUrl, bcResult.mode]
    );

    await conn.commit();

    await createNotification({
      user_role: 'warehouse',
      org_name: target_warehouse_name,
      batch_id: batchId,
      tracking_number,
      type: 'INFO',
      title: `Batch Baru ${tracking_number}`,
      message: `${orgLocation} membuat batch baru (${totalWeight} kg) menuju ${target_warehouse_name}.`
    });

    res.json({
      message: 'Batch berhasil dibuat dan dicatat di blockchain',
      txHash: bcResult.txHash,
      explorerUrl: bcResult.explorerUrl
    });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Nomor batch sudah terdaftar' });
    }
    throw err;
  } finally {
    conn.release();
  }
}));

app.post('/api/batches/:id/status', authMiddleware, asyncHandler(async (req, res) => {
  const batchId = Number(req.params.id);
  const status = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
  const location = typeof req.body?.location === 'string' ? req.body.location.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
  const storage_location = typeof req.body?.storage_location === 'string' && req.body.storage_location.trim()
    ? req.body.storage_location.trim()
    : null;
  const verified_items = req.body?.verified_items;

  if (!Number.isInteger(batchId) || batchId <= 0 || !status || !location) {
    return res.status(400).json({ error: 'ID batch, status, dan lokasi wajib diisi' });
  }

  const [existing] = await pool.query(
    `SELECT id, tracking_number, offchain_hash,
            COALESCE(target_warehouse_name, 'Gudang Distribusi B') AS warehouse_name,
            COALESCE(target_supermarket_name, 'Supermarket C') AS supermarket_name
     FROM product_batches WHERE id = ?`,
    [batchId]
  );
  if (existing.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }
  const batch = existing[0];

  const bcResult = await recordOnBlockchain(req.user.role, `STATUS_${status.toUpperCase()}`, {
    batchId,
    trackingNumber: batch.tracking_number,
    status,
    location,
    notes,
    docHash: batch.offchain_hash,
    verified_items: Array.isArray(verified_items) ? verified_items : undefined
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query(
      `UPDATE product_batches SET status = ?, storage_location = COALESCE(?, storage_location) WHERE id = ?`,
      [status, storage_location, batchId]
    );

    if (Array.isArray(verified_items)) {
      for (const vi of verified_items) {
        const qty = Number(vi?.verified_kg);
        if (vi && vi.id != null && Number.isFinite(qty) && qty >= 0) {
          await conn.query("UPDATE batch_items SET verified_kg = ? WHERE id = ? AND batch_id = ?", [
            qty,
            vi.id,
            batchId
          ]);
        }
      }
    }

    await conn.query(
      "INSERT INTO tracking_histories (batch_id, status, location, notes, actor_role) VALUES (?, ?, ?, ?, ?)",
      [batchId, status, location, notes, req.user.role]
    );

    await conn.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, explorer_url, mode) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [batchId, `UPDATE_${status.toUpperCase()}`, bcResult.txHash, bcResult.blockNumber, bcResult.status, bcResult.explorerUrl, bcResult.mode]
    );

    await conn.commit();

    const isAlertStatus = status === 'Rejected' || status === 'Recalled';
    await createNotification({
      user_role: isAlertStatus ? 'all' : (status === 'ShippedToSupermarket' ? 'supermarket' : status === 'ShippedToWarehouse' ? 'warehouse' : 'all'),
      org_name: status === 'ShippedToWarehouse' ? batch.warehouse_name : status === 'ShippedToSupermarket' ? batch.supermarket_name : null,
      batch_id: batchId,
      tracking_number: batch.tracking_number,
      type: isAlertStatus ? 'ALERT' : 'INFO',
      title: isAlertStatus ? `PERINGATAN ${status.toUpperCase()}: ${batch.tracking_number}` : `Update Status ${batch.tracking_number}: ${status}`,
      message: notes || `Status diperbarui oleh ${req.user.org_name} di ${location}.`
    });

    res.json({
      message: `Status berhasil diperbarui ke ${status}`,
      txHash: bcResult.txHash,
      explorerUrl: bcResult.explorerUrl
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// Cold-Chain IoT Telemetry (Suhu & Kelembapan)
app.post('/api/batches/:id/telemetry', authMiddleware, asyncHandler(async (req, res) => {
  const batchId = Number(req.params.id);
  const temperature = Number(req.body?.temperature_c);
  const humidity = Number(req.body?.humidity_pct);
  const location = typeof req.body?.location === 'string' && req.body.location.trim()
    ? req.body.location.trim()
    : (req.user.org_name || 'Cold Storage');
  const sensorId = typeof req.body?.sensor_id === 'string' && req.body.sensor_id.trim()
    ? req.body.sensor_id.trim().slice(0, 50)
    : 'IOT-TH-01';

  if (!Number.isInteger(batchId) || batchId <= 0) {
    return res.status(400).json({ error: 'ID batch tidak valid' });
  }
  if (!Number.isFinite(temperature) || temperature < -50 || temperature > 80) {
    return res.status(400).json({ error: 'Suhu (°C) harus antara -50 dan 80' });
  }
  if (!Number.isFinite(humidity) || humidity < 0 || humidity > 100) {
    return res.status(400).json({ error: 'Kelembapan (%) harus antara 0 dan 100' });
  }

  const [existing] = await pool.query("SELECT id, tracking_number FROM product_batches WHERE id = ?", [batchId]);
  if (existing.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }

  const isNormal = temperature >= COLD_CHAIN_MIN_C && temperature <= COLD_CHAIN_MAX_C;
  const telemetryStatus = isNormal ? 'NORMAL' : 'ALERT';

  await pool.query(
    `INSERT INTO cold_chain_logs (batch_id, temperature_c, humidity_pct, location, sensor_id, status, recorded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [batchId, temperature, humidity, location, sensorId, telemetryStatus, req.user.username]
  );

  let txHash = null;
  if (!isNormal) {
    const bcResult = await recordOnBlockchain(req.user.role, 'COLD_CHAIN_ALERT', {
      batchId,
      trackingNumber: existing[0].tracking_number,
      temperature,
      humidity,
      sensorId,
      location
    });
    txHash = bcResult.txHash;

    await pool.query(
      "INSERT INTO tracking_histories (batch_id, status, location, notes, actor_role) VALUES (?, 'ColdChainAlert', ?, ?, ?)",
      [batchId, location, `PERINGATAN SUHU: ${temperature}°C (batas aman ${COLD_CHAIN_MIN_C}–${COLD_CHAIN_MAX_C}°C), RH ${humidity}% [${sensorId}]`, req.user.role]
    );

    await pool.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, explorer_url, mode) VALUES (?, 'COLD_CHAIN_ALERT', ?, ?, ?, ?, ?)",
      [batchId, bcResult.txHash, bcResult.blockNumber, bcResult.status, bcResult.explorerUrl, bcResult.mode]
    );

    await createNotification({
      user_role: 'all',
      batch_id: batchId,
      tracking_number: existing[0].tracking_number,
      type: 'ALERT',
      title: `ALERT Suhu Cold Chain (${existing[0].tracking_number})`,
      message: `Sensor ${sensorId} di ${location} mendeteksi suhu ${temperature}°C / RH ${humidity}% (di luar batas ${COLD_CHAIN_MIN_C}–${COLD_CHAIN_MAX_C}°C).`
    });
  }

  res.status(201).json({
    message: isNormal
      ? `Log sensor tercatat: ${temperature}°C / ${humidity}% (Aman)`
      : `PERINGATAN: Suhu ${temperature}°C melewati batas aman & dicatat ke ledger!`,
    status: telemetryStatus,
    txHash
  });
}));

// Lampiran Bukti Dokumen & Foto (SHA-256 Proof + Opsional File Preview)
app.post('/api/batches/:id/documents', authMiddleware, asyncHandler(async (req, res) => {
  const batchId = Number(req.params.id);
  const docType = typeof req.body?.doc_type === 'string' && req.body.doc_type.trim()
    ? req.body.doc_type.trim().slice(0, 50)
    : 'Surat Jalan';
  const docName = typeof req.body?.doc_name === 'string' ? req.body.doc_name.trim().slice(0, 150) : '';
  const rawHash = typeof req.body?.file_hash === 'string' ? req.body.file_hash.trim() : '';
  const rawFileData = typeof req.body?.file_data === 'string' ? req.body.file_data.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

  if (!Number.isInteger(batchId) || batchId <= 0 || !docName) {
    return res.status(400).json({ error: 'Nama dokumen wajib diisi' });
  }

  if (rawFileData && rawFileData.length > 750000) {
    return res.status(400).json({ error: 'Ukuran lampiran file terlalu besar (maksimal ~500 KB)' });
  }

  const safeFileData = rawFileData && /^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,/i.test(rawFileData)
    ? rawFileData
    : null;

  const [existing] = await pool.query("SELECT id, tracking_number FROM product_batches WHERE id = ?", [batchId]);
  if (existing.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }

  const fileHash = rawHash && /^sha256:[a-fA-F0-9]{64}$/.test(rawHash)
    ? rawHash
    : 'sha256:' + crypto.createHash('sha256').update(safeFileData || `${batchId}-${docType}-${docName}-${notes}-${Date.now()}`).digest('hex');

  const bcResult = await recordOnBlockchain(req.user.role, 'ADD_DOCUMENT', {
    batchId,
    trackingNumber: existing[0].tracking_number,
    docType,
    docName,
    fileHash
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query(
      "INSERT INTO batch_documents (batch_id, doc_type, doc_name, file_hash, file_data, notes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [batchId, docType, docName, fileHash, safeFileData, notes, req.user.org_name || req.user.username]
    );

    await conn.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, explorer_url, mode) VALUES (?, 'ADD_DOCUMENT', ?, ?, ?, ?, ?)",
      [batchId, bcResult.txHash, bcResult.blockNumber, bcResult.status, bcResult.explorerUrl, bcResult.mode]
    );

    await conn.commit();
    res.status(201).json({
      message: `Dokumen "${docName}" berhasil dicatat ke ledger`,
      fileHash,
      txHash: bcResult.txHash
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// Public Farm-to-Fork Traceability API (Tanpa Login)
app.get('/api/public/batch/:trackingNumber', asyncHandler(async (req, res) => {
  const trackingNumber = (req.params.trackingNumber || '').trim();
  if (!trackingNumber) {
    return res.status(400).json({ error: 'Nomor batch wajib diisi' });
  }

  const [batches] = await pool.query(`
    SELECT b.*,
      COALESCE(b.origin_org_name, p.name) AS plantation_name,
      COALESCE(b.target_warehouse_name, w.name) AS warehouse_name,
      COALESCE(b.target_supermarket_name, s.name) AS supermarket_name
    FROM product_batches b
    LEFT JOIN plantations p ON b.plantation_id = p.id
    LEFT JOIN warehouses w ON b.warehouse_id = w.id
    LEFT JOIN supermarkets s ON b.supermarket_id = s.id
    WHERE b.tracking_number = ?
  `, [trackingNumber]);

  if (batches.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }

  const [enriched] = await enrichBatches(batches);
  res.json(enriched);
}));

// QR Code SVG Generator per Batch
app.get('/api/public/batch/:trackingNumber/qr', asyncHandler(async (req, res) => {
  const trackingNumber = (req.params.trackingNumber || '').trim();
  if (!trackingNumber) {
    return res.status(400).send('Tracking number required');
  }

  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const targetUrl = `${proto}://${host}/track.html?batch=${encodeURIComponent(trackingNumber)}`;

  const svg = await QRCode.toString(targetUrl, {
    type: 'svg',
    margin: 1,
    width: 220,
    color: {
      dark: '#111827',
      light: '#ffffff'
    }
  });

  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(svg);
}));

app.get('/api/verify/:txHash', asyncHandler(async (req, res) => {
  const txHash = (req.params.txHash || '').trim();
  if (!txHash) {
    return res.status(400).json({ valid: false, message: 'Hash transaksi tidak boleh kosong' });
  }

  const [rows] = await pool.query(`
    SELECT t.*, b.tracking_number, b.total_weight_kg, b.harvest_date, b.condition_note,
           b.status AS current_batch_status, b.offchain_hash, b.sealed_hash
    FROM blockchain_transactions t
    JOIN product_batches b ON t.batch_id = b.id
    WHERE t.tx_hash = ?
  `, [txHash]);

  if (rows.length === 0) {
    return res.status(404).json({ valid: false, message: 'Hash transaksi tidak ditemukan di ledger' });
  }

  const rec = rows[0];
  const computedSeal = computeBatchSealHash(rec);
  const tampered = Boolean(rec.sealed_hash && computedSeal !== rec.sealed_hash);

  res.json({
    valid: true,
    record: {
      ...rec,
      tampered,
      integrity_status: tampered ? 'TAMPERED (Data Off-Chain Tidak Cocok)' : 'INTACT (Data Terjaga & Konsisten)',
      computed_seal: computedSeal
    }
  });
}));

// Fallback jika diakses via route root express
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/dashboard.html', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/dashboard.html'));
});

app.get('/track.html', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/track.html'));
});

app.get('/app.js', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/app.js'));
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint API tidak ditemukan' });
});

app.use((err, req, res, next) => {
  console.error('Server error:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server: ' + (err.message || 'Unknown error') });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ChainTrack Agro berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
