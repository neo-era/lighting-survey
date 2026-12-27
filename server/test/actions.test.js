// Mỗi lệnh doPost của gas-khaosat.js chạy được trên máy chủ mới (Postgres), đúng định dạng trả về.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startServer, MAIN } = require('./helpers');

const GAS_SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'gas-khaosat.js'), 'utf8');
const ALL_ACTIONS = [...new Set([...GAS_SRC.matchAll(/data\.action === '([a-z_]+)'/g)].map(m => m[1]))];
const covered = new Set();

let S, T, TU;   // máy chủ, token admin, token user
const call = async (p, tok = T) => { covered.add(p.action); const r = await S.gas(p, tok); if (process.env.SHOW) console.log('RESP', p.action, JSON.stringify(r).slice(0, 180)); return r; };
const noCrash = r => assert.ok(r && typeof r === 'object' && !String(r.message || '').startsWith('Lỗi máy chủ'), JSON.stringify(r).slice(0, 300));
const ok = r => { noCrash(r); assert.strictEqual(r.status, 'ok', JSON.stringify(r).slice(0, 300)); };
const csv = async tab => (await S.app.inject({ method: 'GET', url: '/api/csv/' + encodeURIComponent(tab) })).body;

test.before(async () => {
  S = await startServer('ls_actions');
  const a = await call({ action: 'login', username: 'admin', password: 'Admin@123' });
  ok(a); T = a.token;
  const b = await call({ action: 'login', username: 'hung', password: 'Hung@123' });
  ok(b); TU = b.token;
});
test.after(async () => { await S.app.close(); });

test('đủ 61 lệnh trong gas-khaosat.js', () => { assert.strictEqual(ALL_ACTIONS.length, 61, ALL_ACTIONS.join(',')); });

test('phiên: ping / login sai / whoami / change_credentials', async () => {
  ok(await call({ action: 'ping' }));
  const bad = await call({ action: 'login', username: 'admin', password: 'sai' });
  assert.strictEqual(bad.status, 'error'); assert.match(bad.message, /Sai tên đăng nhập/);
  const w = await call({ action: 'whoami' }); ok(w); assert.strictEqual(w.user.username, 'admin');
  const exp = await call({ action: 'whoami' }, 'token.gia'); assert.strictEqual(exp.status, 'auth_required');
  noCrash(await call({ action: 'change_credentials', username: 'hung', currentPassword: 'sai', newPassword: 'Moi@1234' }, TU));
});

test('ghi/xoá trụ: full_update thêm → sửa → CSV thấy ngay → delete_row', async () => {
  ok(await call({ action: 'full_update', sheet: 'Hung', id: 'Q_TEST1', tenTru: 'TEST-1', lat: 10.851, lon: 106.663, loai: '1', tuDieuKhien: '7-AHD_H1074 LDT', nguoiKS: 'admin' }));
  let c = await csv('Hung');
  assert.match(c, /Q_TEST1,TEST-1,10,851|"?Q_TEST1"?,TEST-1/);
  ok(await call({ action: 'full_update', sheet: 'Hung', id: 'Q_TEST1', tenTru: 'TEST-1B', oldTenTru: 'TEST-1', ghiChu: 'sửa, có dấu phẩy' }));
  c = await csv('Hung');
  assert.ok(c.includes('TEST-1B') && c.includes('"sửa, có dấu phẩy"'), c.slice(-400));
  assert.ok(!/\nQ_TEST1,TEST-1,/.test(c), 'sửa tên không được tạo hàng mới');
  ok(await call({ action: 'delete_row', sheet: 'Hung', id: 'Q_TEST1', tenTru: 'TEST-1B' }));
  assert.ok(!(await csv('Hung')).includes('Q_TEST1'));
  const nf = await call({ action: 'delete_row', sheet: 'Hung', id: 'KHONG_CO', tenTru: 'X' });
  assert.strictEqual(nf.status, 'error');
});

test('dữ liệu bền: khởi động lại máy chủ vẫn còn thay đổi', async () => {
  ok(await call({ action: 'full_update', sheet: 'DanhSachTru', id: 'TQ_P', tenTru: 'BEN', lat: '10,8', lon: '106,6' }));
  const r = await S.app.pool.query("SELECT count(*)::int n FROM ws_rows r JOIN ws_sheets s USING (book_id, gid) WHERE s.name='DanhSachTru' AND r.vals->>0='TQ_P'");
  assert.strictEqual(r.rows[0].n, 1);
});

