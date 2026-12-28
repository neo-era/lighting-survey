// taikhoan cấp tài khoản cho mọi app: danh mục app, quyền theo từng app, API đăng nhập nội bộ (khoá riêng từng app, token
// không dùng chéo app, thu hồi khi khoá), trang đăng nhập chung (mã một lần, chặn quay_ve lạ).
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

const ORIGIN = 'https://taikhoan.lavipco.com';
const KEYS = { kehoach: 'k-kehoach-' + 'x'.repeat(40), chamcong: 'k-chamcong-' + 'y'.repeat(40), khaosat: 'k-khaosat-' + 'z'.repeat(40) };
let A, pool, ck = '', csrf = '', keyDir;
const SECRET = 'bi-mat-ky-token-thu-' + 'q'.repeat(30);
const META = { roles: [{ ma: 'admin', ten: 'Quản trị' }, { ma: 'user', ten: 'Khảo sát viên' }], groups: [{ ma: 'G2', ten: 'Gói 2' }], diaBan: ['Hung', 'Quan1'] };
process.env.ACCOUNTS_META_KEY = 'k-meta-sso';
const fakeFetch = async (u, o = {}) => /khaosat-meta/.test(u) && (o.headers || {})['x-meta-key'] === 'k-meta-sso'
  ? new Response(JSON.stringify(META), { headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 403 });
