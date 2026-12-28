// Quên mật khẩu qua email (taikhoan) + bộ gửi mail acc-mailer + lệnh khôi phục dự phòng tools/accounts-reset.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const acc = require('../accounts/lib');
const { freshDb } = require('./helpers');
const { createApp } = require('../accounts-admin/main');
const { createMailer } = require('../accounts/mailer');
const { resetUser, parseArgs } = require('../tools/accounts-reset');
const { MSG } = require('../accounts-admin/quen-mk');

const ORIGIN = 'https://taikhoan.lavipco.com';
const KEY = 'k-kehoach-' + 'x'.repeat(40), SECRET = 'bi-mat-ky-token-' + 'q'.repeat(30);
let A, pool, dbUrl, keyDir, sent = [], mailMode = 'ok';
const mailer = { status: async () => ({ cau_hinh: mailMode === 'ok', lien_lac: true }), send: async m => { if (mailMode !== 'ok') return { status: mailMode }; sent.push(m); return { status: 'ok' }; } };
const call = async (method, u, body, h = {}) => {
  const r = await A.inject({ method, url: u, payload: body ? JSON.stringify(body) : undefined, headers: Object.assign({ 'content-type': 'application/json', origin: ORIGIN }, h) });
  let j = null; try { j = JSON.parse(r.body); } catch (e) { /* */ }
  return { code: r.statusCode, j, r };
};
const ask = async (ten, h) => { const r = await call('POST', '/quen-mk/yeu-cau', { ten }, h); await A.quenMkIdle(); return r; };
const codeOf = m => new URL(m.link).searchParams.get('ma');
const lastLog = async who => (await pool.query('SELECT viec, ai, chi_tiet FROM nhat_ky WHERE doi_tuong=$1 ORDER BY id DESC LIMIT 1', [who])).rows[0];
async function seedUser(user, pw, opt = {}) {
  const id = crypto.randomUUID();
  await pool.query('INSERT INTO nguoi_dung(id, ten_dang_nhap, mat_khau_bam, buoc_doi_mk, email, trang_thai, het_han) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, user, acc.hashPassword(pw), !!opt.doiMk, opt.email === undefined ? user + '@example.com' : opt.email, opt.khoa ? 'khoa' : 'hoat_dong', opt.hetHan || null]);
  await pool.query("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'kehoach','user')", [id]);
  if (opt.admin) await pool.query("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'taikhoan','quan_tri')", [id]);
  return id;
}
const ilogin = async (ten, matKhau) => {
  const r = await A.internal.inject({ method: 'POST', url: '/internal/auth/login', payload: JSON.stringify({ app: 'kehoach', ten, matKhau }), headers: { 'content-type': 'application/json', 'x-app-key': KEY } });
  return { code: r.statusCode, j: JSON.parse(r.body) };
};
const whoami = async token => (await A.internal.inject({ method: 'POST', url: '/internal/auth/whoami', payload: JSON.stringify({ app: 'kehoach', token }), headers: { 'content-type': 'application/json', 'x-app-key': KEY } })).statusCode;

test.before(async () => {
  keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-keys-'));
  fs.writeFileSync(path.join(keyDir, 'acc_app_kehoach_key'), KEY + '\n');
  dbUrl = await freshDb('lvp_acc_quenmk');
  A = await createApp({ databaseUrl: dbUrl, allowedOrigins: ORIGIN, appKeysDir: keyDir, tokenSecret: SECRET, mailer, insecureCookie: true });
  pool = new Pool({ connectionString: dbUrl, max: 2 });
  await pool.query("UPDATE ung_dung SET trang_thai='bat', vai_tro='[{\"ma\":\"user\",\"ten\":\"NV\"}]' WHERE ma='kehoach'");
});
test.after(async () => { await pool.end(); await A.close(); fs.rmSync(keyDir, { recursive: true, force: true }); });

test('Q1. trang /quen-mk, /dat-lai-mk trả 200 + CSP; link "Quên mật khẩu?" ở 2 trang đăng nhập', async () => {
  for (const u of ['/quen-mk', '/dat-lai-mk?ma=abc', '/quen-mk.js', '/dat-lai-mk.js']) {
    const r = await A.inject({ method: 'GET', url: u });
    assert.strictEqual(r.statusCode, 200, u); assert.match(r.headers['content-security-policy'], /script-src 'self'/); assert.strictEqual(r.headers['referrer-policy'], 'no-referrer');
  }
  assert.match((await A.inject({ method: 'GET', url: '/quen-mk' })).body, /Quên mật khẩu/);
  assert.match((await A.inject({ method: 'GET', url: '/' })).body, /href="quen-mk"/);
  assert.match((await A.inject({ method: 'GET', url: '/dang-nhap?app=kehoach' })).body, /Quên mật khẩu\?/);
});

test('Q2. không lộ tài khoản: có / không có / không email / khoá / hết hạn → CÙNG phản hồi; chỉ người hợp lệ nhận mail', async () => {
  await seedUser('nv.co', 'CuMatKhau1'); await seedUser('nv.khongmail', 'CuMatKhau1', { email: '' });
  await seedUser('nv.khoa', 'CuMatKhau1', { khoa: true }); await seedUser('nv.hethan', 'CuMatKhau1', { hetHan: '2020-01-01' });
  sent = [];
  const rs = [];
  for (const t of ['nv.co', 'khong.ton.tai', 'nv.khongmail', 'nv.khoa', 'nv.hethan', 'ai@khong.co']) rs.push(await ask(t, { 'x-forwarded-for': '10.0.0.' + rs.length }));
  for (const r of rs) { assert.strictEqual(r.code, 200); assert.deepStrictEqual(r.j, { status: 'ok', message: MSG }); }
  assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].to, 'nv.co@example.com'); assert.strictEqual(sent[0].ten, 'nv.co');
  assert.match(sent[0].link, /^https:\/\/taikhoan\.lavipco\.com\/dat-lai-mk\?ma=[A-Za-z0-9_-]{43}$/);
  // mã chỉ lưu băm
  const code = codeOf(sent[0]);
  const row = (await pool.query('SELECT ma_bam, het_han - now() AS con FROM ma_dat_lai_mk')).rows;
  assert.strictEqual(row.length, 1); assert.notStrictEqual(row[0].ma_bam, code); assert.strictEqual(row[0].ma_bam, crypto.createHash('sha256').update(code).digest('hex'));
  assert.ok(row[0].con.minutes >= 29 && row[0].con.hours === undefined, 'hạn 30 phút');
  assert.strictEqual((await lastLog('nv.co')).viec, 'quen_mk_da_gui');
  assert.deepStrictEqual((await lastLog('nv.khoa')).chi_tiet, { ket_qua: 'tai_khoan_khoa' });
  assert.deepStrictEqual((await lastLog('khong.ton.tai')).chi_tiet, { ket_qua: 'khong_co_tai_khoan' });
  // tìm theo email (không phân biệt hoa thường)
  sent = []; await ask('NV.CO@EXAMPLE.COM', { 'x-forwarded-for': '10.1.1.1' });
  assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].ten, 'nv.co');
});

