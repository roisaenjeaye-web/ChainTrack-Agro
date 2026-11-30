require('dotenv').config();
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const isServerless = Boolean(process.env.VERCEL);
const useSsl =
  process.env.DB_SSL === 'true' ||
  (process.env.DB_SSL !== 'false' &&
    ((process.env.DB_HOST && process.env.DB_HOST.includes('tidbcloud.com')) ||
      process.env.NODE_ENV === 'production'));

const dbConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : '',
  database: process.env.DB_NAME || 'chaintrack_agro',
  port: Number(process.env.DB_PORT) || 3306,
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT) || 10000,
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || (isServerless ? 5 : 10),
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000
};

if (useSsl) {
  dbConfig.ssl = {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true'
  };
}

const pool = mysql.createPool(dbConfig);

/**
 * Menghitung hash integritas kanonikal untuk mendeteksi manipulasi data off-chain.
 */
function computeBatchSealHash({ tracking_number, harvest_date, condition_note, total_weight_kg }) {
  const canonical = `${String(tracking_number ?? '').trim()}|${String(harvest_date ?? '').trim()}|${String(condition_note ?? '').trim()}|${Number(total_weight_kg || 0).toFixed(2)}`;
  return 'sha256:' + crypto.createHash('sha256').update(canonical).digest('hex');
}

async function ensureColumn(conn, tableName, columnName, columnDef) {
  const [cols] = await conn.query(`SHOW COLUMNS FROM ${tableName} LIKE ?`, [columnName]);
  if (cols.length === 0) {
    await conn.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
  }
}

let initPromise = null;

/**
 * Menginisialisasi skema tabel, migrasi kolom tambahan, dan data awal secara idempoten.
 */