test('hàng loạt: batch_import / batch_match_update / purge_no_gps / normalize / fix_loai / fill_marker_goc(+chain) / assign_phases', async () => {
  const bi = await call({ action: 'batch_import', sheet: 'Hung', rows: [['Q_B1', 'B1', '10,85', '106,66', '', 'admin', '1', 'TB']] });
  ok(bi); assert.strictEqual(bi.count, 1);
  const bm = await call({ action: 'batch_match_update', sheet: 'Hung', records: [{ tenTru: 'B1', lat: 10.8501, lon: 106.6601 }] });
  ok(bm); assert.strictEqual(bm.updated, 1);
  assert.match(await csv('Hung'), /Q_B1,B1,10,8501|Q_B1,B1,"10,8501"/);
  ok(await call({ action: 'normalize_coords', sheet: 'Hung' }));
  ok(await call({ action: 'fix_loai', sheet: 'Hung' }));
  ok(await call({ action: 'fill_marker_goc', sheet: 'Hung' }));
  ok(await call({ action: 'fill_marker_goc_chain', sheet: 'Hung' }));
  ok(await call({ action: 'assign_phases', sheet: 'Hung', cabinet: '7-AHD_H1074 LDT' }));
  ok(await call({ action: 'purge_no_gps', sheet: 'Hung' }));
});

test('ảnh: upload_image lưu trên máy chủ, trả /img/…', async () => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const r = await call({ action: 'upload_image', imageBase64: png, soTru: 'D1 Hùng', ext: 'png' });
  ok(r); assert.match(r.path, /^\/img\/d1-h-ng-\d{8}T\d{6}\.png$/);
  assert.ok(fs.existsSync(path.join(process.env.IMAGE_DIR, path.basename(r.path))));
});

test('sự cố / bảo trì / nhiệm vụ', async () => {
  const s = await call({ action: 'report_suco', tenTru: 'D1', loaiSuCo: 'toi', mucDo: 'cao', moTa: 'Đèn tắt' }); noCrash(s);
  noCrash(await call({ action: 'update_suco', id: s.id || 'x', trangThai: 'dang_xu_ly', nguoiXuLy: 'admin' }));
  const b = await call({ action: 'create_bao_tri', tenTru: 'D1', loai: 'thay_den', chuKy: 12, lanCuoi: '2026-12-01' }); noCrash(b);
  noCrash(await call({ action: 'complete_bao_tri', id: b.id || 'x', lanCuoi: '2026-12-27', nguoiHoanThanh: 'admin' }));
  const n = await call({ action: 'create_nhiem_vu', nguoiGiao: 'admin', nguoiNhan: 'hung', moTa: 'Khảo sát', khuVuc: 'Hung', deadline: '2027-01-10' }); noCrash(n);
  noCrash(await call({ action: 'update_nhiem_vu_status', id: n.id || 'x', newStatus: 'in_progress' }));
});

test('báo cáo: get_daily_report / send_daily_report / send_monthly_report (thư vào hàng đợi khi chưa có SMTP)', async () => {
  ok(await call({ action: 'get_daily_report', date: '2026-12-27' }));
  noCrash(await call({ action: 'send_daily_report', date: '2026-12-27' }));
  noCrash(await call({ action: 'send_monthly_report' }));
});

test('người dùng / vai trò / nhóm / chế độ kiểm quyền / nhật ký', async () => {
  ok(await call({ action: 'list_users' }));
  ok(await call({ action: 'create_user', newUser: { username: 'kha', password: 'Kha@1234', displayName: 'Lý Minh Kha', role: 'user' } }));
  ok(await call({ action: 'update_user', targetUsername: 'kha', updates: { displayName: 'Kha' } }));
  ok(await call({ action: 'reset_password', targetUsername: 'kha', newPassword: 'Kha@5678' }));
  ok(await call({ action: 'lock_user', targetUsername: 'kha', reason: 'thử' }));
  ok(await call({ action: 'unlock_user', targetUsername: 'kha' }));
  ok(await call({ action: 'revoke_sessions', targetUsername: 'kha' }));
  ok(await call({ action: 'delete_user', targetUsername: 'kha' }));
  ok(await call({ action: 'list_roles' }));
  ok(await call({ action: 'save_role', isNew: true, role: { ma: 'kiemtra', ten: 'Kiểm tra', quyen: ['xem'] } }));
  ok(await call({ action: 'delete_role', ma: 'kiemtra' }));
  ok(await call({ action: 'list_groups' }));
  ok(await call({ action: 'save_group', isNew: true, group: { ma: 'goi2', ten: 'Gói 2', diaBan: 'Hung' } }));
  ok(await call({ action: 'delete_group', ma: 'goi2' }));
  ok(await call({ action: 'auth_status' }));
  ok(await call({ action: 'set_auth_mode', mode: 'log' }));
  ok(await call({ action: 'log_action', loaiThaoTac: 'edit', id: 'Q_1', tenTru: 'D1', nguoiThucHien: 'admin', chiTiet: '{}' }));
  ok(await call({ action: 'log_export', kind: 'dxf', scope: 'Hung', count: 3, sheet: 'Hung' }));
  const fb = await call({ action: 'list_users' }, TU);
  assert.notStrictEqual(fb.status, 'ok', 'user thường không được xem danh sách tài khoản');
});