test('Q3. CSRF: yêu cầu/kiểm/đặt thiếu Origin hoặc Origin lạ → 403; chỉ nhận JSON', async () => {
  for (const u of ['/quen-mk/yeu-cau', '/quen-mk/kiem', '/quen-mk/dat']) {
    assert.strictEqual((await call('POST', u, { ten: 'nv.co', ma: 'x' }, { origin: '' })).code, 403, u + ' thiếu Origin');
    assert.strictEqual((await call('POST', u, { ten: 'nv.co', ma: 'x' }, { origin: 'https://evil.example' })).code, 403, u + ' Origin lạ');
  }
  const r = await A.inject({ method: 'POST', url: '/quen-mk/yeu-cau', payload: 'ten=nv.co', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' } });
  assert.ok(r.statusCode === 403 || r.statusCode === 415);
});

test('Q4. mã sai / giả / hết hạn / dùng lại bị từ chối; mã đúng → đặt MK, bỏ buộc đổi, đăng xuất mọi app, xoá đếm sai, nhật ký quen_mk', async () => {
  const id = await seedUser('nv.dat', 'CuMatKhau1', { doiMk: true, admin: true });
  await pool.query('UPDATE nguoi_dung SET buoc_doi_mk=false WHERE id=$1', [id]);
  const li = await ilogin('nv.dat', 'CuMatKhau1'); assert.strictEqual(li.code, 200);
  const tok = li.j.token; assert.strictEqual(await whoami(tok), 200);
  await pool.query('UPDATE nguoi_dung SET buoc_doi_mk=true WHERE id=$1', [id]);
  await pool.query("INSERT INTO dang_nhap_sai(khoa) VALUES ('u:nv.dat'),('u:nv.dat')");
  const ad = await call('POST', '/api/login', { username: 'nv.dat', password: 'CuMatKhau1' }); assert.strictEqual(ad.code, 200);
  sent = []; await ask('nv.dat', { 'x-forwarded-for': '10.2.0.1' });
  const code = codeOf(sent[0]);
  // sai / giả
  for (const m of ['', 'abc', 'A'.repeat(43), code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A')]) assert.strictEqual((await call('POST', '/quen-mk/kiem', { ma: m })).code, 400, 'mã giả ' + m);
  assert.strictEqual((await call('POST', '/quen-mk/dat', { ma: 'A'.repeat(43), matKhauMoi: 'MoiMoi123' })).j.status, 'invalid');
  // đúng: kiểm trả tên, không tiêu mã
  const k = await call('POST', '/quen-mk/kiem', { ma: code }); assert.strictEqual(k.code, 200); assert.strictEqual(k.j.ten, 'nv.dat');
  // chính sách mật khẩu giữ nguyên; lỗi chính sách không tiêu mã
  assert.match((await call('POST', '/quen-mk/dat', { ma: code, matKhauMoi: 'ngan1' })).j.message, /tối thiểu 8/);
  assert.match((await call('POST', '/quen-mk/dat', { ma: code, matKhauMoi: 'chiCoChuThoi' })).j.message, /chữ và số/);
  assert.match((await call('POST', '/quen-mk/dat', { ma: code, matKhauMoi: 'CuMatKhau1' })).j.message, /khác mật khẩu cũ/);
  const pb0 = (await pool.query('SELECT phien_ban FROM nguoi_dung WHERE id=$1', [id])).rows[0].phien_ban;
  const d = await call('POST', '/quen-mk/dat', { ma: code, matKhauMoi: 'MatKhauMoi9' });
  assert.strictEqual(d.code, 200, JSON.stringify(d.j));
  const u = (await pool.query('SELECT * FROM nguoi_dung WHERE id=$1', [id])).rows[0];
  assert.strictEqual(u.buoc_doi_mk, false); assert.strictEqual(u.phien_ban, pb0 + 1); assert.ok(acc.verifyPassword('MatKhauMoi9', u.mat_khau_bam));
  assert.strictEqual(await whoami(tok), 401, 'token app cũ bị thu hồi');
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM phien_quan_tri WHERE nguoi_dung_id=$1', [id])).rows[0].n, 0, 'phiên quản trị bị xoá');
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM dang_nhap_sai WHERE khoa='u:nv.dat'")).rows[0].n, 0);
  assert.strictEqual((await lastLog('nv.dat')).viec, 'quen_mk');
  assert.ok(!JSON.stringify((await pool.query("SELECT chi_tiet FROM nhat_ky")).rows).includes('MatKhauMoi9'));
  assert.strictEqual((await ilogin('nv.dat', 'MatKhauMoi9')).code, 200);
  // dùng lại → từ chối
  assert.strictEqual((await call('POST', '/quen-mk/dat', { ma: code, matKhauMoi: 'KhacNua123' })).code, 400);
  assert.strictEqual((await call('POST', '/quen-mk/kiem', { ma: code })).code, 400);
  // hết hạn
  sent = []; await ask('nv.dat', { 'x-forwarded-for': '10.2.0.2' }); const c2 = codeOf(sent[0]);
  await pool.query("UPDATE ma_dat_lai_mk SET het_han = now() - interval '1 second'");
  assert.strictEqual((await call('POST', '/quen-mk/dat', { ma: c2, matKhauMoi: 'KhacNua123' })).code, 400, 'hết hạn');
});

test('Q5. mã cũ vô hiệu khi đổi MK / khoá; tài khoản khoá không đặt lại được', async () => {
  const id = await seedUser('nv.pb', 'CuMatKhau1');
  sent = []; await ask('nv.pb', { 'x-forwarded-for': '10.3.0.1' }); const c1 = codeOf(sent[0]);
  await pool.query('UPDATE nguoi_dung SET phien_ban=phien_ban+1 WHERE id=$1', [id]);   // vd đổi MK ở app khác
  assert.strictEqual((await call('POST', '/quen-mk/kiem', { ma: c1 })).code, 400, 'phien_ban đổi');
  sent = []; await ask('nv.pb', { 'x-forwarded-for': '10.3.0.2' }); const c2 = codeOf(sent[0]);
  await pool.query("UPDATE nguoi_dung SET trang_thai='khoa' WHERE id=$1", [id]);         // khoá (kể cả không tăng phiên)
  assert.strictEqual((await call('POST', '/quen-mk/dat', { ma: c2, matKhauMoi: 'MatKhauMoi9' })).code, 400, 'tài khoản khoá');
  assert.ok(acc.verifyPassword('CuMatKhau1', (await pool.query('SELECT mat_khau_bam FROM nguoi_dung WHERE id=$1', [id])).rows[0].mat_khau_bam));
});

test('Q6. giới hạn tần suất: 3/giờ/tài khoản, 20/giờ/IP — phản hồi vẫn như nhau', async () => {
  await seedUser('nv.gioihan', 'CuMatKhau1');
  sent = [];
  for (let i = 0; i < 5; i++) { const r = await ask('nv.gioihan', { 'x-forwarded-for': '10.4.0.' + i }); assert.deepStrictEqual(r.j, { status: 'ok', message: MSG }); }
  assert.strictEqual(sent.length, 3, '3 thư/giờ/tài khoản');
  assert.strictEqual((await lastLog('nv.gioihan')).viec, 'quen_mk_bi_chan');
  sent = [];
  for (let i = 0; i < 20; i++) await ask('khong.co.' + i, { 'x-forwarded-for': '10.9.9.9' });
  await seedUser('nv.ip', 'CuMatKhau1');
  const r = await ask('nv.ip', { 'x-forwarded-for': '10.9.9.9' });
  assert.deepStrictEqual(r.j, { status: 'ok', message: MSG }); assert.strictEqual(sent.length, 0, 'IP vượt 20/giờ → không gửi');
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM nhat_ky WHERE viec='quen_mk_bi_chan' AND ip='10.9.9.9'")).rows[0].n, 1);
  // mã sai lặp lại từ 1 IP → 429
  let last;
  for (let i = 0; i < 31; i++) last = await call('POST', '/quen-mk/kiem', { ma: 'Z'.repeat(43) }, { 'x-forwarded-for': '10.8.8.8' });
  assert.strictEqual(last.code, 429);
});

test('Q7. chưa cấu hình SMTP: vẫn cùng thông báo, nhật ký quen_mk_chua_gui, không để mã treo; trang quản trị biết để cảnh báo', async () => {
  await seedUser('nv.chuacauhinh', 'CuMatKhau1'); await seedUser('qt.mail', 'QuanTri123', { admin: true });
  mailMode = 'chua_cau_hinh'; sent = [];
  try {
    const r = await ask('nv.chuacauhinh', { 'x-forwarded-for': '10.5.0.1' });
    assert.deepStrictEqual(r.j, { status: 'ok', message: MSG });
    assert.strictEqual((await lastLog('nv.chuacauhinh')).viec, 'quen_mk_chua_gui');
    assert.strictEqual((await pool.query("SELECT count(*)::int n FROM ma_dat_lai_mk m JOIN nguoi_dung n ON n.id=m.nguoi_dung_id WHERE n.ten_dang_nhap='nv.chuacauhinh'")).rows[0].n, 0);
    const lg = await call('POST', '/api/login', { username: 'qt.mail', password: 'QuanTri123' });
    const ms = await call('GET', '/api/mail-status', null, { cookie: String(lg.r.headers['set-cookie']).split(';')[0] });
    assert.strictEqual(ms.code, 200); assert.strictEqual(ms.j.cau_hinh, false);
    assert.strictEqual((await call('GET', '/api/mail-status')).code, 401, 'cần đăng nhập quản trị');
  } finally { mailMode = 'ok'; }
});

test('Q8. acc-mailer: cần khoá; chỉ nhận đúng mẫu thư; chưa cấu hình → 503 chua_cau_hinh; gửi qua Gmail 465', async () => {
  const out = [];
  const M = createMailer({ key: 'k-mailer', smtpUser: 'gui@gmail.com', smtpPass: 'abcd efgh ijkl mnop', transport: { sendMail: async m => { out.push(m); } } });
  const p = (u, b, k = 'k-mailer') => M.inject({ method: 'POST', url: u, payload: JSON.stringify(b), headers: { 'content-type': 'application/json', 'x-mailer-key': k } });
  const good = { to: 'nv@example.com', ten: 'nv.co', ho_ten: 'Nguyễn Văn A', link: 'https://taikhoan.lavipco.com/dat-lai-mk?ma=' + 'a'.repeat(43) };
  assert.strictEqual((await p('/gui', good, 'sai')).statusCode, 401);
  for (const bad of [{ ...good, link: 'https://evil.example/dat-lai-mk?ma=' + 'a'.repeat(43) }, { ...good, to: 'a@b.c, x@y.z' }, { ...good, link: good.link + '&x=1' }, { ...good, ten: 'có dấu' }])
    assert.strictEqual((await p('/gui', bad)).statusCode, 400, JSON.stringify(bad));
  const r = await p('/gui', good); assert.strictEqual(r.statusCode, 200, r.body);
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0].to, 'nv@example.com'); assert.match(out[0].text, /30 phút/); assert.ok(out[0].text.includes(good.link));
  assert.match(out[0].subject, /Đặt lại mật khẩu/);
  const st = await M.inject({ method: 'GET', url: '/status', headers: { 'x-mailer-key': 'k-mailer' } }); assert.strictEqual(JSON.parse(st.body).cau_hinh, true);
  const M2 = createMailer({ key: 'k-mailer', smtpUser: '', smtpPass: '' });
  const r2 = await M2.inject({ method: 'POST', url: '/gui', payload: JSON.stringify(good), headers: { 'content-type': 'application/json', 'x-mailer-key': 'k-mailer' } });
  assert.strictEqual(r2.statusCode, 503); assert.strictEqual(JSON.parse(r2.body).status, 'chua_cau_hinh');
  await M.close(); await M2.close();
});

test('Q9. lệnh khôi phục accounts-reset: MK tạm vào tệp 600 (không in), buộc đổi, tăng phiên, mở đếm sai, nhật ký "hệ thống (lệnh)"', async () => {
  assert.deepStrictEqual(parseArgs(['--user', 'a', '--out', '/tmp/x']), { user: 'a', out: '/tmp/x' });
  assert.throws(() => parseArgs(['--user']), /Thiếu giá trị/); assert.throws(() => parseArgs(['--xoa']), /Tham số lạ/);
  const id = await seedUser('nv.lenh', 'CuMatKhau1', { khoa: false });
  const li = await ilogin('nv.lenh', 'CuMatKhau1'); const tok = li.j.token;
  await pool.query("INSERT INTO dang_nhap_sai(khoa) VALUES ('u:nv.lenh')");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-reset-')), out = path.join(dir, 'mk.txt');
  const logs = []; const orig = console.log; console.log = (...a) => logs.push(a.join(' '));
  try { await resetUser({ databaseUrl: dbUrl, user: 'NV.LENH', out }); } finally { console.log = orig; }
  assert.strictEqual(fs.statSync(out).mode & 0o777, 0o600);
  const pw = /Mật khẩu tạm: (\S+)/.exec(fs.readFileSync(out, 'utf8'))[1];
  assert.strictEqual(acc.checkPolicy(pw), null); assert.ok(!logs.join('').includes(pw));
  const u = (await pool.query('SELECT * FROM nguoi_dung WHERE id=$1', [id])).rows[0];
  assert.ok(acc.verifyPassword(pw, u.mat_khau_bam)); assert.strictEqual(u.buoc_doi_mk, true);
  assert.strictEqual(await whoami(tok), 401);
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM dang_nhap_sai WHERE khoa='u:nv.lenh'")).rows[0].n, 0);
  const lg = await lastLog('nv.lenh'); assert.strictEqual(lg.viec, 'dat_lai_mk'); assert.strictEqual(lg.ai, 'hệ thống (lệnh)');
  assert.ok(!JSON.stringify(lg.chi_tiet).includes(pw));
  // không ghi đè tệp; tài khoản không có → lỗi, không tạo tệp
  await assert.rejects(resetUser({ databaseUrl: dbUrl, user: 'nv.lenh', out }), /đã có/);
  const out2 = path.join(dir, 'mk2.txt');
  await assert.rejects(resetUser({ databaseUrl: dbUrl, user: 'khong.co', out: out2 }), /Không có tài khoản/);
  assert.ok(!fs.existsSync(out2));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Q10. accounts-admin → acc-mailer qua mạng nội bộ (httpMailer + khoá) gửi được thư thật đúng mẫu', async () => {
  const { httpMailer } = require('../accounts-admin/quen-mk');
  const out = [];
  const M = createMailer({ key: 'k-noi-bo', smtpUser: 'gui@gmail.com', smtpPass: 'x', transport: { sendMail: async m => { out.push(m); } } });
  const f = async (u, o = {}) => { const r = await M.inject({ method: o.method || 'GET', url: new URL(u).pathname, payload: o.body, headers: o.headers }); return new Response(r.body, { status: r.statusCode }); };
  const hm = httpMailer({ acc, mailerUrl: 'http://acc-mailer:3102', mailerKey: 'k-noi-bo', fetch: f });
  assert.deepStrictEqual(await hm.status(), { cau_hinh: true, lien_lac: true });
  assert.strictEqual((await hm.send({ to: 'a@example.com', ten: 'nv.co', ho_ten: '', link: 'https://taikhoan.lavipco.com/dat-lai-mk?ma=' + 'b'.repeat(43) })).status, 'ok');
  assert.strictEqual(out.length, 1);
  const hmSai = httpMailer({ acc, mailerUrl: 'http://acc-mailer:3102', mailerKey: 'sai', fetch: f });
  assert.strictEqual((await hmSai.status()).cau_hinh, false);
  const hmChet = httpMailer({ acc, mailerUrl: 'http://acc-mailer:3102', mailerKey: 'k', fetch: async () => { throw new Error('ECONNREFUSED'); } });
  assert.strictEqual((await hmChet.send({})).status, 'khong_lien_lac');
  await M.close();
});
