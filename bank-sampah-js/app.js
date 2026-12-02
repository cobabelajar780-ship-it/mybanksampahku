const LEGACY_KEY = 'banksampah-v1';
const rp = n => 'Rp ' + Math.round(n).toLocaleString('id-ID');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const $ = id => document.getElementById(id);

let db = { nas: [], jns: [], trx: [] };

function resetPasswordToggle(inputId, buttonId) {
  $(inputId).type = 'password';
  $(buttonId).setAttribute('aria-pressed', 'false');
  $(buttonId).setAttribute('aria-label', 'Tampilkan password');
  $(buttonId).title = 'Tampilkan password';
}

function togglePassword(inputId, buttonId) {
  const input = $(inputId), button = $(buttonId);
  const visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(visible));
  button.setAttribute('aria-label', visible ? 'Sembunyikan password' : 'Tampilkan password');
  button.title = visible ? 'Sembunyikan password' : 'Tampilkan password';
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('Respons server tidak valid.');
  }
  if (!response.ok) throw new Error(result.error || 'Permintaan gagal.');
  return result;
}

async function migrateLegacyData() {
  let legacy = null;
  let raw;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      legacy = JSON.parse(raw);
    } catch {
      throw new Error('Data lama di browser tidak dapat dibaca.');
    }
  }
  const result = await api('/api/migrate', {
    method: 'POST',
    body: JSON.stringify({ legacy })
  });
  if (result.migrated) localStorage.removeItem(LEGACY_KEY);
}

async function loadData() {
  db = await api('/api/data');
}

async function showApp(session = {}) {
  try {
    if (session.role === 'customer') {
      const account = await api('/api/account');
      $('loginScreen').classList.add('hidden');
      $('appShell').classList.add('hidden');
      $('customerShell').classList.remove('hidden');
      $('customerUsername').textContent = session.username || '';
      $('customerName').textContent = account.nasabah.nama;
      $('customerBalance').textContent = rp(account.nasabah.saldo);
      $('customerAddress').textContent = 'Alamat: ' + (account.nasabah.alamat || 'Belum diisi');
      $('customerPhone').textContent = 'Telepon: ' + (account.nasabah.telepon || 'Belum diisi');
      $('customerTransactions').innerHTML = trxTable(account.trx);
      return;
    }
    await migrateLegacyData();
    await loadData();
    $('loginScreen').classList.add('hidden');
    $('customerShell').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    render();
  } catch (error) {
    showLogin('Database tidak dapat diakses: ' + error.message);
  }
}

function showLogin(message = '') {
  $('appShell').classList.add('hidden');
  $('customerShell').classList.add('hidden');
  $('loginScreen').classList.remove('hidden');
  $('loginForm').classList.remove('hidden');
  $('setupForm').classList.add('hidden');
  $('registerForm').classList.add('hidden');
  $('username').value = '';
  $('password').value = '';
  resetPasswordToggle('password', 'togglePassword');
  $('loginError').textContent = message;
  $('loginError').classList.toggle('hidden', !message);
  $('loginNotice').classList.add('hidden');
  $('username').focus();
}

function showSetup() {
  $('appShell').classList.add('hidden');
  $('customerShell').classList.add('hidden');
  $('loginScreen').classList.remove('hidden');
  $('loginForm').classList.add('hidden');
  $('registerForm').classList.add('hidden');
  $('setupForm').classList.remove('hidden');
  $('setupError').classList.add('hidden');
  $('setupForm').reset();
  resetPasswordToggle('setupPassword', 'toggleSetupPassword');
  resetPasswordToggle('setupPasswordConfirm', 'toggleSetupPasswordConfirm');
  $('setupForm').elements.username.focus();
}

$('setupForm').addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  const password = form.elements.password.value;
  $('setupError').classList.add('hidden');
  if (password !== form.elements.confirmPassword.value) {
    $('setupError').textContent = 'Password yang dimasukkan tidak sama.';
    $('setupError').classList.remove('hidden');
    return;
  }
  api('/api/setup', {
    method: 'POST',
    body: JSON.stringify({ username: form.elements.username.value.trim(), password })
  }).then(showApp).catch(error => {
    $('setupError').textContent = error.message;
    $('setupError').classList.remove('hidden');
  });
});

$('showRegister').addEventListener('click', () => {
  $('loginForm').classList.add('hidden');
  $('registerForm').classList.remove('hidden');
  $('registerError').classList.add('hidden');
  $('registerNotice').classList.add('hidden');
  $('registerForm').reset();
  resetPasswordToggle('registerPassword', 'toggleRegisterPassword');
  resetPasswordToggle('registerPasswordConfirm', 'toggleRegisterPasswordConfirm');
  $('registerForm').elements.nama.focus();
});

$('backToLogin').addEventListener('click', () => showLogin());

