// App quản trị tài khoản: bảo mật (401, người thường, CSRF, Origin, dò mật khẩu, không lộ băm) + tạo/sửa/khoá/đặt lại/quyền/nhật ký/Excel.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Pool } = require('pg');
const acc = require('../accounts/lib');
const { freshDb } = require('./helpers');
const { createApp } = require('../accounts-admin/main');

const ORIGIN = 'https://taikhoan.lavipco.com';
let A, url, pool, ck = '', csrf = '';
const META = { roles: [{ ma: 'admin', ten: 'Quản trị' }, { ma: 'user', ten: 'Khảo sát viên' }], groups: [{ ma: 'G2', ten: 'Gói 2' }], diaBan: ['Hung', 'Quan1'] };
process.env.ACCOUNTS_META_KEY = 'k-meta-admin';
// ls-api giả: danh mục chỉ trả khi có khoá chỉ đọc riêng (x-meta-key), không nhận khoá job sheet-import
let lsBusy = false;
process.env.META_TIMEOUT_MS = '1500';
// lsBusy: ls-api treo (không trả lời tới khi hết thời gian chờ)
const fakeFetch = async (u, o = {}) => lsBusy ? new Promise((_, rej) => o.signal && o.signal.addEventListener('abort', () => rej(new Error('timeout')))) : /khaosat-meta/.test(u) && (o.headers || {})['x-meta-key'] === 'k-meta-admin'
  ? new Response(JSON.stringify(META), { headers: { 'content-type': 'application/json' } }) : new Response('{"status":"forbidden"}', { status: 403 });
const call = async (method, u, body, h = {}) => {
  const r = await A.inject({ method, url: u, payload: body ? JSON.stringify(body) : undefined, headers: Object.assign({ 'content-type': 'application/json', origin: ORIGIN, cookie: ck, 'x-csrf-token': csrf }, h) });
  let j = null; try { j = JSON.parse(r.body); } catch (e) { /* */ }
  return { code: r.statusCode, j, r };
};
async function seed(user, pw, admin) {
  const id = crypto.randomUUID();
  await pool.query("INSERT INTO nguoi_dung(id, ten_dang_nhap, mat_khau_bam, buoc_doi_mk) VALUES ($1,$2,$3,false)", [id, user, acc.hashPassword(pw)]);
  if (admin) await pool.query("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'taikhoan','quan_tri')", [id]);
  return id;
}
async function login(u, p, h) { const r = await call('POST', '/api/login', { username: u, password: p }, h); const sc = r.r.headers['set-cookie']; if (sc) ck = String(sc).split(';')[0]; if (r.j && r.j.csrf) csrf = r.j.csrf; return r; }

test.before(async () => {
  url = await freshDb('lvp_acc_admin');
  A = await createApp({ databaseUrl: url, fetch: fakeFetch, lsApiUrl: 'http://ls-api:3000', allowedOrigins: ORIGIN });
  pool = new Pool({ connectionString: url, max: 2 });
  await seed('quantri', 'QuanTri123', true); await seed('nguoithuong', 'Thuong1234', false);
});
test.after(async () => { await pool.end(); await A.close(); });

test('B1. không đăng nhập → 401 ở mọi /api; trang tĩnh có CSP', async () => {
  for (const [m, u] of [['GET', '/api/users'], ['GET', '/api/me'], ['POST', '/api/users'], ['GET', '/api/export.xlsx'], ['GET', '/api/log']]) assert.strictEqual((await call(m, u, m === 'POST' ? {} : undefined)).code, 401, u);
  const p = await A.inject({ method: 'GET', url: '/' });
  assert.match(p.body, /Quản trị tài khoản/); assert.match(p.headers['content-security-policy'], /default-src 'self'/);
});

test('B2. người thường (không quyền quản trị) không đăng nhập được', async () => {
  const r = await login('nguoithuong', 'Thuong1234');
  assert.strictEqual(r.code, 401); assert.ok(!r.r.headers['set-cookie']);
});

test('B3. dò mật khẩu: 5 lần sai → chặn 429, kể cả mật khẩu đúng', async () => {
  await seed('qt.do', 'DoMatKhau1', true);
  for (let i = 0; i < 5; i++) assert.strictEqual((await login('qt.do', 'sai' + i)).code, 401);
  assert.strictEqual((await login('qt.do', 'DoMatKhau1')).code, 429);
  const log = (await pool.query("SELECT viec FROM nhat_ky WHERE doi_tuong='qt.do'")).rows.map(x => x.viec);
  assert.ok(log.filter(x => x === 'dang_nhap_sai').length === 5 && log.includes('dang_nhap_bi_chan'));
});

