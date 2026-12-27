// Tài khoản khaosat = CSDL lvp_accounts (1 nguồn): chuyển TaiKhoan cũ 1 lần; app quản trị ghi CSDL → khaosat thấy ngay;
// khaosat ghi (đổi MK, đăng nhập cuối, khoá, tạo/xoá ở màn hình quản lý người dùng) → về CSDL; ws_rows không còn TaiKhoan.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const acc = require('../accounts/lib');
const { startServer } = require('./helpers');

let S, T;
const U = async name => (await S.accSql(`SELECT n.*, q.vai_tro, q.vung, q.nhom FROM nguoi_dung n LEFT JOIN quyen_ung_dung q ON q.nguoi_dung_id=n.id AND q.ung_dung='khaosat' WHERE n.ten_dang_nhap=$1`, [name])).rows[0];
test.before(async () => { S = await startServer('ls_accb', undefined, { accounts: true }); });
test.after(async () => { await S.app.close(); });

test('A1. lần đầu: TaiKhoan cũ (ws_rows) chuyển sang lvp_accounts, mật khẩu cũ vẫn dùng được, ws_rows hết TaiKhoan', async () => {
  const r = await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' });
  assert.strictEqual(r.status, 'ok', JSON.stringify(r)); T = r.token;
  const a = await U('admin'), h = await U('hung');
  assert.ok(a && h); assert.strictEqual(a.vai_tro, 'admin'); assert.strictEqual(h.vung, 'Hung');
  assert.match(a.mat_khau_bam, /^pbkdf2sha256\$10000\$/, 'mật khẩu thô cũ được băm lại khi đăng nhập');
  assert.ok(a.dang_nhap_cuoi, 'đăng nhập cuối ghi về CSDL');
  assert.strictEqual((await S.rows('TaiKhoan')).slice(1).length, 0, 'ws_rows không còn dòng TaiKhoan (chỉ còn tiêu đề)');
});

test('A2. app quản trị (CSDL) tạo người dùng → khaosat đăng nhập được; mật khẩu băm Node = định dạng GAS', async () => {
  const id = crypto.randomUUID(), pw = 'Kiemthu123';
  await S.accSql("INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, mat_khau_bam, buoc_doi_mk) VALUES ($1,'kiemthu.ks','Kiểm thử',$2,false)", [id, acc.hashPassword(pw)]);
  await S.accSql("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, vung) VALUES ($1,'khaosat','user','Hung')", [id]);
  await S.accSql("UPDATE phien_ban_du_lieu SET v=v+1");
  const r = await S.gas({ action: 'login', username: 'KiemThu.KS', password: pw });
  assert.strictEqual(r.status, 'ok', JSON.stringify(r));
  assert.strictEqual((r.user || r).username || r.username, 'kiemthu.ks');
  // khoá ở CSDL → khaosat chặn đăng nhập + phiên cũ hết hiệu lực
  await S.accSql("UPDATE nguoi_dung SET trang_thai='khoa', phien_ban=phien_ban+1 WHERE id=$1", [id]); await S.accSql("UPDATE phien_ban_du_lieu SET v=v+1");
  assert.match((await S.gas({ action: 'login', username: 'kiemthu.ks', password: pw })).message, /khoá/);
  assert.notStrictEqual((await S.gas({ action: 'whoami' }, r.token)).status, 'ok');
  // đặt lại mật khẩu + mở khoá ở CSDL → mật khẩu mới dùng được, mật khẩu cũ không
  await S.accSql("UPDATE nguoi_dung SET trang_thai='hoat_dong', mat_khau_bam=$2 WHERE id=$1", [id, acc.hashPassword('MoiMoi456')]); await S.accSql("UPDATE phien_ban_du_lieu SET v=v+1");
  assert.strictEqual((await S.gas({ action: 'login', username: 'kiemthu.ks', password: 'MoiMoi456' })).status, 'ok');
  assert.notStrictEqual((await S.gas({ action: 'login', username: 'kiemthu.ks', password: pw })).status, 'ok');
});