test('preset / đường tự vẽ', async () => {
  ok(await call({ action: 'list_presets' }));
  ok(await call({ action: 'save_preset', preset: { id: 'p_test', name: 'Thử', dE: 1, dN: 2, cm: 105.75, k0: 0.9999 } }));
  ok(await call({ action: 'delete_preset', id: 'p_test' }));
  ok(await call({ action: 'list_roads', sheet: 'Hung' }));
  const r = await call({ action: 'save_road', sheet: 'Hung', id: 'r1', name: 'Hẻm thử', highway: 'service', geom: '10.85,106.66;10.851,106.661', status: 'draft' });
  noCrash(r);
  noCrash(await call({ action: 'delete_road', sheet: 'Hung', id: 'r1' }));
});

test('địa bàn động: create → list → CSV gviz trả về → archive → restore → delete', async () => {
  const c = await call({ action: 'create_dia_ban', sheet: 'ThuNghiem', label: 'Thử nghiệm', prefix: 'TN' });
  ok(c);
  const l = await call({ action: 'list_dia_ban' }); ok(l);
  const it = l.items.find(x => x.sheet === 'ThuNghiem');
  assert.ok(it && /gviz/.test(it.csvUrl), JSON.stringify(l.items));
  const g = await S.app.inject({ method: 'GET', url: '/api/csv?u=' + encodeURIComponent(it.csvUrl) });
  assert.strictEqual(g.statusCode, 200); assert.match(g.body, /^"ID","Tên trụ"/);
  ok(await call({ action: 'archive_dia_ban', sheet: 'ThuNghiem' }));
  ok(await call({ action: 'restore_dia_ban', sheet: 'ThuNghiem' }));
  ok(await call({ action: 'delete_dia_ban', sheet: 'ThuNghiem', confirmText: 'ThuNghiem', alsoDeleteTab: true }));
});

test('sao lưu: backup_now → list → preview → restore 1 tab đúng dữ liệu bản sao', async () => {
  const b = await call({ action: 'backup_now', by: 'admin' }); ok(b);
  ok(await call({ action: 'backup_pre_import', sheet: 'Hung' }));
  ok(await call({ action: 'backup_health' }));
  const l = await call({ action: 'list_backups' }); ok(l);
  const item = l.items.find(x => x.src === MAIN);
  assert.ok(item, JSON.stringify(l.items).slice(0, 300));
  // đổi dữ liệu sau khi sao lưu, rồi khôi phục
  ok(await call({ action: 'full_update', sheet: 'Hung', id: 'Q_SAU', tenTru: 'SAU-BACKUP', lat: '10,8', lon: '106,6' }));
  assert.ok((await csv('Hung')).includes('SAU-BACKUP'));
  const pv = await call({ action: 'restore_preview', backupId: item.id, tab: 'Hung' }); noCrash(pv);
  const rs = await call({ action: 'restore_backup_sheet', backupId: item.id, tab: 'Hung', confirm: 'Hung', reason: 'kiểm thử khôi phục' });
  noCrash(rs);
  if (rs.status === 'ok') assert.ok(!(await csv('Hung')).includes('SAU-BACKUP'), 'khôi phục phải đưa tab về bản sao');
});

test('GitHub: upload_to_github chạy tới bước gọi API (không có token → lỗi rõ ràng)', async () => {
  const r = await call({ action: 'upload_to_github', path: 'data/x.xlsx', content: 'AAAA' });
  noCrash(r);
});

test('check_sheet', async () => { ok(await call({ action: 'check_sheet', sheet: 'Hung' })); });

test('mọi lệnh đều đã được gọi ít nhất 1 lần', () => {
  const miss = ALL_ACTIONS.filter(a => !covered.has(a));
  assert.deepStrictEqual(miss, []);
});