$('registerForm').addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  $('registerError').classList.add('hidden');
  $('registerNotice').classList.add('hidden');
  if (form.elements.password.value !== form.elements.confirmPassword.value) {
    $('registerError').textContent = 'Password yang dimasukkan tidak sama.';
    $('registerError').classList.remove('hidden');
    return;
  }
  api('/api/daftar', {
    method: 'POST',
    body: JSON.stringify({
      nama: form.elements.nama.value.trim(),
      alamat: form.elements.alamat.value.trim(),
      telepon: form.elements.telepon.value.trim(),
      username: form.elements.username.value.trim(),
      password: form.elements.password.value
    })
  }).then(() => {
    form.reset();
    showLogin();
    $('loginNotice').textContent = 'Akun nasabah berhasil dibuat. Silakan masuk dengan username dan password Anda.';
    $('loginNotice').classList.remove('hidden');
  }).catch(error => {
    $('registerError').textContent = error.message;
    $('registerError').classList.remove('hidden');
  });
});

[
  ['password', 'togglePassword'],
  ['setupPassword', 'toggleSetupPassword'],
  ['setupPasswordConfirm', 'toggleSetupPasswordConfirm'],
  ['registerPassword', 'toggleRegisterPassword'],
  ['registerPasswordConfirm', 'toggleRegisterPasswordConfirm']
].forEach(([inputId, buttonId]) => {
  $(buttonId).addEventListener('click', () => togglePassword(inputId, buttonId));
});

$('loginForm').addEventListener('submit', e => {
  e.preventDefault();
  api('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username: $('username').value.trim(), password: $('password').value })
  }).then(showApp).catch(error => {
    $('loginError').textContent = error.message;
    $('loginError').classList.remove('hidden');
  });
});

async function logout() {
  try {
    await api('/api/logout', { method: 'POST' });
    showLogin();
  } catch (error) {
    notify(error.message, true);
  }
}

$('logoutBtn').addEventListener('click', logout);
$('customerLogoutBtn').addEventListener('click', logout);

function notify(text, err) {
  $('msg').innerHTML = '<div class="alert ' + (err ? 'err' : 'ok') + '">' + esc(text) + '</div>';
  setTimeout(() => $('msg').innerHTML = '', 3500);
}

function trxTable(list) {
  if (!list.length) return '<table><tbody><tr><td class="muted">Belum ada transaksi.</td></tr></tbody></table>';
  return '<table><thead><tr><th>Tanggal</th><th>Nasabah</th><th>Tipe</th><th>Sampah</th><th>Berat</th><th class="r">Jumlah</th></tr></thead><tbody>' +
    list.map(t => '<tr><td>' + new Date(t.tgl).toLocaleString('id-ID') + '</td><td>' + esc(t.nama) + '</td><td><span class="badge ' + t.tipe + '">' +
      (t.tipe === 'setor' ? 'Setor' : 'Tarik') + '</span></td><td>' + esc(t.sampah || '-') + '</td><td>' + (t.berat ? t.berat + ' kg' : '-') +
      '</td><td class="r">' + rp(t.jumlah) + '</td></tr>').join('') + '</tbody></table>';
}

function render() {
  $('s1').textContent = db.nas.length;
  $('s2').textContent = rp(db.nas.reduce((a, n) => a + n.saldo, 0));
  $('s3').textContent = db.trx.filter(t => t.tipe === 'setor').reduce((a, t) => a + t.berat, 0).toFixed(2).replace('.', ',') + ' kg';
  const latest = [...db.trx].reverse();
  $('recent').innerHTML = trxTable(latest.slice(0, 5));
  $('tTrx').innerHTML = trxTable(latest.slice(0, 50));
  renderRekap();

  const q = $('cari').value.toLowerCase();
  const rows = db.nas.filter(n => (n.nama + n.alamat + n.telepon).toLowerCase().includes(q));
  $('tNas').innerHTML = '<table><thead><tr><th>Nama</th><th>Alamat</th><th>Telepon</th><th class="r">Saldo</th><th></th></tr></thead><tbody>' +
    (rows.length ? rows.map(n => '<tr><td>' + esc(n.nama) + '</td><td>' + esc(n.alamat) + '</td><td>' + esc(n.telepon) + '</td><td class="r">' + rp(n.saldo) +
      '</td><td class="r"><button class="btn danger sm" data-del-nas="' + n.id + '">Hapus</button></td></tr>').join('')
      : '<tr><td colspan="5" class="muted">Belum ada nasabah.</td></tr>') + '</tbody></table>';

  $('tJns').innerHTML = '<table><thead><tr><th>Nama</th><th class="r">Harga / kg</th><th></th></tr></thead><tbody>' +
    (db.jns.length ? db.jns.map(j => '<tr><td>' + esc(j.nama) + '</td><td class="r">' + rp(j.harga) +
      '</td><td class="r"><button class="btn danger sm" data-del-jns="' + j.id + '">Hapus</button></td></tr>').join('')
      : '<tr><td colspan="3" class="muted">Belum ada data.</td></tr>') + '</tbody></table>';

  const vn = $('selNas').value, vj = $('selJns').value;
  $('selNas').innerHTML = '<option value="">- Pilih nasabah -</option>' + db.nas.map(n => '<option value="' + n.id + '">' + esc(n.nama) + ' (' + rp(n.saldo) + ')</option>').join('');
  $('selJns').innerHTML = '<option value="">- Jenis sampah -</option>' + db.jns.map(j => '<option value="' + j.id + '">' + esc(j.nama) + ' (' + rp(j.harga) + '/kg)</option>').join('');
  $('selNas').value = vn; $('selJns').value = vj;
  toggle(); hitung();
}