test('A3. khaosat ghi về CSDL: đổi mật khẩu của mình, khoá/mở khoá & tạo/sửa/xoá trong màn hình quản lý người dùng', async () => {
  const l = await S.gas({ action: 'login', username: 'kiemthu.ks', password: 'MoiMoi456' });
  assert.strictEqual((await S.gas({ action: 'change_credentials', username: 'kiemthu.ks', currentPassword: 'MoiMoi456', newPassword: 'DoiTuKs789' }, l.token)).status, 'ok');
  assert.ok(acc.verifyPassword('DoiTuKs789', (await U('kiemthu.ks')).mat_khau_bam), 'băm GAS kiểm được bằng Node');
  assert.strictEqual((await S.gas({ action: 'lock_user', targetUsername: 'kiemthu.ks', reason: 'thử' }, T)).status, 'ok');
  assert.strictEqual((await U('kiemthu.ks')).trang_thai, 'khoa');
  assert.strictEqual((await S.gas({ action: 'unlock_user', targetUsername: 'kiemthu.ks' }, T)).status, 'ok');
  assert.strictEqual((await U('kiemthu.ks')).trang_thai, 'hoat_dong');
  assert.strictEqual((await S.gas({ action: 'update_user', targetUsername: 'kiemthu.ks', updates: { displayName: 'Tên mới', vung: 'Hung,DanhSachTru' } }, T)).status, 'ok');
  const u = await U('kiemthu.ks'); assert.strictEqual(u.ho_ten, 'Tên mới'); assert.strictEqual(u.vung, 'Hung,DanhSachTru');
  const c = await S.gas({ action: 'create_user', newUser: { username: 'moi.tu.ks', password: 'Abc12345', role: 'user', vung: 'Hung' } }, T);
  assert.strictEqual(c.status, 'ok', JSON.stringify(c));
  const m = await U('moi.tu.ks'); assert.ok(m && m.vai_tro === 'user' && m.buoc_doi_mk === true && acc.verifyPassword('Abc12345', m.mat_khau_bam));
  assert.strictEqual((await S.gas({ action: 'delete_user', targetUsername: 'moi.tu.ks' }, T)).status, 'ok');
  assert.strictEqual((await U('moi.tu.ks')).vai_tro, null, 'xoá ở khaosat = bỏ quyền khaosat (giữ người dùng cho app khác)');
  const log = (await S.accSql("SELECT viec, doi_tuong, chi_tiet::text ct FROM nhat_ky ORDER BY id")).rows;
  assert.ok(log.some(x => x.viec === 'khoa' && x.doi_tuong === 'kiemthu.ks') && log.some(x => x.viec === 'bo_quyen'));
  assert.ok(!log.some(x => /pbkdf2|DoiTuKs789|Abc12345/.test(x.ct)), 'nhật ký không chứa mật khẩu/băm');
  assert.strictEqual((await S.rows('TaiKhoan')).slice(1).length, 0);
});

test('A4. khaosat ghi 1 cột không đè thay đổi cột khác của app quản trị (đổi cùng lúc)', async () => {
  // khaosat đã nạp bản cũ; app quản trị đổi họ tên ngay trước 1 lần đăng nhập (ghi "đăng nhập cuối")
  await S.accSql("UPDATE nguoi_dung SET ho_ten='Đặt ở app quản trị' WHERE ten_dang_nhap='kiemthu.ks'");   // chưa tăng phiên bản → khaosat chưa biết
  assert.strictEqual((await S.gas({ action: 'login', username: 'kiemthu.ks', password: 'DoiTuKs789' })).status, 'ok');
  assert.strictEqual((await U('kiemthu.ks')).ho_ten, 'Đặt ở app quản trị', 'đăng nhập chỉ ghi cột Đăng nhập cuối');
});

test('A5. danh mục cho app quản trị: vai trò, nhóm, địa bàn', async () => {
  const r = await S.app.inject({ method: 'GET', url: '/internal/khaosat-meta', headers: { 'x-meta-key': 'k-test-meta' } });
  const m = JSON.parse(r.body);
  assert.ok(m.roles.some(x => x.ma === 'admin') && Array.isArray(m.groups) && m.diaBan.includes('Hung'), r.body.slice(0, 200));
  assert.strictEqual((await S.app.inject({ method: 'GET', url: '/internal/khaosat-meta' })).statusCode, 403);
  assert.strictEqual((await S.app.inject({ method: 'GET', url: '/internal/khaosat-meta', headers: { 'x-sync-key': 'k-test-sync' } })).statusCode, 403,
    'khoá job sheet-import không dùng được cho danh mục (app quản trị có khoá chỉ đọc riêng)');
});

