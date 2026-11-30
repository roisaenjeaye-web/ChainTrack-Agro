require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { ethers } = require('ethers');
const { pool, initDatabase } = require('./database/db');
const { recordOnBlockchain } = require('./services/blockchainService');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'chaintrack_agro_secret_2026';
const ALLOWED_ROLES = new Set(['plantation', 'warehouse', 'supermarket']);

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

app.get('/api/health', asyncHandler(async (req, res) => {
  await initDatabase();
  await pool.query('SELECT 1');
  res.json({
    status: 'ok',
    database: 'connected',
    environment: process.env.VERCEL ? 'vercel' : (process.env.NODE_ENV || 'development'),
    timestamp: new Date().toISOString()
  });
}));

function buildAuthPayload(user) {
  const payload = {
    id: user.id,
    username: user.username,
    role: user.role,
    org_name: user.org_name,
    wallet: user.wallet_address
  };
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '12h' });
  return {
    token,
    user: {
      username: user.username,
      role: user.role,
      org_name: user.org_name,
      wallet: user.wallet_address
    }
  };
}

app.post('/api/login', asyncHandler(async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi' });
  }

  const [users] = await pool.query("SELECT * FROM users WHERE username = ?", [username]);
  const user = users[0];
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: 'Username atau password salah' });
  }

  res.json(buildAuthPayload(user));
}));

