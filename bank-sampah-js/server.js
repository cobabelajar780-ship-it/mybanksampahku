'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL = 8 * 60 * 60 * 1000;
const COOKIE_NAME = 'banksampah_session';
const DB_PATH = process.env.BANKSAMPAH_DB_PATH || path.join(__dirname, 'banksampah.sqlite');
const sessions = new Map();
const database = new DatabaseSync(DB_PATH);

database.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS nasabah (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    alamat TEXT NOT NULL DEFAULT '',
    telepon TEXT NOT NULL DEFAULT '',
    saldo REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS jenis_sampah (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nama TEXT NOT NULL,
    harga REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS transaksi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tgl INTEGER NOT NULL,
    nama TEXT NOT NULL,
    nasabah_id INTEGER,
    tipe TEXT NOT NULL,
    sampah TEXT NOT NULL DEFAULT '',
    berat REAL NOT NULL DEFAULT 0,
    jumlah REAL NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pengaturan (
    kunci TEXT PRIMARY KEY,
    nilai TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pengguna (
    username TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    nasabah_id INTEGER
  );
`);

const userColumns = database.prepare('PRAGMA table_info(pengguna)').all().map(column => column.name);
if (!userColumns.includes('role')) {
  database.exec("ALTER TABLE pengguna ADD COLUMN role TEXT NOT NULL DEFAULT 'admin'");
}
if (!userColumns.includes('nasabah_id')) {
  database.exec('ALTER TABLE pengguna ADD COLUMN nasabah_id INTEGER');
}
const transactionColumns = database.prepare('PRAGMA table_info(transaksi)').all().map(column => column.name);
if (!transactionColumns.includes('nasabah_id')) {
  database.exec('ALTER TABLE transaksi ADD COLUMN nasabah_id INTEGER');
}
database.exec('CREATE UNIQUE INDEX IF NOT EXISTS pengguna_nasabah_id ON pengguna (nasabah_id) WHERE nasabah_id IS NOT NULL');

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

if (!database.prepare('SELECT nilai FROM pengaturan WHERE kunci = ?').get('setup_admin_selesai')) {
  database.prepare('DELETE FROM pengguna WHERE username = ?').run('admin');
  database.prepare('INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?)')
    .run('setup_admin_selesai', '1');
}

if (database.prepare('SELECT COUNT(*) AS total FROM jenis_sampah').get().total === 0 &&
    database.prepare('SELECT COUNT(*) AS total FROM nasabah').get().total === 0) {
  const insertJenis = database.prepare('INSERT INTO jenis_sampah (id, nama, harga) VALUES (?, ?, ?)');
  insertJenis.run(1, 'Plastik PET', 3000);
  insertJenis.run(2, 'Kardus', 1500);
  insertJenis.run(3, 'Kaleng', 6000);
  database.prepare('INSERT INTO nasabah (id, nama, alamat, telepon, saldo) VALUES (?, ?, ?, ?, ?)')
    .run(4, 'Budi Santoso', 'Jl. Melati 5', '081234567890', 0);
}

function sendJson(response, status, data, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  response.end(JSON.stringify(data));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(Object.assign(new Error('Ukuran data terlalu besar.'), { status: 413 }));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        const value = body ? JSON.parse(body) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw Object.assign(new Error('Format data tidak valid.'), { status: 400 });
        }
        resolve(value);
      } catch {
        reject(Object.assign(new Error('Format data tidak valid.'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

function getSessionToken(request) {
  const cookies = request.headers.cookie || '';
  const entry = cookies.split(';').map(part => part.trim()).find(part => part.startsWith(COOKIE_NAME + '='));
  return entry ? entry.slice(COOKIE_NAME.length + 1) : '';
}

function hasSession(request) {
  const token = getSessionToken(request);
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(token);
    return false;
  }
  session.expiresAt = Date.now() + SESSION_TTL;
  return true;
}

function getSession(request) {
  return hasSession(request) ? sessions.get(getSessionToken(request)) : null;
}

function requireSession(request, response) {
  const session = getSession(request);
  if (!session) {
    sendJson(response, 401, { error: 'Sesi login berakhir. Silakan masuk kembali.' });
    return false;
  }
  if (session.role !== 'admin') {
    sendJson(response, 403, { error: 'Akses ini hanya tersedia untuk administrator.' });
    return false;
  }
  return true;
}

function createSession(role, nasabahId = null, username = '') {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL, role, nasabahId, username });
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}`;
}

function validText(value, maxLength, label, required = false) {
  if (typeof value !== 'string') throw Object.assign(new Error(`${label} tidak valid.`), { status: 400 });
  const text = value.trim();
  if ((required && !text) || text.length > maxLength) {
    throw Object.assign(new Error(`${label} wajib diisi dan maksimal ${maxLength} karakter.`), { status: 400 });
  }
  return text;
}

function validNumber(value, label, minimum = 0) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < minimum) {
    throw Object.assign(new Error(`${label} tidak valid.`), { status: 400 });
  }
  return number;
}