test('B4. đăng nhập quản trị: cookie HttpOnly+Secure+SameSite=Strict; CSRF + Origin bắt buộc cho lệnh ghi', async () => {
  const r = await login('quantri', 'QuanTri123');
  assert.strictEqual(r.code, 200, JSON.stringify(r.j));
  const sc = String(r.r.headers['set-cookie']);
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'x1' }, { 'x-csrf-token': '' })).code, 403, 'thiếu CSRF');
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'x1' }, { 'x-csrf-token': 'sai'.repeat(11) })).code, 403, 'sai CSRF');
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'x1' }, { origin: 'https://evil.example' })).code, 403, 'Origin lạ');
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'x1' }, { origin: '' })).code, 403, 'thiếu Origin');
  assert.strictEqual((await call('GET', '/api/users')).code, 200);
});

test('B5. tạo người dùng + quyền khaosat → mật khẩu tạm 1 lần, buộc đổi; không trả băm; kiểm danh mục', async () => {
  const bad = await call('POST', '/api/users', { ten_dang_nhap: 'kt.ks', quyen: [{ ung_dung: 'khaosat', vai_tro: 'khong_co' }] });
  assert.strictEqual(bad.code, 400); assert.match(bad.j.message, /Vai trò khaosat không có/);
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'kt.ks', quyen: [{ ung_dung: 'khaosat', vai_tro: 'user', vung: 'Hung,XYZ' }] })).j.message, 'Địa bàn không có: XYZ');
  const r = await call('POST', '/api/users', { ten_dang_nhap: 'kt.ks', ho_ten: 'Kiểm thử', email: 'kt@example.com', quyen: [{ ung_dung: 'khaosat', vai_tro: 'user', nhom: 'G2', vung: 'Hung' }] });
  assert.strictEqual(r.code, 200, JSON.stringify(r.j));
  assert.ok(acc.checkPolicy(r.j.mat_khau_tam) === null);
  assert.ok(!JSON.stringify(r.j.user).includes('pbkdf2'));
  const db = (await pool.query("SELECT buoc_doi_mk, mat_khau_bam FROM nguoi_dung WHERE ten_dang_nhap='kt.ks'")).rows[0];
  assert.strictEqual(db.buoc_doi_mk, true); assert.ok(acc.verifyPassword(r.j.mat_khau_tam, db.mat_khau_bam));
  const tk = await acc.tkRows(pool);
  const row = tk.find(x => x[0] === 'kt.ks'); assert.deepStrictEqual([row[3], row[4], row[5], row[11]], ['user', 'Hung', 'G2', '1']);
  const list = await call('GET', '/api/users?q=kiểm');
  assert.ok(list.j.users.some(u => u.ten_dang_nhap === 'kt.ks')); assert.ok(!JSON.stringify(list.j).includes('pbkdf2') && !JSON.stringify(list.j).includes('mat_khau'));
  assert.strictEqual((await call('POST', '/api/users', { ten_dang_nhap: 'KT.KS' })).code, 409, 'tên trùng không phân biệt hoa thường');
});

test('B6. sửa, khoá (phiên tăng), mở khoá, đặt lại mật khẩu, gán/bỏ quyền, nhật ký không lộ mật khẩu, Excel', async () => {
  const u = (await call('GET', '/api/users?q=kt.ks')).j.users[0];
  assert.strictEqual((await call('PUT', '/api/users/' + u.id, { don_vi: 'CSKVTT', so_dien_thoai: '0909 123 456' })).j.user.don_vi, 'CSKVTT');
  assert.strictEqual((await call('PUT', '/api/users/' + u.id, { email: 'không-phải-email' })).code, 400);
  const v0 = (await pool.query('SELECT phien_ban FROM nguoi_dung WHERE id=$1', [u.id])).rows[0].phien_ban;
  const lk = await call('POST', `/api/users/${u.id}/lock`, { ly_do: 'thử' }); assert.strictEqual(lk.code, 200, JSON.stringify(lk.j)); assert.strictEqual(lk.j.user.trang_thai, 'khoa');
  assert.ok((await pool.query('SELECT phien_ban FROM nguoi_dung WHERE id=$1', [u.id])).rows[0].phien_ban > v0);
  assert.strictEqual((await call('POST', `/api/users/${u.id}/unlock`)).j.user.trang_thai, 'hoat_dong');
  const rs = await call('POST', `/api/users/${u.id}/reset-password`);
  assert.ok(acc.verifyPassword(rs.j.mat_khau_tam, (await pool.query('SELECT mat_khau_bam FROM nguoi_dung WHERE id=$1', [u.id])).rows[0].mat_khau_bam));
  assert.strictEqual((await call('PUT', `/api/users/${u.id}/apps/khaosat`, { vai_tro: 'admin', vung: '*' })).j.user.quyen[0].vai_tro, 'admin');
  assert.strictEqual((await call('DELETE', `/api/users/${u.id}/apps/khaosat`)).j.user.quyen.length, 0);
  const log = (await call('GET', '/api/log?doiTuong=kt.ks')).j.items;
  assert.deepStrictEqual([...new Set(log.map(x => x.viec))].sort(), ['bo_quyen', 'dat_lai_mk', 'gan_quyen', 'khoa', 'mo_khoa', 'sua', 'tao'].sort());
  assert.ok(!JSON.stringify(log).includes(rs.j.mat_khau_tam) && !/pbkdf2/.test(JSON.stringify(log)));
  const x = await A.inject({ method: 'GET', url: '/api/export.xlsx', headers: { cookie: ck } });
  assert.strictEqual(x.statusCode, 200); assert.match(x.headers['content-type'], /spreadsheetml/); assert.strictEqual(x.rawPayload.slice(0, 2).toString(), 'PK');
  assert.strictEqual((await call('DELETE', '/api/users/' + u.id)).code, 200);
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM nguoi_dung WHERE ten_dang_nhap='kt.ks'")).rows[0].n, 0);
});