app.post('/api/register', asyncHandler(async (req, res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : null;
  const org_name = typeof req.body?.org_name === 'string' ? req.body.org_name.trim() : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
  const rawWallet = typeof req.body?.wallet_address === 'string' ? req.body.wallet_address.trim() : '';

  if (!username || !password || !org_name || !role) {
    return res.status(400).json({ error: 'Username, password, nama organisasi, dan peran wajib diisi' });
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

  const [existing] = await pool.query("SELECT id FROM users WHERE username = ?", [username]);
  if (existing.length > 0) {
    return res.status(409).json({ error: 'Username sudah terdaftar, silakan gunakan username lain' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  try {
    const [result] = await pool.query(
      "INSERT INTO users (username, password, role, org_name, wallet_address) VALUES (?, ?, ?, ?, ?)",
      [username, passwordHash, role, org_name, walletAddress]
    );

    const createdUser = {
      id: result.insertId,
      username,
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
      return res.status(409).json({ error: 'Username sudah terdaftar' });
    }
    throw err;
  }
}));

app.get('/api/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/batches', authMiddleware, asyncHandler(async (req, res) => {
  const [batches] = await pool.query(`
    SELECT b.*, p.name AS plantation_name, w.name AS warehouse_name, s.name AS supermarket_name
    FROM product_batches b
    LEFT JOIN plantations p ON b.plantation_id = p.id
    LEFT JOIN warehouses w ON b.warehouse_id = w.id
    LEFT JOIN supermarkets s ON b.supermarket_id = s.id
    ORDER BY b.id DESC
  `);

  if (batches.length === 0) {
    return res.json([]);
  }

  const batchIds = batches.map((b) => b.id);
  const [[items], [histories], [txs]] = await Promise.all([
    pool.query("SELECT * FROM batch_items WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM tracking_histories WHERE batch_id IN (?) ORDER BY id ASC", [batchIds]),
    pool.query("SELECT * FROM blockchain_transactions WHERE batch_id IN (?) ORDER BY id ASC", [batchIds])
  ]);

  const groupByBatch = (rows) => {
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row.batch_id)) map.set(row.batch_id, []);
      map.get(row.batch_id).push(row);
    }
    return map;
  };

  const itemsMap = groupByBatch(items);
  const historiesMap = groupByBatch(histories);
  const txsMap = groupByBatch(txs);

  for (const batch of batches) {
    batch.items = itemsMap.get(batch.id) || [];
    batch.histories = historiesMap.get(batch.id) || [];
    batch.transactions = txsMap.get(batch.id) || [];
  }

  res.json(batches);
}));

app.post('/api/batches', authMiddleware, asyncHandler(async (req, res) => {
  if (req.user.role !== 'plantation') {
    return res.status(403).json({ error: 'Akses khusus Perkebunan' });
  }

  const tracking_number = typeof req.body?.tracking_number === 'string' ? req.body.tracking_number.trim() : '';
  const harvest_date = typeof req.body?.harvest_date === 'string' ? req.body.harvest_date.trim() : '';
  const condition_note = typeof req.body?.condition_note === 'string' ? req.body.condition_note.trim() : '';
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

  const validItems = rawItems
    .map((item) => ({
      fruit_name: typeof item?.fruit_name === 'string' ? item.fruit_name.trim() : '',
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

  const bcResult = await recordOnBlockchain('plantation', 'CREATE_BATCH', {
    tracking_number,
    totalWeight,
    items: validItems,
    offchainHash
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const orgLocation = req.user.org_name || 'Perkebunan A';
    const [result] = await conn.query(
      `INSERT INTO product_batches (tracking_number, plantation_id, warehouse_id, supermarket_id, total_weight_kg, harvest_date, condition_note, storage_location, status, offchain_hash)
       VALUES (?, 1, 1, 1, ?, ?, ?, ?, 'Created', ?)`,
      [tracking_number, totalWeight, harvest_date, condition_note, `Area Panen ${orgLocation}`, offchainHash]
    );
    const batchId = result.insertId;

    const itemValues = validItems.map((i) => [batchId, i.fruit_name, i.quantity_kg, i.quantity_kg]);
    await conn.query("INSERT INTO batch_items (batch_id, fruit_name, quantity_kg, verified_kg) VALUES ?", [itemValues]);

    await conn.query(
      "INSERT INTO tracking_histories (batch_id, status, location, notes, actor_role) VALUES (?, 'Created', ?, ?, 'plantation')",
      [batchId, orgLocation, `Batch dibuat (${validItems.length} jenis buah, total ${totalWeight} kg)`]
    );

    await conn.query(
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status) VALUES (?, 'CREATE_BATCH', ?, ?, ?)",
      [batchId, bcResult.txHash, bcResult.blockNumber, bcResult.status]
    );

    await conn.commit();
    res.json({ message: 'Batch berhasil dibuat dan dicatat di blockchain', txHash: bcResult.txHash });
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

  const [existing] = await pool.query("SELECT id FROM product_batches WHERE id = ?", [batchId]);
  if (existing.length === 0) {
    return res.status(404).json({ error: 'Batch tidak ditemukan' });
  }

  const bcResult = await recordOnBlockchain(req.user.role, `STATUS_${status.toUpperCase()}`, {
    batchId,
    status,
    location,
    notes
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
        if (vi && vi.id != null && Number.isFinite(Number(vi.verified_kg))) {
          await conn.query("UPDATE batch_items SET verified_kg = ? WHERE id = ? AND batch_id = ?", [
            Number(vi.verified_kg),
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
      "INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status) VALUES (?, ?, ?, ?, ?)",
      [batchId, `UPDATE_${status.toUpperCase()}`, bcResult.txHash, bcResult.blockNumber, bcResult.status]
    );

    await conn.commit();
    res.json({ message: `Status berhasil diperbarui ke ${status}`, txHash: bcResult.txHash });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.get('/api/verify/:txHash', asyncHandler(async (req, res) => {
  const txHash = (req.params.txHash || '').trim();
  if (!txHash) {
    return res.status(400).json({ valid: false, message: 'Hash transaksi tidak boleh kosong' });
  }

  const [rows] = await pool.query(`
    SELECT t.*, b.tracking_number, b.total_weight_kg, b.status AS current_batch_status, b.offchain_hash
    FROM blockchain_transactions t
    JOIN product_batches b ON t.batch_id = b.id
    WHERE t.tx_hash = ?
  `, [txHash]);

  if (rows.length === 0) {
    return res.status(404).json({ valid: false, message: 'Hash transaksi tidak ditemukan di ledger' });
  }
  res.json({ valid: true, record: rows[0] });
}));

// Fallback jika diakses via route root express
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/dashboard.html', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/dashboard.html'));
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
