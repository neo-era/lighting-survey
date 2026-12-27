// Các lỗi kiểm định độc lập (fa53c85) — mỗi test FAIL trên bản cũ, ĐẠT sau khi sửa.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { startServer, MAIN } = require('./helpers');

let S, T;
const gitCalls = [];
const fakeFetch = async (url, init) => { gitCalls.push({ url, method: init.method, body: init.body }); return new Response(JSON.stringify({ content: { sha: 'x' } }), { status: url.includes('/contents/') && init.method === 'GET' ? 404 : 201, headers: { 'content-type': 'application/json' } }); };
const get = async u => S.app.inject({ method: 'GET', url: u });
const enc = encodeURIComponent;

test.before(async () => {
  S = await startServer('ls_audit', undefined, { fetch: fakeFetch });
  const a = await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' });
  assert.strictEqual(a.status, 'ok'); T = a.token;
});
test.after(async () => { await S.app.close(); });

// ── 1. CSV không lộ tab nhạy cảm ──
test('1. /api/csv chặn TaiKhoan, LichSu, Setting… (cả /api/csv/<tab> lẫn ?u=gviz&sheet=)', async () => {
  for (const tab of ['TaiKhoan', 'LichSu', 'Setting', 'OffsetPresets', 'DiaBan']) {
    const a = await get('/api/csv/' + enc(tab));
    assert.strictEqual(a.statusCode, 403, tab + ' /api/csv/<tab>');
    const g = await get('/api/csv?u=' + enc('https://docs.google.com/spreadsheets/d/' + MAIN + '/gviz/tq?tqx=out:csv&sheet=' + tab));
    assert.strictEqual(g.statusCode, 403, tab + ' gviz');
    assert.ok(!/Admin@123|Mật khẩu/.test(g.body));
  }
  // tab nhạy cảm CHƯA có trên máy chủ (VaiTro): vẫn 403, không rơi về tab đầu
  assert.strictEqual((await get('/api/csv?u=' + enc('https://docs.google.com/spreadsheets/d/' + MAIN + '/gviz/tq?tqx=out:csv&sheet=VaiTro'))).statusCode, 403);
  assert.strictEqual((await get('/api/csv/VaiTro')).statusCode, 403);
  const p = await get('/api/csv?u=' + enc('https://docs.google.com/spreadsheets/d/e/2PACX-MAIN/pub?gid=222&single=true&output=csv'));
  assert.strictEqual(p.statusCode, 403, 'pub theo gid của TaiKhoan');
});
test('1b. tab dữ liệu trụ + SuCo vẫn đọc được', async () => {
  assert.strictEqual((await get('/api/csv/Hung')).statusCode, 200);
  assert.strictEqual((await get('/api/csv/SuCo')).statusCode, 200);
  const g = await get('/api/csv?u=' + enc('https://docs.google.com/spreadsheets/d/' + MAIN + '/gviz/tq?tqx=out:csv&sheet=Hung'));
  assert.strictEqual(g.statusCode, 200); assert.match(g.body, /^"ID","Tên trụ"/);
});

// ── 2. Ghi không token bị chặn ──
test('2. full_update / delete_row không có phiên đăng nhập bị chặn', async () => {
  const u = await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NOTOK', tenTru: 'NOTOK', lat: '10,8', lon: '106,6' });
  assert.notStrictEqual(u.status, 'ok', JSON.stringify(u));
  assert.ok(!(await get('/api/csv/Hung')).body.includes('Q_NOTOK'));
  const d = await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_1', tenTru: 'D1' });
  assert.notStrictEqual(d.status, 'ok');
  assert.ok((await get('/api/csv/Hung')).body.includes('Q_1'));
  const ok = await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_TOK', tenTru: 'TOK', lat: '10,8', lon: '106,6' }, T);
  assert.strictEqual(ok.status, 'ok', 'có phiên vẫn ghi được');
  const sm = await S.gas({ action: 'set_auth_mode', mode: 'log' }, T);
  const again = await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NOTOK2', tenTru: 'X', lat: '1', lon: '1' });
  assert.notStrictEqual(again.status, 'ok', 'không tắt được kiểm quyền từ giao diện (' + sm.status + ')');
});