test('B7. không tự khoá/xoá mình; không bỏ quản trị viên cuối; quản trị buộc đổi MK chỉ được đổi MK', async () => {
  const me = (await call('GET', '/api/me')).j.user;
  assert.strictEqual((await call('POST', `/api/users/${me.id}/lock`)).code, 400);
  assert.strictEqual((await call('DELETE', `/api/users/${me.id}`)).code, 400);
  await pool.query("UPDATE nguoi_dung SET trang_thai='khoa' WHERE ten_dang_nhap='qt.do'");
  assert.strictEqual((await call('DELETE', `/api/users/${me.id}/apps/taikhoan`)).code, 400);
  // admin mới với mật khẩu tạm
  const r = await call('POST', '/api/users', { ten_dang_nhap: 'qt.moi', quyen: [{ ung_dung: 'taikhoan', vai_tro: 'quan_tri' }] });
  const save = [ck, csrf]; ck = ''; csrf = '';
  assert.strictEqual((await login('qt.moi', r.j.mat_khau_tam)).code, 200);
  assert.strictEqual((await call('GET', '/api/users')).code, 403, 'chưa đổi MK tạm → chặn');
  assert.strictEqual((await call('POST', '/api/me/password', { current: r.j.mat_khau_tam, newPassword: 'ngan' })).code, 400);
  assert.strictEqual((await call('POST', '/api/me/password', { current: r.j.mat_khau_tam, newPassword: 'MoiDayDu99' })).code, 200);
  assert.strictEqual((await call('GET', '/api/users')).code, 200);
  assert.strictEqual((await call('POST', '/api/logout')).code, 200);
  assert.strictEqual((await call('GET', '/api/users')).code, 401, 'đăng xuất → phiên hết');
  [ck, csrf] = save;
  // bị khoá → phiên quản trị mất ngay
  const qm = (await call('GET', '/api/users?q=qt.moi')).j.users[0];
  assert.strictEqual((await call('POST', `/api/users/${qm.id}/lock`)).code, 200);
  ck = ''; csrf = '';
  assert.strictEqual((await login('qt.moi', 'MoiDayDu99')).code, 401);
});

test('B8. chặn dò lưu bền (khởi động lại vẫn chặn); ngưỡng IP 100 (văn phòng chung IP); tìm kiếm không coi % _ là ký tự đại diện', async () => {
  const A2 = await createApp({ databaseUrl: url, fetch: fakeFetch, allowedOrigins: ORIGIN });   // "khởi động lại"
  const r = await A2.inject({ method: 'POST', url: '/api/login', payload: JSON.stringify({ username: 'qt.do', password: 'DoMatKhau1' }), headers: { 'content-type': 'application/json', origin: ORIGIN } });
  assert.strictEqual(r.statusCode, 429, 'bộ đếm qt.do còn sau khởi động lại');
  await A2.close();
  for (let i = 0; i < 25; i++) assert.strictEqual((await login('khac' + i, 'sai')).code, 401);
  assert.strictEqual((await login('quantri', 'QuanTri123')).code, 200, '25 lần sai của người khác cùng IP không chặn cả văn phòng');
  await seed('co_gach', 'CoGach1234', false);
  const all = (await call('GET', '/api/users?q=_')).j.users.map(x => x.ten_dang_nhap);
  assert.deepStrictEqual(all, ['co_gach'], JSON.stringify(all));
  assert.strictEqual((await call('GET', '/api/users?q=%25')).j.users.length, 0);
  assert.ok((await pool.query("SELECT count(*)::int n FROM dang_nhap_sai")).rows[0].n > 0);
});

test('B9. ls-api bận (job nhập Sheet) → vẫn có danh mục khaosat từ bản tốt gần nhất', async () => {
  lsBusy = true;
  try {
    await pool.query("UPDATE danh_muc_tam SET luc = now() - interval '2 minutes'");   // cũ → làm mới nền
    const t0 = Date.now();
    const a = (await call('GET', '/api/apps')).j.apps.find(x => x.ma === 'khaosat');
    assert.ok(Date.now() - t0 < 1000, 'có bản lưu → trả ngay, không chờ ls-api (' + (Date.now() - t0) + ' ms)');
    assert.ok(a.meta && a.meta.roles.some(r => r.ma === 'admin') && a.meta.diaBan.includes('Hung'), JSON.stringify(a));
  } finally { lsBusy = false; }
});