function renderRekap() {
  const monthInput = $('rekapBulan');
  if (!monthInput.value) {
    const now = new Date();
    monthInput.value = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }
  const [year, month] = monthInput.value.split('-').map(Number);
  const transactions = db.trx.filter(transaction => {
    const date = new Date(transaction.tgl);
    return date.getFullYear() === year && date.getMonth() + 1 === month;
  });
  const deposits = transactions.filter(transaction => transaction.tipe === 'setor');
  const withdrawals = transactions.filter(transaction => transaction.tipe === 'tarik');
  const depositTotal = deposits.reduce((total, transaction) => total + transaction.jumlah, 0);
  const withdrawalTotal = withdrawals.reduce((total, transaction) => total + transaction.jumlah, 0);
  const totalWeight = deposits.reduce((total, transaction) => total + transaction.berat, 0);

  $('rekapJumlah').textContent = transactions.length;
  $('rekapBerat').textContent = totalWeight.toFixed(2).replace('.', ',') + ' kg';
  $('rekapSetoran').textContent = rp(depositTotal);
  $('rekapPenarikan').textContent = rp(withdrawalTotal);
  $('rekapSelisih').textContent = rp(depositTotal - withdrawalTotal);
  $('rekapTransaksi').innerHTML = trxTable([...transactions].reverse());
}

function toggle() {
  const setor = $('tipe').value === 'setor';
  [$('selJns'), $('berat'), $('estBox')].forEach(e => e.classList.toggle('hidden', !setor));
  $('jumlah').classList.toggle('hidden', setor);
}
function hitung() {
  const j = db.jns.find(x => x.id == $('selJns').value);
  $('est').textContent = rp((j ? j.harga : 0) * Number($('berat').value || 0));
}

$('nav').addEventListener('click', e => {
  const t = e.target.dataset.t; if (!t) return;
  document.querySelectorAll('.sec').forEach(s => s.classList.toggle('on', s.id === t));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
});
$('tipe').addEventListener('change', () => { toggle(); hitung(); });
$('selJns').addEventListener('change', hitung);
$('berat').addEventListener('input', hitung);
$('cari').addEventListener('input', render);
$('rekapBulan').addEventListener('change', renderRekap);

$('fJns').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  api('/api/jenis', {
    method: 'POST',
    body: JSON.stringify({ nama: f.nama.value.trim(), harga: Number(f.harga.value) })
  }).then(async () => {
    f.reset();
    await loadData();
    render();
    notify('Jenis sampah ditambahkan.');
  }).catch(error => notify(error.message, true));
});
$('fTrx').addEventListener('submit', e => {
  e.preventDefault();
  api('/api/transaksi', {
    method: 'POST',
    body: JSON.stringify({
      nasabahId: Number($('selNas').value),
      tipe: $('tipe').value,
      jenisId: Number($('selJns').value),
      berat: Number($('berat').value),
      jumlah: Number($('jumlah').value)
    })
  }).then(async () => {
    e.target.reset();
    await loadData();
    render();
    notify('Transaksi berhasil dicatat.');
  }).catch(error => notify(error.message, true));
});
document.addEventListener('click', async e => {
  const dn = e.target.dataset.delNas, dj = e.target.dataset.delJns;
  try {
    if (dn && confirm('Hapus nasabah ini?')) {
      await api('/api/nasabah/' + encodeURIComponent(dn), { method: 'DELETE' });
      await loadData();
      render();
    }
    if (dj && confirm('Hapus jenis sampah ini?')) {
      await api('/api/jenis/' + encodeURIComponent(dj), { method: 'DELETE' });
      await loadData();
      render();
    }
  } catch (error) {
    notify(error.message, true);
  }
});

api('/api/session').then(result => {
  if (result.authenticated) showApp(result);
  else if (result.needsSetup) showSetup();
  else showLogin();
}).catch(error => {
  showLogin('Tidak dapat terhubung ke server database: ' + error.message);
});