async function initDatabase() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const conn = await pool.getConnection();
    try {
      await conn.query(`CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(50) UNIQUE,
        email VARCHAR(120) UNIQUE,
        password VARCHAR(255),
        role VARCHAR(30),
        org_name VARCHAR(100),
        wallet_address VARCHAR(100),
        location VARCHAR(150),
        latitude DECIMAL(9,6),
        longitude DECIMAL(9,6),
        is_verified TINYINT(1) DEFAULT 1
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS plantations (id INT PRIMARY KEY, name VARCHAR(100), location VARCHAR(150))`);
      await conn.query(`CREATE TABLE IF NOT EXISTS warehouses (id INT PRIMARY KEY, name VARCHAR(100), location VARCHAR(150))`);
      await conn.query(`CREATE TABLE IF NOT EXISTS supermarkets (id INT PRIMARY KEY, name VARCHAR(100), location VARCHAR(150))`);

      await conn.query(`CREATE TABLE IF NOT EXISTS product_batches (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tracking_number VARCHAR(50) UNIQUE,
        plantation_id INT,
        warehouse_id INT,
        supermarket_id INT,
        total_weight_kg DECIMAL(10,2),
        harvest_date VARCHAR(20),
        condition_note TEXT,
        storage_location VARCHAR(150),
        status VARCHAR(50),
        offchain_hash VARCHAR(255),
        sealed_hash VARCHAR(255),
        origin_org_name VARCHAR(100),
        target_warehouse_name VARCHAR(100),
        target_supermarket_name VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS batch_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        batch_id INT,
        fruit_name VARCHAR(50),
        quantity_kg DECIMAL(10,2),
        verified_kg DECIMAL(10,2) DEFAULT 0,
        FOREIGN KEY (batch_id) REFERENCES product_batches(id) ON DELETE CASCADE
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS tracking_histories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        batch_id INT,
        status VARCHAR(50),
        location VARCHAR(150),
        notes TEXT,
        actor_role VARCHAR(30),
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS blockchain_transactions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        batch_id INT,
        action VARCHAR(50),
        tx_hash VARCHAR(100),
        block_number INT,
        status VARCHAR(100),
        explorer_url VARCHAR(255),
        mode VARCHAR(50),
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS cold_chain_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        batch_id INT,
        temperature_c DECIMAL(5,2),
        humidity_pct DECIMAL(5,2),
        location VARCHAR(150),
        sensor_id VARCHAR(50),
        status VARCHAR(30),
        recorded_by VARCHAR(50),
        recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (batch_id) REFERENCES product_batches(id) ON DELETE CASCADE
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS batch_documents (
        id INT AUTO_INCREMENT PRIMARY KEY,
        batch_id INT,
        doc_type VARCHAR(50),
        doc_name VARCHAR(150),
        file_hash VARCHAR(100),
        file_data MEDIUMTEXT,
        notes TEXT,
        uploaded_by VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (batch_id) REFERENCES product_batches(id) ON DELETE CASCADE
      )`);

      await conn.query(`CREATE TABLE IF NOT EXISTS notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_role VARCHAR(30),
        org_name VARCHAR(100),
        batch_id INT,
        tracking_number VARCHAR(50),
        type VARCHAR(30),
        title VARCHAR(150),
        message TEXT,
        is_read TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`);

      // Migrasi idempoten untuk database yang sudah berjalan sebelumnya
      await ensureColumn(conn, 'users', 'email', 'VARCHAR(120)');
      const [emailIdx] = await conn.query("SHOW INDEX FROM users WHERE Column_name = 'email'");
      if (emailIdx.length === 0) {
        await conn.query("ALTER TABLE users ADD UNIQUE INDEX idx_users_email (email)");
      }
      await ensureColumn(conn, 'users', 'location', 'VARCHAR(150)');
      await ensureColumn(conn, 'users', 'latitude', 'DECIMAL(9,6)');
      await ensureColumn(conn, 'users', 'longitude', 'DECIMAL(9,6)');
      await ensureColumn(conn, 'users', 'is_verified', 'TINYINT(1) DEFAULT 1');

      await ensureColumn(conn, 'product_batches', 'sealed_hash', 'VARCHAR(255)');
      await ensureColumn(conn, 'product_batches', 'origin_org_name', 'VARCHAR(100)');
      await ensureColumn(conn, 'product_batches', 'target_warehouse_name', 'VARCHAR(100)');
      await ensureColumn(conn, 'product_batches', 'target_supermarket_name', 'VARCHAR(100)');
      await ensureColumn(conn, 'blockchain_transactions', 'explorer_url', 'VARCHAR(255)');
      await ensureColumn(conn, 'blockchain_transactions', 'mode', 'VARCHAR(50)');
      await ensureColumn(conn, 'batch_documents', 'file_data', 'MEDIUMTEXT');

      // Cek & Isi Data Demonstrasi Awal jika masih kosong
      const [rows] = await conn.query("SELECT COUNT(*) AS count FROM users");
      if (rows[0].count === 0) {
        const hash = bcrypt.hashSync('123456', 10);
        await conn.query(
          "INSERT INTO users (username, email, password, role, org_name, wallet_address, location, latitude, longitude, is_verified) VALUES ?",
          [[
            ['perkebunan', 'perkebunan@chaintrack.id', hash, 'plantation', 'Perkebunan A', '0xFE3B557E8Fb62b89F4916B721be55cEb828dBd73', 'Malang, Jawa Timur', -7.9666, 112.6326, 1],
            ['gudang', 'gudang@chaintrack.id', hash, 'warehouse', 'Gudang Distribusi B', '0x627306090abaB3A6e1400e9345bC60c78a8BEf57', 'Surabaya, Jawa Timur', -7.2575, 112.7521, 1],
            ['supermarket', 'supermarket@chaintrack.id', hash, 'supermarket', 'Supermarket C', '0xf17f52151EbEF6c7334FAD080c5704D77216b732', 'Jakarta Selatan', -6.2088, 106.8456, 1],
            ['admin', 'admin@chaintrack.id', hash, 'admin', 'Otoritas Pengawas Agro', '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1', 'Jakarta Pusat', -6.1754, 106.8272, 1]
          ]]
        );

        await conn.query("INSERT IGNORE INTO plantations VALUES (1, 'Perkebunan A', 'Malang, Jawa Timur')");
        await conn.query("INSERT IGNORE INTO warehouses VALUES (1, 'Gudang Distribusi B', 'Surabaya, Jawa Timur')");
        await conn.query("INSERT IGNORE INTO supermarkets VALUES (1, 'Supermarket C', 'Jakarta Selatan')");

        const initialSeal = computeBatchSealHash({
          tracking_number: 'CT-2026-001',
          harvest_date: '2026-11-24',
          condition_note: 'Segar, Grade A, Kemasan Crate Berventilasi',
          total_weight_kg: 300
        });

        await conn.query(`INSERT IGNORE INTO product_batches 
          (id, tracking_number, plantation_id, warehouse_id, supermarket_id, total_weight_kg, harvest_date, condition_note, storage_location, status, offchain_hash, sealed_hash, origin_org_name, target_warehouse_name, target_supermarket_name)
          VALUES (1, 'CT-2026-001', 1, 1, 1, 300, '2026-11-24', 'Segar, Grade A, Kemasan Crate Berventilasi', 'Menunggu Pengiriman', 'Created', 'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', ?, 'Perkebunan A', 'Gudang Distribusi B', 'Supermarket C')`, [initialSeal]);

        const [itemRows] = await conn.query("SELECT COUNT(*) AS count FROM batch_items WHERE batch_id = 1");
        if (itemRows[0].count === 0) {
          await conn.query(
            "INSERT INTO batch_items (batch_id, fruit_name, quantity_kg, verified_kg) VALUES ?",
            [[
              [1, 'Pisang', 100, 100],
              [1, 'Mangga', 80, 80],
              [1, 'Jeruk', 70, 70],
              [1, 'Apel', 50, 50]
            ]]
          );
        }

        const [histRows] = await conn.query("SELECT COUNT(*) AS count FROM tracking_histories WHERE batch_id = 1");
        if (histRows[0].count === 0) {
          await conn.query(`INSERT INTO tracking_histories (batch_id, status, location, notes, actor_role)
            VALUES (1, 'Created', 'Perkebunan A', 'Inisialisasi Batch CT-2026-001 (Total 300 kg)', 'plantation')`);
        }

        const [txRows] = await conn.query("SELECT COUNT(*) AS count FROM blockchain_transactions WHERE batch_id = 1");
        if (txRows[0].count === 0) {
          await conn.query(`INSERT INTO blockchain_transactions (batch_id, action, tx_hash, block_number, status, mode)
            VALUES (1, 'CREATE_BATCH', '0x7a9d8532c1b4e8f9a0d2c3b4a5e6f7890123456789abcdef0123456789abcdef', 102, 'CONFIRMED (Besu QBFT)', 'ledger')`);
        }
      } else {
        // Pastikan akun admin & koordinat demo tersedia pada database yang sudah ada
        const [adminRows] = await conn.query("SELECT id FROM users WHERE username = 'admin'");
        if (adminRows.length === 0) {
          const hash = bcrypt.hashSync('123456', 10);
          await conn.query(
            "INSERT IGNORE INTO users (username, email, password, role, org_name, wallet_address, location, latitude, longitude, is_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ['admin', 'admin@chaintrack.id', hash, 'admin', 'Otoritas Pengawas Agro', '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1', 'Jakarta Pusat', -6.1754, 106.8272, 1]
          );
        }
        await conn.query("UPDATE users SET location = COALESCE(location, 'Malang, Jawa Timur'), latitude = COALESCE(latitude, -7.9666), longitude = COALESCE(longitude, 112.6326) WHERE username = 'perkebunan'");
        await conn.query("UPDATE users SET location = COALESCE(location, 'Surabaya, Jawa Timur'), latitude = COALESCE(latitude, -7.2575), longitude = COALESCE(longitude, 112.7521) WHERE username = 'gudang'");
        await conn.query("UPDATE users SET location = COALESCE(location, 'Jakarta Selatan'), latitude = COALESCE(latitude, -6.2088), longitude = COALESCE(longitude, 106.8456) WHERE username = 'supermarket'");
      }

      // Backfill sealed_hash untuk batch existing yang belum memilikinya
      const [unsealedBatches] = await conn.query(
        "SELECT id, tracking_number, harvest_date, condition_note, total_weight_kg FROM product_batches WHERE sealed_hash IS NULL"
      );
      for (const batch of unsealedBatches) {
        const seal = computeBatchSealHash(batch);
        await conn.query("UPDATE product_batches SET sealed_hash = ? WHERE id = ?", [seal, batch.id]);
      }

      // Seed data awal cold chain, dokumen, dan notifikasi untuk Batch 1 jika masih kosong
      const [batchOne] = await conn.query("SELECT id FROM product_batches WHERE id = 1");
      if (batchOne.length > 0) {
        const [ccRows] = await conn.query("SELECT COUNT(*) AS count FROM cold_chain_logs WHERE batch_id = 1");
        if (ccRows[0].count === 0) {
          await conn.query(
            `INSERT INTO cold_chain_logs (batch_id, temperature_c, humidity_pct, location, sensor_id, status, recorded_by)
             VALUES (1, 4.5, 85.0, 'Area Panen Perkebunan A', 'IOT-TH-01', 'NORMAL', 'perkebunan')`
          );
        }

        const [docRows] = await conn.query("SELECT COUNT(*) AS count FROM batch_documents WHERE batch_id = 1");
        if (docRows[0].count === 0) {
          await conn.query(
            `INSERT INTO batch_documents (batch_id, doc_type, doc_name, file_hash, notes, uploaded_by)
             VALUES (1, 'Sertifikat Mutu/Organik', 'GAP-IndoGAP-CT-2026-001.pdf', 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'Sertifikasi Good Agricultural Practices Grade A', 'Perkebunan A')`
          );
        }

        const [notifRows] = await conn.query("SELECT COUNT(*) AS count FROM notifications");
        if (notifRows[0].count === 0) {
          await conn.query(
            `INSERT INTO notifications (user_role, org_name, batch_id, tracking_number, type, title, message)
             VALUES ('all', NULL, 1, 'CT-2026-001', 'INFO', 'Batch CT-2026-001 Terdaftar', 'Batch panen perdana (300 kg) telah dicatat di ledger blockchain.')`
          );
        }
      }
    } finally {
      conn.release();
    }
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

module.exports = { pool, initDatabase, computeBatchSealHash };