const call = async (method, u, body, h = {}) => {
  const r = await A.inject({ method, url: u, payload: body ? JSON.stringify(body) : undefined, headers: Object.assign({ 'content-type': 'application/json', origin: ORIGIN, cookie: ck, 'x-csrf-token': csrf }, h) });
  let j = null; try { j = JSON.parse(r.body); } catch (e) { /* */ }
  return { code: r.statusCode, j, r };
};
const icall = async (u, body, key) => {
  const r = await A.internal.inject({ method: 'POST', url: u, payload: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-app-key': key === undefined ? KEYS[body.app] : key } });
  let j = null; try { j = JSON.parse(r.body); } catch (e) { /* */ }
  return { code: r.statusCode, j };
};
const iLogin = (app, ten, matKhau, extra) => icall('/internal/auth/login', { app, ten, matKhau, ...(extra || {}) });
async function seedUser(user, pw, quyen, opt = {}) {
  const id = crypto.randomUUID();
  await pool.query('INSERT INTO nguoi_dung(id, ten_dang_nhap, mat_khau_bam, buoc_doi_mk) VALUES ($1,$2,$3,$4)', [id, user, acc.hashPassword(pw), !!opt.doiMk]);
  for (const [app, vai, vung] of quyen) await pool.query('INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, vung) VALUES ($1,$2,$3,$4)', [id, app, vai, vung || '']);
  return id;
}

test.before(async () => {
  keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-keys-'));
  for (const [k, v] of Object.entries(KEYS)) fs.writeFileSync(path.join(keyDir, 'acc_app_' + k + '_key'), v + '\n');
  const url = await freshDb('lvp_acc_sso');
  A = await createApp({ databaseUrl: url, fetch: fakeFetch, allowedOrigins: ORIGIN, appKeysDir: keyDir, tokenSecret: SECRET });
  pool = new Pool({ connectionString: url, max: 2 });
  await seedUser('qt.he.thong', 'QuanTri123', [['taikhoan', 'quan_tri']]);
  const r = await call('POST', '/api/login', { username: 'qt.he.thong', password: 'QuanTri123' });
  ck = String(r.r.headers['set-cookie']).split(';')[0]; csrf = r.j.csrf;
});
test.after(async () => { await pool.end(); await A.close(); fs.rmSync(keyDir, { recursive: true, force: true }); });

test('C1. danh mục app: khaosat, taikhoan, kehoach + chamcong đăng ký sẵn "chưa nối"; sửa/thêm app; kiểm hợp lệ', async () => {
  const apps = (await call('GET', '/api/apps')).j.apps, by = m => apps.find(a => a.ma === m);
  assert.deepStrictEqual(apps.map(a => a.ma).sort(), ['chamcong', 'kehoach', 'khaosat', 'taikhoan']);
  assert.strictEqual(by('kehoach').trang_thai, 'chua_noi'); assert.strictEqual(by('chamcong').trang_thai, 'chua_noi');
  assert.ok(by('chamcong').meta.roles.some(r => r.ma === 'TruongDonVi'));
  assert.strictEqual(by('khaosat').nguon_danh_muc, 'ls-api'); assert.ok(by('khaosat').meta.diaBan.includes('Hung'), 'khaosat lấy danh mục từ ls-api');
  assert.strictEqual(by('kehoach').co_khoa, true); assert.strictEqual(by('taikhoan').co_khoa, false);
  // sửa kehoach: vai trò + địa bàn tĩnh
  const p = await call('PUT', '/api/apps/kehoach', { vai_tro: [{ ma: 'admin', ten: 'Quản trị', quan_tri: true }, { ma: 'khao_sat', ten: 'Khảo sát viên' }], dung_vung: true, vung: ['Q1', 'Q3'] });
  assert.strictEqual(p.code, 200, JSON.stringify(p.j));
  // chặn: sửa danh mục khaosat ở đây, đổi vai trò taikhoan, tắt taikhoan, URL quay về http/có ?, mã app sai, thiếu CSRF
  assert.strictEqual((await call('PUT', '/api/apps/khaosat', { vai_tro: [{ ma: 'x' }] })).code, 400);
  assert.strictEqual((await call('PUT', '/api/apps/taikhoan', { trang_thai: 'tat' })).code, 400);
  assert.strictEqual((await call('PUT', '/api/apps/kehoach', { quay_ve: ['http://kehoach.lavipco.com/'] })).code, 400);
  assert.strictEqual((await call('PUT', '/api/apps/kehoach', { quay_ve: ['https://kehoach.lavipco.com/?x=1'] })).code, 400);
  assert.strictEqual((await call('POST', '/api/apps', { ma: 'Sai-Ma', ten: 'x' })).code, 400);
  assert.strictEqual((await call('PUT', '/api/apps/kehoach', { ten: 'x' }, { 'x-csrf-token': '' })).code, 403);
  const n = await call('POST', '/api/apps', { ma: 'qlhh', ten: 'Quản lý hàng hoá', dia_chi: 'https://qlhh.lavipco.com/abc', vai_tro: [{ ma: 'xem', ten: 'Xem' }] });
  assert.strictEqual(n.code, 200, JSON.stringify(n.j)); assert.strictEqual(n.j.app.dia_chi, 'https://qlhh.lavipco.com'); assert.strictEqual(n.j.app.trang_thai, 'chua_noi');
  assert.deepStrictEqual(n.j.app.quay_ve, ['https://qlhh.lavipco.com/']);
  const log = (await pool.query("SELECT viec, chi_tiet->>'ung_dung' ud FROM nhat_ky WHERE viec IN ('sua_app','tao_app')")).rows;
  assert.ok(log.some(x => x.viec === 'tao_app' && x.ud === 'qlhh') && log.some(x => x.viec === 'sua_app' && x.ud === 'kehoach'), 'nhật ký ghi rõ app');
});

test('C2. quyền theo từng app: kiểm theo danh mục app; lọc người dùng theo app; Excel có cột từng app; nhật ký ghi app', async () => {
  const c = await call('POST', '/api/users', { ten_dang_nhap: 'nv.a', quyen: [{ ung_dung: 'khaosat', vai_tro: 'user', vung: 'Hung' }, { ung_dung: 'kehoach', vai_tro: 'khao_sat', vung: 'Q1' }] });
  assert.strictEqual(c.code, 200, JSON.stringify(c.j));
  const id = c.j.user.id;
  assert.strictEqual((await call('PUT', `/api/users/${id}/apps/kehoach`, { vai_tro: 'khong_co' })).code, 400, 'vai trò ngoài danh mục app');
  assert.strictEqual((await call('PUT', `/api/users/${id}/apps/kehoach`, { vai_tro: 'admin', vung: 'Hung' })).code, 400, 'địa bàn của app khác');
  assert.strictEqual((await call('PUT', `/api/users/${id}/apps/chamcong`, { vai_tro: 'NhanVien', vung: 'Q1' })).code, 400, 'chamcong không dùng địa bàn');
  assert.strictEqual((await call('PUT', `/api/users/${id}/apps/chamcong`, { vai_tro: 'NhanVien' })).code, 200, 'giữ đúng hoa/thường mã vai trò chamcong');
  await call('POST', '/api/users', { ten_dang_nhap: 'nv.b', quyen: [{ ung_dung: 'khaosat', vai_tro: 'user' }] });
  await call('POST', '/api/users', { ten_dang_nhap: 'nv.trong' });
  const names = async app => (await call('GET', '/api/users?app=' + app)).j.users.map(x => x.ten_dang_nhap).sort();
  assert.deepStrictEqual(await names('kehoach'), ['nv.a']);
  assert.deepStrictEqual(await names('chamcong'), ['nv.a']);
  assert.deepStrictEqual(await names('khaosat'), ['nv.a', 'nv.b']);
  assert.deepStrictEqual(await names('-'), ['nv.trong']);
  const x = await A.inject({ method: 'GET', url: '/api/export.xlsx', headers: { cookie: ck } });
  const ExcelJS = require('exceljs'); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.rawPayload);
  const ws = wb.worksheets[0], head = ws.getRow(1).values.slice(1);
  for (const m of ['taikhoan', 'chamcong', 'kehoach', 'khaosat', 'qlhh']) assert.ok(head.includes('Quyền ' + m), 'cột Quyền ' + m);
  const rowA = ws.getRows(2, ws.rowCount - 1).find(r => r.getCell(1).value === 'nv.a');
  assert.strictEqual(rowA.getCell(head.indexOf('Quyền kehoach') + 1).value, 'khao_sat / địa bàn Q1');
  assert.strictEqual(rowA.getCell(head.indexOf('Quyền chamcong') + 1).value, 'NhanVien');
  const lg = (await pool.query("SELECT chi_tiet->>'ung_dung' ud FROM nhat_ky WHERE viec='gan_quyen' AND doi_tuong='nv.a'")).rows.map(r => r.ud);
  assert.ok(lg.includes('chamcong'));
});

test('C3. API nội bộ: khoá app sai / app chưa bật / người không có quyền app → từ chối; đăng nhập trả vai trò–địa bàn của app', async () => {
  await seedUser('kh.user', 'KeHoach123', [['kehoach', 'khao_sat', 'Q1,Q3'], ['khaosat', 'user', 'Hung']]);
  await seedUser('chi.cc', 'ChamCong123', [['chamcong', 'NhanVien']]);
  // kehoach đang "chưa nối" → từ chối dù đúng khoá
  let r = await iLogin('kehoach', 'kh.user', 'KeHoach123'); assert.strictEqual(r.code, 403); assert.strictEqual(r.j.status, 'app_disabled');
  await call('PUT', '/api/apps/kehoach', { trang_thai: 'bat' }); await call('PUT', '/api/apps/chamcong', { trang_thai: 'bat' });
  assert.strictEqual((await iLogin('kehoach', 'kh.user', 'KeHoach123', {})).code, 200);
  assert.strictEqual((await icall('/internal/auth/login', { app: 'kehoach', ten: 'kh.user', matKhau: 'KeHoach123' }, KEYS.chamcong)).code, 401, 'khoá của app khác');
  assert.strictEqual((await icall('/internal/auth/login', { app: 'kehoach', ten: 'kh.user', matKhau: 'KeHoach123' }, '')).code, 401, 'thiếu khoá');
  assert.strictEqual((await icall('/internal/auth/login', { app: 'taikhoan', ten: 'qt.he.thong', matKhau: 'QuanTri123' }, 'x')).code, 401, 'taikhoan không có khoá API');
  assert.strictEqual((await icall('/internal/auth/login', { app: '../x', ten: 'a', matKhau: 'b' }, 'x')).code, 401);
  // đúng MK nhưng không có quyền kehoach → trả Y HỆT sai MK (không lộ MK đúng), vẫn ghi nhật ký lý do
  r = await iLogin('kehoach', 'chi.cc', 'ChamCong123'); const rSai = await iLogin('kehoach', 'chi.cc', 'SaiHan999');
  assert.deepStrictEqual([r.code, r.j], [rSai.code, rSai.j], 'không có quyền app = sai MK'); assert.strictEqual(r.code, 401);
  assert.ok((await pool.query("SELECT 1 FROM nhat_ky WHERE viec='dang_nhap_sai' AND doi_tuong='chi.cc' AND chi_tiet->>'ly_do'='khong_co_quyen_app'")).rows.length);
  r = await iLogin('kehoach', 'kh.user', 'KeHoach123');
  assert.strictEqual(r.j.status, 'ok'); assert.match(r.j.token, /^v1\./);
  assert.deepStrictEqual([r.j.user.vai_tro, r.j.user.vung, r.j.user.quan_tri, r.j.user.ung_dung], ['khao_sat', ['Q1', 'Q3'], false, 'kehoach']);
  assert.ok(!JSON.stringify(r.j).includes('pbkdf2'), 'không trả băm');
  const lg = (await pool.query("SELECT chi_tiet->>'ung_dung' ud FROM nhat_ky WHERE viec='dang_nhap' AND doi_tuong='kh.user'")).rows.map(x => x.ud);
  assert.ok(lg.includes('kehoach'));
  // trên cổng công khai không có API nội bộ
  assert.notStrictEqual((await A.inject({ method: 'POST', url: '/internal/auth/login', payload: '{}', headers: { 'content-type': 'application/json' } })).statusCode, 200);
});

test('C4. token: không dùng chéo app; sai chữ ký/hết hạn bị từ chối; khoá tài khoản → token mọi app vô hiệu; bỏ quyền app → vô hiệu', async () => {
  const id = await seedUser('hai.app', 'HaiApp1234', [['kehoach', 'admin'], ['chamcong', 'ToTruong']]);
  const tk = (await iLogin('kehoach', 'hai.app', 'HaiApp1234')).j.token, tc = (await iLogin('chamcong', 'hai.app', 'HaiApp1234')).j.token;
  const who = (app, token, key) => icall('/internal/auth/whoami', { app, token }, key);
  assert.strictEqual((await who('kehoach', tk)).j.user.quan_tri, true);
  assert.strictEqual((await who('chamcong', tc)).j.user.vai_tro, 'ToTruong');
  assert.strictEqual((await who('chamcong', tk)).code, 401, 'token kehoach đưa cho chamcong');
  assert.strictEqual((await who('kehoach', tc)).code, 401, 'token chamcong đưa cho kehoach');
  const [v, p, s] = tk.split('.'); const pj = JSON.parse(Buffer.from(p, 'base64url'));
  assert.strictEqual((await who('kehoach', [v, Buffer.from(JSON.stringify({ ...pj, a: 'chamcong' })).toString('base64url'), s].join('.'))).code, 401, 'sửa nội dung');
  assert.strictEqual((await who('kehoach', [v, Buffer.from(JSON.stringify({ ...pj, e: 1 })).toString('base64url'), s].join('.'))).code, 401);
  assert.strictEqual((await who('kehoach', tk.slice(0, -2) + 'AA')).code, 401, 'sai chữ ký');
  // khoá ký dẫn xuất riêng từng app: chữ ký bằng khoá của chamcong không hợp lệ ở kehoach dù nội dung ghi a=kehoach
  const kc = crypto.createHmac('sha256', SECRET).update('lvp-app-token:chamcong').digest();
  const forged = 'v1.' + p + '.' + crypto.createHmac('sha256', kc).update('v1.' + p).digest('base64url');
  assert.strictEqual((await who('kehoach', forged)).code, 401, 'ký bằng khoá app khác');
  const kk = crypto.createHmac('sha256', SECRET).update('lvp-app-token:kehoach').digest();
  assert.strictEqual((await who('kehoach', 'v1.' + p + '.' + crypto.createHmac('sha256', kk).update('v1.' + p).digest('base64url'))).code, 200, 'đối chứng: đúng khoá kehoach');
  // khoá ở taikhoan → token của CẢ 2 app vô hiệu; mở khoá vẫn phải đăng nhập lại
  assert.strictEqual((await call('POST', `/api/users/${id}/lock`, { ly_do: 'thử' })).code, 200);
  assert.strictEqual((await who('kehoach', tk)).code, 401); assert.strictEqual((await who('chamcong', tc)).code, 401);
  assert.strictEqual((await iLogin('kehoach', 'hai.app', 'HaiApp1234')).j.status, 'locked');
  await call('POST', `/api/users/${id}/unlock`);
  assert.strictEqual((await who('kehoach', tk)).code, 401, 'token cũ không sống lại sau mở khoá');
  const tk2 = (await iLogin('kehoach', 'hai.app', 'HaiApp1234')).j.token, tc2 = (await iLogin('chamcong', 'hai.app', 'HaiApp1234')).j.token;
  await call('DELETE', `/api/users/${id}/apps/chamcong`);
  assert.strictEqual((await who('chamcong', tc2)).code, 401, 'bỏ quyền chamcong');
  // khoá từ khaosat/CSDL (trạng thái) cũng chặn ngay dù phiên bản chưa đổi
  const tk3 = (await iLogin('kehoach', 'hai.app', 'HaiApp1234')).j.token;
  await pool.query("UPDATE nguoi_dung SET het_han = now() - interval '3 days' WHERE id=$1", [id]);
  assert.strictEqual((await who('kehoach', tk3)).code, 401, 'hết hạn tài khoản');
  // app bị tắt → whoami cũng từ chối
  await pool.query("UPDATE nguoi_dung SET het_han = NULL WHERE id=$1", [id]);
  const tk4 = (await iLogin('kehoach', 'hai.app', 'HaiApp1234')).j.token;
  await call('PUT', '/api/apps/kehoach', { trang_thai: 'tat' });
  assert.strictEqual((await who('kehoach', tk4)).code, 403);
  await call('PUT', '/api/apps/kehoach', { trang_thai: 'bat' });
  assert.strictEqual((await who('kehoach', tk4)).code, 200);
  assert.ok(tk2);
});

test('C5. chặn dò + buộc đổi mật khẩu qua API nội bộ', async () => {
  await seedUser('do.mk', 'DoMatKhau1', [['kehoach', 'admin']]);
  for (let i = 0; i < 5; i++) assert.strictEqual((await iLogin('kehoach', 'do.mk', 'sai' + i)).code, 401);
  assert.strictEqual((await iLogin('kehoach', 'do.mk', 'DoMatKhau1')).code, 429, 'đúng MK vẫn bị chặn sau 5 lần sai');
  await seedUser('khong.quyen', 'KhongQuyen1', [['chamcong', 'NhanVien']]);
  for (let i = 0; i < 5; i++) assert.strictEqual((await iLogin('kehoach', 'khong.quyen', 'KhongQuyen1')).code, 401);
  assert.strictEqual((await iLogin('kehoach', 'khong.quyen', 'KhongQuyen1')).code, 429, 'đúng MK nhưng không có quyền app vẫn đếm vào chặn dò');
  await seedUser('moi.tam', 'TamThoi123', [['kehoach', 'admin']], { doiMk: true });
  const r = await iLogin('kehoach', 'moi.tam', 'TamThoi123');
  assert.strictEqual(r.j.status, 'must_change_password'); assert.ok(!r.j.token);
  assert.strictEqual((await icall('/internal/auth/change-password', { app: 'kehoach', ten: 'moi.tam', matKhau: 'TamThoi123', matKhauMoi: 'yeu' })).code, 400);
  const c = await icall('/internal/auth/change-password', { app: 'kehoach', ten: 'moi.tam', matKhau: 'TamThoi123', matKhauMoi: 'MoiDayDu99' });
  assert.strictEqual(c.j.status, 'ok', JSON.stringify(c.j)); assert.ok(c.j.token);
  assert.strictEqual((await iLogin('kehoach', 'moi.tam', 'MoiDayDu99')).j.status, 'ok');
});

test('C6. trang đăng nhập chung: quay_ve lạ bị chặn; mã một lần chỉ đổi được 1 lần, đúng app, có hạn', async () => {
  await seedUser('sso.u', 'DangNhap123', [['kehoach', 'admin'], ['chamcong', 'HR']]);
  const page = await A.inject({ method: 'GET', url: '/dang-nhap?app=kehoach&quay_ve=https://kehoach.lavipco.com/' });
  assert.match(page.body, /dang-nhap\.js/); assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  const info = q => A.inject({ method: 'GET', url: '/sso/app?' + new URLSearchParams(q) });
  assert.strictEqual((await info({ app: 'kehoach', quay_ve: 'https://kehoach.lavipco.com/trang' })).statusCode, 200);
  for (const bad of ['https://evil.example/', 'https://kehoach.lavipco.com.evil.example/', 'http://kehoach.lavipco.com/', 'https://user@kehoach.lavipco.com/',
    'javascript:alert(1)', '//evil.example/', 'https://chamcong.lavipco.com/',
    // đường dẫn có thể bị app đích chuẩn hoá thành chuyển hướng ra ngoài
    'https://kehoach.lavipco.com/%2F%2Fevil.com', 'https://kehoach.lavipco.com/%2f%2fevil.com', 'https://kehoach.lavipco.com/%2Fevil.com',
    'https://kehoach.lavipco.com//evil.com', 'https://kehoach.lavipco.com/a//b', 'https://kehoach.lavipco.com/\\evil.com',
    'https://kehoach.lavipco.com\\evil.com', 'https://kehoach.lavipco.com/x%5Cevil.com', 'https://kehoach.lavipco.com/x%5cevil.com'])
    assert.strictEqual((await info({ app: 'kehoach', quay_ve: bad })).statusCode, 400, bad);
  assert.strictEqual((await info({ app: 'kehoach', quay_ve: 'https://kehoach.lavipco.com/trang/con?tiep=https://x.y/z' })).statusCode, 200, '// trong query vẫn được');
  assert.strictEqual((await info({ app: 'qlhh', quay_ve: 'https://qlhh.lavipco.com/' })).statusCode, 404, 'app chưa bật');
  const login = (b, h) => call('POST', '/sso/login', { app: 'kehoach', quay_ve: 'https://kehoach.lavipco.com/vao', ten: 'sso.u', matKhau: 'DangNhap123', ...b }, { cookie: '', 'x-csrf-token': '', ...(h || {}) });
  assert.strictEqual((await login({ quay_ve: 'https://evil.example/' })).code, 400);
  assert.strictEqual((await login({}, { origin: 'https://evil.example' })).code, 403);
  assert.strictEqual((await login({ matKhau: 'sai' })).code, 401);
  const ok = await login({}); assert.strictEqual(ok.code, 200, JSON.stringify(ok.j));
  const u = new URL(ok.j.chuyen); assert.strictEqual(u.origin + u.pathname, 'https://kehoach.lavipco.com/vao');
  const code = u.searchParams.get('ma');
  assert.strictEqual((await icall('/internal/auth/exchange', { app: 'chamcong', ma: code })).code, 400, 'mã của kehoach đem đổi ở chamcong');
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM ma_mot_lan')).rows[0].n, 1, 'app khác không đốt được mã');
  const ex0 = await icall('/internal/auth/exchange', { app: 'kehoach', ma: code });
  assert.strictEqual(ex0.j.status, 'ok', 'app chủ vẫn đổi được mã sau khi app khác thử: ' + JSON.stringify(ex0.j));
  const ok2 = await login({}); const code2 = new URL(ok2.j.chuyen).searchParams.get('ma');
  const ex = await icall('/internal/auth/exchange', { app: 'kehoach', ma: code2 });
  assert.strictEqual(ex.j.status, 'ok'); assert.strictEqual(ex.j.user.ten_dang_nhap, 'sso.u');
  assert.strictEqual((await icall('/internal/auth/whoami', { app: 'kehoach', token: ex.j.token })).code, 200);
  assert.strictEqual((await icall('/internal/auth/exchange', { app: 'kehoach', ma: code2 })).code, 400, 'dùng lại mã');
  const ok3 = await login({}); const code3 = new URL(ok3.j.chuyen).searchParams.get('ma');
  await pool.query("UPDATE ma_mot_lan SET het_han = now() - interval '1 second'");
  assert.strictEqual((await icall('/internal/auth/exchange', { app: 'kehoach', ma: code3 })).code, 400, 'mã hết hạn');
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM ma_mot_lan')).rows[0].n, 0);
  // người không có quyền app → không được cấp mã
  await seedUser('chi.cc2', 'ChamCong123', [['chamcong', 'HR']]);
  const no = await login({ ten: 'chi.cc2', matKhau: 'ChamCong123' }), sai = await login({ ten: 'chi.cc2', matKhau: 'SaiHan999' });
  assert.deepStrictEqual([no.code, no.j], [401, sai.j], 'trang chung: không có quyền app = sai MK');
  assert.strictEqual((await login({ quay_ve: 'https://kehoach.lavipco.com/%2F%2Fevil.com' })).code, 400, 'POST cũng chặn quay_ve %2F%2F');
});

test('C7. quản trị app (vai trò quản trị của khaosat) không sửa được người có quyền app khác — luật ACC_DENY áp cho mọi app', async () => {
  const id = await seedUser('nhieu.app', 'NhieuApp123', [['khaosat', 'user'], ['kehoach', 'admin']]);
  const ex = (await pool.query('SELECT id FROM nguoi_dung WHERE id=$1', [id])).rows[0];
  const row = ['nhieu.app', acc.hashPassword('ChiemQuyen1'), '', 'user', '', '', 'hoat_dong', '', '', 1, ex.id, ''];
  const prev = ['nhieu.app', 'x', '', 'user', '', '', 'hoat_dong', '', '', 1, ex.id, ''];
  await assert.rejects(acc.tkApply(pool, [{ op: 'upsert', row, prev }], 'khaosat:reset_password'), /ACC_DENY/);
  await assert.rejects(acc.tkApply(pool, [{ op: 'remove', row: prev }], 'khaosat:delete_user'), /ACC_DENY/);
  await acc.tkApply(pool, [{ op: 'upsert', row: [...prev.slice(0, 4), 'Hung', ...prev.slice(5)], prev }], 'khaosat:update_user');   // quyền khaosat vẫn sửa được
  assert.strictEqual((await pool.query("SELECT vung FROM quyen_ung_dung WHERE nguoi_dung_id=$1 AND ung_dung='khaosat'", [id])).rows[0].vung, 'Hung');
  assert.ok(acc.verifyPassword('NhieuApp123', (await pool.query('SELECT mat_khau_bam FROM nguoi_dung WHERE id=$1', [id])).rows[0].mat_khau_bam));
});

test('C9. user-status: app chỉ hỏi được về chính app mình; ok/locked/no_access/not_found/must_change; không lộ thông tin khác; giới hạn tần suất; nhật ký gọn', async () => {
  const id = await seedUser('trang.thai', 'TrangThai123', [['kehoach', 'admin'], ['chamcong', 'HR']]);
  await seedUser('chi.cc3', 'ChamCong123', [['chamcong', 'HR']]);
  await seedUser('tam.mk', 'TamThoi123', [['kehoach', 'khao_sat']], { doiMk: true });
  await call('PUT', '/api/apps/kehoach', { trang_thai: 'bat' }); await call('PUT', '/api/apps/chamcong', { trang_thai: 'bat' });
  const st = (app, ten, key) => icall('/internal/auth/user-status', { app, ten }, key);
  let r = await st('kehoach', 'trang.thai');
  assert.deepStrictEqual([r.code, r.j], [200, { status: 'ok', vai_tro: 'admin' }], 'chỉ status + vai_tro');
  assert.deepStrictEqual((await st('kehoach', 'TRANG.THAI')).j.status, 'ok', 'không phân biệt hoa/thường');
  // khoá app sai / khoá app khác hỏi thay / thiếu khoá → 401
  assert.strictEqual((await st('kehoach', 'trang.thai', 'sai')).code, 401);
  assert.strictEqual((await st('kehoach', 'trang.thai', KEYS.chamcong)).code, 401, 'khoá chamcong hỏi thay kehoach');
  assert.strictEqual((await st('kehoach', 'trang.thai', '')).code, 401);
  assert.strictEqual((await st('taikhoan', 'qt.he.thong', 'x')).code, 401);
  // khoá chamcong hỏi về chamcong: vai trò của chamcong, không phải kehoach
  assert.deepStrictEqual((await st('chamcong', 'trang.thai')).j, { status: 'ok', vai_tro: 'HR' });
  assert.deepStrictEqual((await st('kehoach', 'chi.cc3')).j, { status: 'no_access', vai_tro: null }, 'chỉ có quyền app khác');
  assert.deepStrictEqual((await st('kehoach', 'khong.ton.tai')).j, { status: 'not_found', vai_tro: null });
  assert.deepStrictEqual((await st('kehoach', 'tam.mk')).j, { status: 'must_change', vai_tro: null });
  assert.strictEqual((await st('kehoach', "x' OR 1=1 --")).code, 400);
  // khoá ở taikhoan → locked; mở khoá → ok (không cần đăng nhập lại: trạng thái, không phải phiên)
  await call('POST', `/api/users/${id}/lock`, { ly_do: 'thử' });
  assert.deepStrictEqual((await st('kehoach', 'trang.thai')).j, { status: 'locked', vai_tro: null });
  await call('POST', `/api/users/${id}/unlock`);
  assert.strictEqual((await st('kehoach', 'trang.thai')).j.status, 'ok');
  // hết hạn → locked
  await pool.query("UPDATE nguoi_dung SET het_han = now() - interval '3 days' WHERE id=$1", [id]);
  assert.strictEqual((await st('kehoach', 'trang.thai')).j.status, 'locked');
  await pool.query('UPDATE nguoi_dung SET het_han = NULL WHERE id=$1', [id]);
  // đổi mật khẩu (phiên tăng) KHÔNG đổi trạng thái
  await pool.query('UPDATE nguoi_dung SET phien_ban = phien_ban + 1 WHERE id=$1', [id]);
  assert.strictEqual((await st('kehoach', 'trang.thai')).j.status, 'ok');
  // bỏ quyền kehoach → no_access ở kehoach, chamcong vẫn ok
  await call('DELETE', `/api/users/${id}/apps/kehoach`);
  assert.strictEqual((await st('kehoach', 'trang.thai')).j.status, 'no_access');
  assert.strictEqual((await st('chamcong', 'trang.thai')).j.status, 'ok');
  // app tắt → 403
  await call('PUT', '/api/apps/chamcong', { trang_thai: 'tat' });
  assert.strictEqual((await st('chamcong', 'trang.thai')).code, 403);
  await call('PUT', '/api/apps/chamcong', { trang_thai: 'bat' });
  // nhật ký gọn: mỗi (app, tên, kết quả) 1 dòng / 10 phút
  const n = (await pool.query("SELECT count(*)::int n FROM nhat_ky WHERE viec='hoi_trang_thai' AND doi_tuong ILIKE 'trang.thai' AND chi_tiet->>'ung_dung'='kehoach' AND chi_tiet->>'ket_qua'='ok'")).rows[0].n;
  assert.strictEqual(n, 1, 'gọi nhiều lần cùng kết quả chỉ ghi 1 dòng');
  assert.ok(!JSON.stringify((await pool.query("SELECT chi_tiet FROM nhat_ky WHERE viec='hoi_trang_thai'")).rows).includes('pbkdf2'));
  // giới hạn tần suất theo app
  process.env.USER_STATUS_MAX_PER_MIN = '5';
  try {
    let last; for (let i = 0; i < 8; i++) last = await st('chamcong', 'trang.thai');
    assert.strictEqual(last.code, 429); assert.strictEqual(last.j.status, 'rate_limited');
    assert.ok((await pool.query("SELECT 1 FROM nhat_ky WHERE viec='hoi_trang_thai_bi_chan' AND chi_tiet->>'ung_dung'='chamcong'")).rows.length);
  } finally { delete process.env.USER_STATUS_MAX_PER_MIN; }
  // trên cổng công khai (Internet qua Caddy) → 404
  assert.strictEqual((await A.inject({ method: 'POST', url: '/internal/auth/user-status', payload: JSON.stringify({ app: 'kehoach', ten: 'trang.thai' }), headers: { 'content-type': 'application/json', 'x-app-key': KEYS.kehoach } })).statusCode, 404);
});

test('C8. thư viện mẫu server/accounts/client nói chuyện được với API nội bộ thật (cổng riêng), kể cả userStatus', async () => {
  const { createClient, TaiKhoanError } = require('../accounts/client');
  const addr = await A.internal.listen({ host: '127.0.0.1', port: 0 });
  try {
    await seedUser('thu.vien', 'ThuVien123', [['kehoach', 'admin', '']]);
    const tk = createClient({ app: 'kehoach', baseUrl: addr, keyFile: path.join(keyDir, 'acc_app_kehoach_key') });
    const r = await tk.login('thu.vien', 'ThuVien123');
    assert.strictEqual(r.status, 'ok', JSON.stringify(r));
    assert.strictEqual((await tk.whoami(r.token)).ten_dang_nhap, 'thu.vien');
    assert.strictEqual(await tk.whoami('v1.sai.token'), null);
    assert.strictEqual((await tk.login('thu.vien', 'sai')).status, 'error');
    assert.match(tk.loginUrl('https://kehoach.lavipco.com/'), /\/dang-nhap\?app=kehoach&quay_ve=https%3A%2F%2Fkehoach\.lavipco\.com%2F$/);
    const bad = createClient({ app: 'kehoach', baseUrl: addr, key: 'sai' });
    assert.notStrictEqual((await bad.login('thu.vien', 'ThuVien123')).status, 'ok');
    assert.deepStrictEqual(await tk.userStatus('thu.vien'), { status: 'ok', vai_tro: 'admin' });
    assert.deepStrictEqual(await tk.userStatus('khong.co.ai'), { status: 'not_found', vai_tro: null });
    await assert.rejects(bad.userStatus('thu.vien'), e => e instanceof TaiKhoanError && e.httpCode === 401, 'khoá sai → ném lỗi, không coi là ok');
  } finally { await A.internal.close(); }
});

