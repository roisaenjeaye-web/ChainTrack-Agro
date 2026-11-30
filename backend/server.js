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

app.disable('x-powered-by');
app.use(cors());
app.use(express.json({ limit: '1mb' }));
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
    wallet: user.wallet_address
  };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '12h' });
  return {
    token,
    user: {
      username: user.username,
      email: user.email || null,
      role: user.role,
      org_name: user.org_name,
      wallet: user.wallet_address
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

/**
 * Melengkapi array batch dengan items, histories, transactions, telemetry, documents,
 * kalkulasi susut (mass-balance), dan audit integritas tamper detection.
 */
async function enrichBatches(batches) {
  if (!batches || batches.length === 0) return [];

  const batchIds = batches.map((b) => b.id);
  const [[items], [histories], [txs], [telemetry], [documents]] = await Promise.all([
    pool.query("SELECT * FROM batch_items WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM tracking_histories WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM blockchain_transactions WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM cold_chain_logs WHERE batch_id IN (?) ORDER BY id DESC", [batchIds]),
    pool.query("SELECT * FROM batch_documents WHERE batch_id IN (?) ORDER BY id DESC", [batchIds])
  ]);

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
  }

  return batches;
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

  const passwordHash = bcrypt.hashSync(password, 10);
  try {
    const [result] = await pool.query(
      "INSERT INTO users (username, email, password, role, org_name, wallet_address) VALUES (?, ?, ?, ?, ?, ?)",
      [username, rawEmail || null, passwordHash, role, org_name, walletAddress]
    );

    const createdUser = {
      id: result.insertId,
      username,
      email: rawEmail || null,
      role,
      org_name,
      wallet_address: walletAddress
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

app.get('/api/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/organizations', authMiddleware, asyncHandler(async (req, res) => {
  const [users] = await pool.query(
    "SELECT id, username, org_name, role, wallet_address FROM users ORDER BY id ASC"
  );
  res.json({
    plantations: users.filter((u) => u.role === 'plantation'),
    warehouses: users.filter((u) => u.role === 'warehouse'),
    supermarkets: users.filter((u) => u.role === 'supermarket')
  });
}));

app.get('/api/batches', authMiddleware, asyncHandler(async (req, res) => {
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

  res.json(await enrichBatches(batches));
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
    return res.status(400).json({ error: 'Nomor batch, tanggal panen, kondisi, dan minimal 1 jenis buah (> 0 kg) wajib diisi' });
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
      [batchId, orgLocation, `Batch dibuat (${validItems.length} jenis buah, total ${totalWeight} kg)`]
    );

    await conn.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, explorer_url, mode) VALUES (?, 'CREATE_BATCH', ?, ?, ?, ?, ?)",
      [batchId, bcResult.txHash, bcResult.blockNumber, bcResult.status, bcResult.explorerUrl, bcResult.mode]
    );

    await conn.commit();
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

  const [existing] = await pool.query("SELECT id, tracking_number, offchain_hash FROM product_batches WHERE id = ?", [batchId]);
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
  }

  res.status(201).json({
    message: isNormal
      ? `Log sensor tercatat: ${temperature}°C / ${humidity}% (Aman)`
      : `PERINGATAN: Suhu ${temperature}°C melewati batas aman & dicatat ke ledger!`,
    status: telemetryStatus,
    txHash
  });
}));

// Lampiran Bukti Dokumen & Foto (SHA-256 Proof)
app.post('/api/batches/:id/documents', authMiddleware, asyncHandler(async (req, res) => {
  const batchId = Number(req.params.id);
  const docType = typeof req.body?.doc_type === 'string' && req.body.doc_type.trim()
    ? req.body.doc_type.trim().slice(0, 50)
    : 'Surat Jalan';
  const docName = typeof req.body?.doc_name === 'string' ? req.body.doc_name.trim().slice(0, 150) : '';
  const rawHash = typeof req.body?.file_hash === 'string' ? req.body.file_hash.trim() : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

  if (!Number.isInteger(batchId) || batchId <= 0 || !docName) {
    return res.status(400).json({ error: 'Nama dokumen wajib diisi' });
  }

  const [existing] = await pool.query("SELECT id, tracking_number FROM product_batches WHERE id = ?", [batchId]);
  if (existing.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }

  const fileHash = rawHash && /^sha256:[a-fA-F0-9]{64}$/.test(rawHash)
    ? rawHash
    : 'sha256:' + crypto.createHash('sha256').update(`${batchId}-${docType}-${docName}-${notes}-${Date.now()}`).digest('hex');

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
      "INSERT INTO batch_documents (batch_id, doc_type, doc_name, file_hash, notes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)",
      [batchId, docType, docName, fileHash, notes, req.user.org_name || req.user.username]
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