// Người có quyền ở app khác khaosat (vd quản trị taikhoan) do quản trị hệ thống quản lý: admin khaosat không được đổi mật khẩu,
// trạng thái, tên, hết hạn, phiên hay xoá họ (lỗi thật: admin khaosat đặt lại MK quản trị taikhoan rồi vào taikhoan được).
test('A6. khaosat không sửa được tài khoản do quản trị hệ thống quản lý; chỉ chính họ tự đổi MK; quyền khaosat vẫn sửa được', async () => {
  const id = crypto.randomUUID(), pw = 'QuanTri123';
  await S.accSql("INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, mat_khau_bam, buoc_doi_mk) VALUES ($1,'qt.he.thong','Quản trị hệ thống',$2,false)", [id, acc.hashPassword(pw)]);
  await S.accSql("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'taikhoan','quan_tri'),($1,'khaosat','admin')", [id]);
  const id2 = crypto.randomUUID();
  await S.accSql("INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, mat_khau_bam) VALUES ($1,'chi.taikhoan','Chỉ taikhoan',$2)", [id2, acc.hashPassword('ChiTk1234')]);
  await S.accSql("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'taikhoan','quan_tri')", [id2]);
  await S.accSql("UPDATE phien_ban_du_lieu SET v=v+1");
  const before = await U('qt.he.thong');
  const MSG = /quản trị hệ thống quản lý — sửa tại taikhoan\.lavipco\.com/;
  const tries = {
    reset_password: { targetUsername: 'qt.he.thong', newPassword: 'ChiemQuyen1' },
    lock_user: { targetUsername: 'qt.he.thong', reason: 'thử' },
    revoke_sessions: { targetUsername: 'qt.he.thong' },
    update_user: { targetUsername: 'qt.he.thong', updates: { displayName: 'Đổi tên', hetHan: '2027-01-01' } },
    delete_user: { targetUsername: 'qt.he.thong' }
  };
  for (const [action, d] of Object.entries(tries)) {
    const r = await S.gas({ action, ...d }, T);
    assert.strictEqual(r.status, 'error', action + ' phải bị từ chối: ' + JSON.stringify(r));
    assert.match(String(r.message), MSG, action);
  }
  const after = await U('qt.he.thong');
  for (const k of ['mat_khau_bam', 'trang_thai', 'ten_dang_nhap', 'ho_ten', 'het_han', 'phien_ban', 'buoc_doi_mk', 'vai_tro'])
    assert.deepStrictEqual(after[k], before[k], 'không đổi ' + k);
  assert.strictEqual((await S.gas({ action: 'login', username: 'qt.he.thong', password: 'ChiemQuyen1' })).status, 'error', 'MK chiếm quyền không dùng được');
  const l = await S.gas({ action: 'login', username: 'qt.he.thong', password: pw });
  assert.strictEqual(l.status, 'ok', 'khaosat (RAM) không lệch CSDL sau lần bị từ chối: ' + JSON.stringify(l));
  // tạo trùng tên người chỉ có quyền taikhoan → không ghi đè mật khẩu của họ
  const c = await S.gas({ action: 'create_user', newUser: { username: 'chi.taikhoan', password: 'ChiemQuyen1', role: 'admin' } }, T);
  assert.strictEqual(c.status, 'error', JSON.stringify(c)); assert.match(String(c.message), MSG);
  assert.ok(acc.verifyPassword('ChiTk1234', (await S.accSql("SELECT mat_khau_bam FROM nguoi_dung WHERE id=$1", [id2])).rows[0].mat_khau_bam));
  assert.strictEqual((await S.accSql("SELECT count(*)::int n FROM quyen_ung_dung WHERE nguoi_dung_id=$1 AND ung_dung='khaosat'", [id2])).rows[0].n, 0);
  // quyền khaosat của họ vẫn sửa được
  assert.strictEqual((await S.gas({ action: 'update_user', targetUsername: 'qt.he.thong', updates: { vung: 'Hung' } }, T)).status, 'ok');
  assert.strictEqual((await U('qt.he.thong')).vung, 'Hung');
  // chính họ đổi mật khẩu của mình trong khaosat → được
  const me = await S.gas({ action: 'change_credentials', username: 'qt.he.thong', currentPassword: pw, newPassword: 'TuDoiMk456' }, l.token);
  assert.strictEqual(me.status, 'ok', JSON.stringify(me));
  assert.ok(acc.verifyPassword('TuDoiMk456', (await U('qt.he.thong')).mat_khau_bam));
  // nhưng không tự đổi tên đăng nhập ở khaosat
  const rn = await S.gas({ action: 'change_credentials', username: 'qt.he.thong', currentPassword: 'TuDoiMk456', newUsername: 'qt.doi.ten' }, me.token);
  assert.strictEqual(rn.status, 'error'); assert.ok(await U('qt.he.thong'));
});

test('A7. chính sách mật khẩu (≥8, có chữ và số) cho mọi mật khẩu đặt từ khaosat', async () => {
  const bad = [
    ['create_user', { newUser: { username: 'yeu.mk', password: 'abc123', role: 'user' } }],
    ['create_user', { newUser: { username: 'yeu.mk', password: 'abcdefgh', role: 'user' } }],
    ['reset_password', { targetUsername: 'kiemthu.ks', newPassword: '12345678' }],
    ['change_credentials', { username: 'kiemthu.ks', currentPassword: 'DoiTuKs789', newPassword: 'chiCoChu' }]
  ];
  for (const [action, d] of bad) {
    const r = await S.gas({ action, ...d }, T);
    assert.strictEqual(r.status, 'error', action + ' ' + JSON.stringify(d)); assert.match(String(r.message), /8 ký tự|chữ và số/, JSON.stringify(r));
  }
  assert.ok(!(await U('yeu.mk')));
  assert.ok(acc.verifyPassword('DoiTuKs789', (await U('kiemthu.ks')).mat_khau_bam));
});