function safeId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw Object.assign(new Error('ID tidak valid.'), { status: 400 });
  }
  return id;
}

function importLegacy(legacy) {
  if (!legacy || !Array.isArray(legacy.nas) || !Array.isArray(legacy.jns) || !Array.isArray(legacy.trx) ||
      legacy.nas.length > 50000 || legacy.jns.length > 50000 || legacy.trx.length > 100000) {
    throw Object.assign(new Error('Data lama tidak memiliki format yang valid.'), { status: 400 });
  }

  const nasabah = legacy.nas.map(item => ({
    id: safeId(item.id),
    nama: validText(item.nama, 120, 'Nama nasabah', true),
    alamat: validText(item.alamat || '', 300, 'Alamat'),
    telepon: validText(item.telepon || '', 40, 'Telepon'),
    saldo: validNumber(item.saldo, 'Saldo')
  }));
  const jenis = legacy.jns.map(item => ({
    id: safeId(item.id),
    nama: validText(item.nama, 120, 'Nama jenis sampah', true),
    harga: validNumber(item.harga, 'Harga')
  }));
  const transaksi = legacy.trx.map(item => ({
    tgl: validNumber(item.tgl, 'Tanggal transaksi'),
    nama: validText(item.nama, 120, 'Nama nasabah', true),
    tipe: item.tipe === 'setor' || item.tipe === 'tarik' ? item.tipe : '',
    sampah: validText(item.sampah || '', 120, 'Jenis sampah'),
    berat: validNumber(item.berat || 0, 'Berat'),
    jumlah: validNumber(item.jumlah, 'Jumlah')
  }));
  if (transaksi.some(item => !item.tipe)) {
    throw Object.assign(new Error('Tipe transaksi lama tidak valid.'), { status: 400 });
  }

  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec('DELETE FROM transaksi; DELETE FROM jenis_sampah; DELETE FROM nasabah;');
    const insertNasabah = database.prepare(
      'INSERT INTO nasabah (id, nama, alamat, telepon, saldo) VALUES (?, ?, ?, ?, ?)'
    );
    nasabah.forEach(item => insertNasabah.run(item.id, item.nama, item.alamat, item.telepon, item.saldo));
    const insertJenis = database.prepare('INSERT INTO jenis_sampah (id, nama, harga) VALUES (?, ?, ?)');
    jenis.forEach(item => insertJenis.run(item.id, item.nama, item.harga));
    const insertTransaksi = database.prepare(
      'INSERT INTO transaksi (tgl, nama, tipe, sampah, berat, jumlah) VALUES (?, ?, ?, ?, ?, ?)'
    );
    transaksi.forEach(item => insertTransaksi.run(item.tgl, item.nama, item.tipe, item.sampah, item.berat, item.jumlah));
    database.prepare('INSERT OR REPLACE INTO pengaturan (kunci, nilai) VALUES (?, ?)')
      .run('migrasi_browser_selesai', '1');
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

async function handleApi(request, response, url) {
  const method = request.method;
  if (url.pathname === '/api/session' && method === 'GET') {
    const session = getSession(request);
    const needsSetup = database.prepare("SELECT COUNT(*) AS total FROM pengguna WHERE role = 'admin'").get().total === 0;
    return sendJson(response, 200, {
      authenticated: Boolean(session),
      needsSetup,
      role: session ? session.role : null,
      username: session ? session.username : null
    });
  }

  if (url.pathname === '/api/setup' && method === 'POST') {
    const body = await readJson(request);
    const username = validText(body.username, 32, 'Username', true);
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
      throw Object.assign(new Error('Username harus 3-32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.'), { status: 400 });
    }
    if (typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 128) {
      throw Object.assign(new Error('Password harus terdiri dari 12-128 karakter.'), { status: 400 });
    }

    database.exec('BEGIN IMMEDIATE');
    try {
      if (database.prepare("SELECT COUNT(*) AS total FROM pengguna WHERE role = 'admin'").get().total !== 0) {
        throw Object.assign(new Error('Akun admin sudah disiapkan. Silakan login.'), { status: 409 });
      }
      if (database.prepare('SELECT 1 FROM pengguna WHERE username = ?').get(username)) {
        throw Object.assign(new Error('Username sudah digunakan. Silakan pilih username lain.'), { status: 409 });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      database.prepare('INSERT INTO pengguna (username, salt, hash, role) VALUES (?, ?, ?, ?)')
        .run(username, salt, hashPassword(body.password, salt), 'admin');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    return sendJson(response, 201, { authenticated: true, role: 'admin' }, {
      'Set-Cookie': createSession('admin', null, username)
    });
  }

  if (url.pathname === '/api/login' && method === 'POST') {
    const body = await readJson(request);
    const username = validText(body.username, 32, 'Username', true);
    if (typeof body.password !== 'string' || body.password.length > 1024) {
      return sendJson(response, 401, { error: 'Username atau password salah.' });
    }
    const user = database.prepare('SELECT salt, hash, role, nasabah_id FROM pengguna WHERE username = ?').get(username);
    const hash = user ? hashPassword(body.password, user.salt) : hashPassword(body.password, 'invalid-user-salt');
    const expected = Buffer.from(user ? user.hash : '0'.repeat(128), 'hex');
    const actual = Buffer.from(hash, 'hex');
    if (!user || !crypto.timingSafeEqual(actual, expected)) {
      return sendJson(response, 401, { error: 'Username atau password salah.' });
    }
    return sendJson(response, 200, { authenticated: true, role: user.role }, {
      'Set-Cookie': createSession(user.role, user.nasabah_id, username)
    });
  }

  if (url.pathname === '/api/daftar' && method === 'POST') {
    const body = await readJson(request);
    const nama = validText(body.nama, 120, 'Nama lengkap', true);
    const alamat = validText(body.alamat || '', 300, 'Alamat');
    const telepon = validText(body.telepon, 40, 'Nomor telepon', true);
    const username = validText(body.username, 32, 'Username', true);
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
      throw Object.assign(new Error('Username harus 3-32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.'), { status: 400 });
    }
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 128) {
      throw Object.assign(new Error('Password harus terdiri dari 8-128 karakter.'), { status: 400 });
    }

    database.exec('BEGIN IMMEDIATE');
    try {
      if (database.prepare('SELECT 1 FROM pengguna WHERE username = ?').get(username)) {
        throw Object.assign(new Error('Username sudah digunakan. Silakan pilih username lain.'), { status: 409 });
      }
      const nasabahResult = database.prepare('INSERT INTO nasabah (nama, alamat, telepon) VALUES (?, ?, ?)')
        .run(nama, alamat, telepon);
      const salt = crypto.randomBytes(16).toString('hex');
      database.prepare('INSERT INTO pengguna (username, salt, hash, role, nasabah_id) VALUES (?, ?, ?, ?, ?)')
        .run(username, salt, hashPassword(body.password, salt), 'customer', Number(nasabahResult.lastInsertRowid));
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    return sendJson(response, 201, { registered: true });
  }

  if (url.pathname === '/api/account' && method === 'GET') {
    const session = getSession(request);
    if (!session) return sendJson(response, 401, { error: 'Sesi login berakhir. Silakan masuk kembali.' });
    if (session.role !== 'customer' || !session.nasabahId) {
      return sendJson(response, 403, { error: 'Data ini hanya tersedia untuk akun nasabah.' });
    }
    const nasabah = database.prepare('SELECT nama, alamat, telepon, saldo FROM nasabah WHERE id = ?')
      .get(session.nasabahId);
    if (!nasabah) return sendJson(response, 404, { error: 'Data nasabah tidak ditemukan.' });
    const trx = database.prepare(
      'SELECT tgl, nama, tipe, sampah, berat, jumlah FROM transaksi WHERE nasabah_id = ? ORDER BY id DESC'
    ).all(session.nasabahId);
    return sendJson(response, 200, { nasabah, trx });
  }

  if (url.pathname === '/api/logout' && method === 'POST') {
    sessions.delete(getSessionToken(request));
    return sendJson(response, 200, { authenticated: false }, {
      'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
    });
  }

  if (!requireSession(request, response)) return;

  if (url.pathname === '/api/migrate' && method === 'POST') {
    const complete = database.prepare('SELECT nilai FROM pengaturan WHERE kunci = ?')
      .get('migrasi_browser_selesai');
    if (complete) return sendJson(response, 200, { migrated: false });
    const body = await readJson(request);
    if (body.legacy) {
      importLegacy(body.legacy);
      return sendJson(response, 200, { migrated: true });
    }
    database.prepare('INSERT INTO pengaturan (kunci, nilai) VALUES (?, ?)')
      .run('migrasi_browser_selesai', '1');
    return sendJson(response, 200, { migrated: false });
  }

  if (url.pathname === '/api/data' && method === 'GET') {
    return sendJson(response, 200, {
      nas: database.prepare('SELECT id, nama, alamat, telepon, saldo FROM nasabah ORDER BY id').all(),
      jns: database.prepare('SELECT id, nama, harga FROM jenis_sampah ORDER BY id').all(),
      trx: database.prepare('SELECT tgl, nama, tipe, sampah, berat, jumlah FROM transaksi ORDER BY id').all()
    });
  }

  const deleteNasabah = url.pathname.match(/^\/api\/nasabah\/(\d+)$/);
  if (deleteNasabah && method === 'DELETE') {
    database.prepare('DELETE FROM nasabah WHERE id = ?').run(safeId(deleteNasabah[1]));
    return sendJson(response, 200, { deleted: true });
  }

  if (url.pathname === '/api/jenis' && method === 'POST') {
    const body = await readJson(request);
    const nama = validText(body.nama, 120, 'Nama jenis sampah', true);
    const harga = validNumber(body.harga, 'Harga');
    const result = database.prepare('INSERT INTO jenis_sampah (nama, harga) VALUES (?, ?)')
      .run(nama, harga);
    return sendJson(response, 201, { id: Number(result.lastInsertRowid) });
  }

  const deleteJenis = url.pathname.match(/^\/api\/jenis\/(\d+)$/);
  if (deleteJenis && method === 'DELETE') {
    database.prepare('DELETE FROM jenis_sampah WHERE id = ?').run(safeId(deleteJenis[1]));
    return sendJson(response, 200, { deleted: true });
  }

  if (url.pathname === '/api/transaksi' && method === 'POST') {
    const body = await readJson(request);
    const nasabahId = safeId(body.nasabahId);
    database.exec('BEGIN IMMEDIATE');
    try {
      const nasabah = database.prepare('SELECT id, nama, saldo FROM nasabah WHERE id = ?').get(nasabahId);
      if (!nasabah) throw Object.assign(new Error('Nasabah tidak ditemukan.'), { status: 400 });
      let transaksi;
      if (body.tipe === 'setor') {
        const jenisId = safeId(body.jenisId);
        const jenis = database.prepare('SELECT nama, harga FROM jenis_sampah WHERE id = ?').get(jenisId);
        const berat = validNumber(body.berat, 'Berat');
        if (!jenis || berat <= 0) throw Object.assign(new Error('Pilih jenis sampah dan isi berat.'), { status: 400 });
        const jumlah = Math.round(berat * jenis.harga);
        if (!Number.isSafeInteger(jumlah)) {
          throw Object.assign(new Error('Nilai transaksi di luar batas aman.'), { status: 400 });
        }
        database.prepare('UPDATE nasabah SET saldo = saldo + ? WHERE id = ?').run(jumlah, nasabahId);
        transaksi = { tgl: Date.now(), nama: nasabah.nama, tipe: 'setor', sampah: jenis.nama, berat, jumlah };
      } else if (body.tipe === 'tarik') {
        const jumlah = validNumber(body.jumlah, 'Jumlah penarikan');
        if (jumlah <= 0) throw Object.assign(new Error('Isi jumlah penarikan.'), { status: 400 });
        if (!Number.isSafeInteger(jumlah)) {
          throw Object.assign(new Error('Jumlah penarikan harus berupa bilangan bulat yang aman.'), { status: 400 });
        }
        const current = database.prepare('SELECT saldo FROM nasabah WHERE id = ?').get(nasabahId);
        if (jumlah > current.saldo) throw Object.assign(new Error('Saldo nasabah tidak mencukupi.'), { status: 400 });
        database.prepare('UPDATE nasabah SET saldo = saldo - ? WHERE id = ?').run(jumlah, nasabahId);
        transaksi = { tgl: Date.now(), nama: nasabah.nama, tipe: 'tarik', sampah: '', berat: 0, jumlah };
      } else {
        throw Object.assign(new Error('Tipe transaksi tidak valid.'), { status: 400 });
      }
      database.prepare(
        'INSERT INTO transaksi (tgl, nama, nasabah_id, tipe, sampah, berat, jumlah) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(transaksi.tgl, transaksi.nama, nasabahId, transaksi.tipe, transaksi.sampah, transaksi.berat, transaksi.jumlah);
      database.exec('COMMIT');
      return sendJson(response, 201, { saved: true });
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  sendJson(response, 404, { error: 'Endpoint tidak ditemukan.' });
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url);
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const relativePath = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['index.html', 'app.js', 'style.css'].includes(relativePath)) {
      response.writeHead(404).end('Not found');
      return;
    }
    const filePath = path.join(__dirname, relativePath);
    const content = fs.readFileSync(filePath);
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(filePath)],
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache'
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    if (response.headersSent || response.destroyed) return;
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error(error);
    sendJson(response, status, { error: status >= 500 ? 'Terjadi kesalahan pada server.' : error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Bank Sampah berjalan di http://${HOST}:${PORT}`);
  console.log(`Database SQLite: ${DB_PATH}`);
});

function closeServer() {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}

process.on('SIGINT', closeServer);
process.on('SIGTERM', closeServer);