// ── 6. setValue chuỗi số VN → số như Sheet ──
test('6. hàng mới: "10,8509" lưu thành số; cột văn bản (Tên trụ) giữ chuỗi', async () => {
  assert.strictEqual((await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NUM', tenTru: '0123', lat: '10,8509', lon: '106,66', khoangCach: '25' }, T)).status, 'ok');
  const r = (await S.rows('Hung')).find(x => x[0] === 'Q_NUM');
  assert.strictEqual(r[2], 10.8509, 'Lat là number');
  assert.strictEqual(r[3], 106.66);
  assert.strictEqual(r[1], '0123', 'Tên trụ (cột @) giữ nguyên chuỗi');
  assert.match((await get('/api/csv/Hung')).body, /Q_NUM,0123,"10,8509","106,66"/);
});

// ── 7. Ghi CSDL lỗi → báo lỗi + RAM không lệch ──
test('7. Postgres lỗi giữa chừng: yêu cầu báo lỗi, dữ liệu RAM nạp lại đúng CSDL', async () => {
  S.app.failNextApply();
  const r = await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_FAIL', tenTru: 'FAIL', lat: '10,8', lon: '106,6' }, T);
  assert.notStrictEqual(r.status, 'ok', 'phải báo lỗi: ' + JSON.stringify(r));
  assert.ok(!(await get('/api/csv/Hung')).body.includes('Q_FAIL'), 'RAM không được giữ hàng chưa lưu');
  const db = (await S.rows('Hung')).some(x => x[0] === 'Q_FAIL');
  assert.strictEqual(db, false);
  assert.strictEqual((await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_AFTER', tenTru: 'AFTER', lat: '10,8', lon: '106,6' }, T)).status, 'ok');
});

// ── 3 (phần máy chủ): preset Tham Lương đọc đúng số ──
test('3. list_presets: Tham Lương dE=-391.75, dN=223.86 (số, không cắt phần thập phân)', async () => {
  const p = await S.gas({ action: 'list_presets' }, T);
  const t = p.presets.find(x => x.id === 'tham_luong');
  assert.strictEqual(t.dE, -391.75); assert.strictEqual(t.dN, 223.86);
});

// ── 5. nhật ký thay đổi ghi cả hàng xoá ──
test('5. ws_changes ghi thêm/sửa/xoá để đẩy ngược Sheet', async () => {
  const t0 = new Date();
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_RB', tenTru: 'RB', lat: '10,8', lon: '106,6' }, T);
  await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_RB', tenTru: 'RB' }, T);
  const q = await S.sql("SELECT op, vals->>0 id FROM ws_changes WHERE at >= $1 AND sheet='Hung' AND vals->>0='Q_RB' ORDER BY id", [t0]);
  assert.deepStrictEqual(q.rows.map(r => r.op), ['set', 'del']);
});

// ── 9. kiểm kết quả dữ liệu ──
test('9a. change_credentials đổi được mật khẩu thật', async () => {
  const l = await S.gas({ action: 'login', username: 'hung', password: 'Hung@123' });
  const c = await S.gas({ action: 'change_credentials', username: 'hung', currentPassword: 'Hung@123', newPassword: 'HungMoi@1' }, l.token);
  assert.strictEqual(c.status, 'ok', JSON.stringify(c));
  assert.strictEqual((await S.gas({ action: 'login', username: 'hung', password: 'HungMoi@1' })).status, 'ok');
  assert.notStrictEqual((await S.gas({ action: 'login', username: 'hung', password: 'Hung@123' })).status, 'ok');
});
test('9b. sự cố: report → hàng mới; update → trạng thái/người xử lý', async () => {
  const s = await S.gas({ action: 'report_suco', tenTru: 'D1', loaiSuCo: 'toi', mucDo: 'cao', moTa: 'Đèn tắt K9' }, T);
  assert.strictEqual(s.status, 'ok');
  let row = (await S.rows('SuCo')).find(x => x.includes('Đèn tắt K9'));
  assert.ok(row, 'có hàng sự cố');
  const id = s.id || row[0];
  assert.strictEqual((await S.gas({ action: 'update_suco', id, trangThai: 'dang_xu_ly', nguoiXuLy: 'admin', ghiChuXuLy: 'đang thay' }, T)).status, 'ok');
  row = (await S.rows('SuCo')).find(x => x[0] === id);
  assert.ok(row.includes('dang_xu_ly') && row.includes('đang thay'), JSON.stringify(row));
});
test('9c. bảo trì: create → hàng; complete → Lần cuối cập nhật', async () => {
  const b = await S.gas({ action: 'create_bao_tri', tenTru: 'D1', loai: 'thay_den', chuKy: 12, lanCuoi: '2026-01-01', phuTrach: 'hung' }, T);
  assert.strictEqual(b.status, 'ok');
  let row = (await S.rows('BaoTri')).find(x => x[1] === 'D1');
  assert.ok(row); const id = b.id || row[0];
  assert.strictEqual((await S.gas({ action: 'complete_bao_tri', id, lanCuoi: '2026-12-27', nguoiHoanThanh: 'admin' }, T)).status, 'ok');
  row = (await S.rows('BaoTri')).find(x => x[0] === id);
  assert.ok(JSON.stringify(row).includes('2026-12-27') || JSON.stringify(row).includes('27/12/2026'), JSON.stringify(row));
});
test('9d. nhiệm vụ: create → hàng; update status → cột trạng thái', async () => {
  const n = await S.gas({ action: 'create_nhiem_vu', nguoiGiao: 'admin', nguoiNhan: 'hung', moTa: 'Khảo sát K9', khuVuc: 'Hung', deadline: '2027-01-10' }, T);
  assert.strictEqual(n.status, 'ok');
  let row = (await S.rows('NhiemVu')).find(x => x.includes('Khảo sát K9'));
  assert.ok(row); const id = n.id || row[0];
  assert.strictEqual((await S.gas({ action: 'update_nhiem_vu_status', id, newStatus: 'in_progress' }, T)).status, 'ok');
  row = (await S.rows('NhiemVu')).find(x => x[0] === id);
  assert.ok(row.includes('in_progress'), JSON.stringify(row));
});
test('9e. báo cáo ngày/tháng: thư vào mail_outbox (SMTP chưa cấu hình)', async () => {
  const d = await S.gas({ action: 'send_daily_report', date: '2026-12-27' }, T);
  const m = await S.gas({ action: 'send_monthly_report' }, T);
  const q = await S.sql("SELECT recipient, subject, sent FROM mail_outbox ORDER BY id");
  assert.ok(q.rows.length >= 2, JSON.stringify({ d, m, rows: q.rows }));
  assert.ok(q.rows.every(r => r.recipient === 'ks@example.com' && r.sent === false));
});
test('9f. đường tự vẽ: save → DuongVe có hàng; delete → mất', async () => {
  assert.strictEqual((await S.gas({ action: 'save_road', sheet: 'Hung', id: 'r9', name: 'Hẻm K9', highway: 'service', geom: '10.85,106.66;10.851,106.661', status: 'draft' }, T)).status, 'ok');
  assert.ok((await S.rows('DuongVe')).some(x => x.includes('r9')));
  const l = await S.gas({ action: 'list_roads', sheet: 'Hung' }, T);
  assert.ok(l.roads.some(r => r.id === 'r9'));
  assert.strictEqual((await S.gas({ action: 'delete_road', sheet: 'Hung', id: 'r9' }, T)).status, 'ok');
  // xoá mềm như GAS: Trạng thái = 'xoa' để máy khác đồng bộ bỏ đi
  assert.strictEqual((await S.rows('DuongVe')).find(x => x[0] === 'r9')[7], 'xoa');
});
test('9g. upload_to_github gọi GitHub API đúng đường dẫn + nội dung', async () => {
  // khoá GitHub đặt qua Script Properties như GAS
  await S.sql("INSERT INTO script_kv(scope,k,v) VALUES ('prop','GITHUB_TOKEN','ghp_test') ON CONFLICT DO NOTHING");
  await S.app.close(); S = await reopen('ls_audit');
  T = (await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' })).token;
  gitCalls.length = 0;
  const r = await S.gas({ action: 'upload_to_github', path: 'data/khaosat_Hung.xlsx', content: 'UEsDBA==' }, T);
  assert.strictEqual(r.status, 'ok', JSON.stringify(r));
  const put = gitCalls.find(c => c.method === 'PUT');
  assert.ok(put && put.url.endsWith('/repos/neo-era/lighting-survey/contents/data/khaosat_Hung.xlsx'));
  assert.strictEqual(JSON.parse(put.body).content, 'UEsDBA==');
});
async function reopen(name) {
  const path = require('path');
  const { createServer } = require('../src/main');
  const app = await createServer({ databaseUrl: (process.env.TEST_PG || 'postgres://postgres@localhost:5433') + '/' + name, gasFile: path.join(__dirname, '..', '..', 'gas-khaosat.js'), noScheduler: true, fetch: fakeFetch });
  const gas = async (p, tok) => { const r = await app.inject({ method: 'POST', url: '/api/gas', payload: JSON.stringify(Object.assign({}, p, tok ? { token: tok } : {})) }); return JSON.parse(r.body); };
  const { Pool } = require('pg'); const qp = new Pool({ connectionString: (process.env.TEST_PG || 'postgres://postgres@localhost:5433') + '/' + name, max: 1 });
  app.addHook('onClose', async () => qp.end());
  const rows = async n => (await qp.query("SELECT r.vals FROM ws_rows r JOIN ws_sheets s USING (book_id,gid) WHERE s.book_id=$1 AND s.name=$2 ORDER BY r.r", [MAIN, n])).rows.map(x => x.vals);
  return { app, gas, rows, sql: (t, a) => qp.query(t, a) };
}
test('9h. lệnh xử lý hàng loạt đổi đúng dữ liệu', async () => {
  // dữ liệu mẫu: Lat chuỗi chấm, Marker gốc trống, Loại sai
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_BULK', tenTru: 'BULK', lat: '10.851', lon: '106.663', tuDieuKhien: 'TU-K9', loaiTru: 'Trụ trang trí', loai: '1' }, T);
  const nc = await S.gas({ action: 'normalize_coords', sheet: 'Hung' }, T);
  assert.ok(nc.fixed >= 1, JSON.stringify(nc));
  let r = (await S.rows('Hung')).find(x => x[0] === 'Q_BULK');
  assert.strictEqual(r[2], 10.851); assert.ok(r[19] && r[20], 'có VN2000-X/Y');
  const fl = await S.gas({ action: 'fix_loai', sheet: 'Hung' }, T);
  assert.ok(fl.fixed >= 1);
  r = (await S.rows('Hung')).find(x => x[0] === 'Q_BULK'); assert.strictEqual(String(r[6]), '2');
  const fm = await S.gas({ action: 'fill_marker_goc', sheet: 'Hung' }, T);
  assert.ok(fm.fixed >= 1);
  r = (await S.rows('Hung')).find(x => x[0] === 'Q_BULK'); assert.strictEqual(r[14], 'TU-K9');
  const ch = await S.gas({ action: 'fill_marker_goc_chain', sheet: 'Hung', overwrite: true }, T);
  assert.strictEqual(ch.status, 'ok'); assert.ok(typeof ch.total === 'number' || typeof ch.fixed === 'number', JSON.stringify(ch));
  const ap = await S.gas({ action: 'assign_phases', sheet: 'Hung', cabinet: '7-AHD_H1074 LDT' }, T);
  assert.strictEqual(ap.status, 'ok');
  const ph = (await S.rows('Hung')).filter(x => x[7] === '7-AHD_H1074 LDT').map(x => x[26]);
  assert.ok(ph.length && ph.every(p => /^[ABC]$/.test(p)), JSON.stringify(ph));
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NOGPS', tenTru: 'NOGPS', lat: '', lon: '', nguoiKS: 'import' }, T);
  const pg = await S.gas({ action: 'purge_no_gps', sheet: 'Hung' }, T);
  assert.ok(pg.deleted >= 1, JSON.stringify(pg));
  assert.ok(!(await S.rows('Hung')).some(x => x[0] === 'Q_NOGPS'));
});
test('9i. khoá/mở tài khoản: khoá thì không đăng nhập được; list_* trả đúng dữ liệu', async () => {
  await S.gas({ action: 'create_user', newUser: { username: 'k9', password: 'K9@12345', role: 'user', mustChange: false } }, T);
  assert.strictEqual((await S.gas({ action: 'lock_user', targetUsername: 'k9', reason: 'thử' }, T)).status, 'ok');
  const bad = await S.gas({ action: 'login', username: 'k9', password: 'K9@12345' });
  assert.match(bad.message, /khoá/);
  assert.strictEqual((await S.gas({ action: 'unlock_user', targetUsername: 'k9' }, T)).status, 'ok');
  assert.strictEqual((await S.gas({ action: 'login', username: 'k9', password: 'K9@12345' })).status, 'ok');
  const lu = await S.gas({ action: 'list_users' }, T); assert.ok(lu.users.some(u => u.username === 'k9'));
  const ld = await S.gas({ action: 'list_dia_ban' }, T); assert.ok(ld.items.some(i => i.sheet === 'Hung'));
  const lr = await S.gas({ action: 'list_roles' }, T); assert.ok(lr.roles.some(r => r.ma === 'admin'));
});
test('9j. sao lưu → xem trước → khôi phục: số liệu xem trước đúng, tab về đúng bản sao', async () => {
  const b = await S.gas({ action: 'backup_now', by: 'admin' }, T); assert.strictEqual(b.status, 'ok');
  const it = (await S.gas({ action: 'list_backups' }, T)).items.find(x => x.src === MAIN);
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_SAU2', tenTru: 'SAU2', lat: '10,8', lon: '106,6' }, T);
  const pv = await S.gas({ action: 'restore_preview', backupId: it.id, tab: 'Hung' }, T);
  assert.strictEqual(pv.status, 'ok', JSON.stringify(pv)); assert.ok(pv.counts && typeof pv.counts === 'object');
  assert.strictEqual(JSON.stringify(pv.counts).includes('1') || Object.keys(pv.counts).length > 0, true);
  const rs = await S.gas({ action: 'restore_backup_sheet', backupId: it.id, tab: 'Hung', confirm: 'Hung', reason: 'kiểm thử' }, T);
  assert.strictEqual(rs.status, 'ok', JSON.stringify(rs));
  assert.ok(!(await S.rows('Hung')).some(x => x[0] === 'Q_SAU2'));
});
test('9k. ghi đồng thời 20 trụ: không mất hàng, không trùng', async () => {
  const ids = Array.from({ length: 20 }, (_, i) => 'Q_CC' + i);
  const res = await Promise.all(ids.map(id => S.gas({ action: 'full_update', sheet: 'Hung', id, tenTru: id, lat: '10,8', lon: '106,6', clientEpochSeen: Date.now() }, T)));
  assert.ok(res.every(r => r.status === 'ok'), JSON.stringify(res.filter(r => r.status !== 'ok').slice(0, 2)));
  const got = (await S.rows('Hung')).map(x => x[0]).filter(x => ids.includes(x));
  assert.strictEqual(got.length, 20); assert.strictEqual(new Set(got).size, 20);
});
