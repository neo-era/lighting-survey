// K9 (giả lập Sheet nguồn): chạy song song — job sheet-import CHỈ THÊM dòng ID mới, không xoá/ghi đè;
// khác đi → sheet_xung_dot; Sheet trống / mất cột ID / ô sai → không đổi gì, mã 6/4. Bản mới không gọi Google.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const codec = require('../src/codec');
const { Book } = require('../src/book');
const { startServer, HEADER, MAIN } = require('./helpers');
const { run } = require('../tools/sheet-sync');
const { isGoogleHost } = require('../src/main');

let S, T, TH;
const apiCalls = [];   // mọi fetch ra ngoài của ls-api (phải rỗng)
const fetchLog = [];   // fetch của job (tới Google giả lập)
const MANIFEST = [{ gid: 111, name: 'Hung' }, { gid: 1918026795, name: 'SuCo' }, { gid: 222, name: 'TaiKhoan' }, { gid: 1161779807, name: 'LichSu' }, { gid: 333, name: 'DiaBan' }];
let sheet = {};                                   // Sheet "bản cũ" giả lập: tab → hàng (chuỗi hiển thị)
let rawCsv = {};                                  // ép CSV thô cho ca lỗi
const toCsv = rows => codec.renderPubCsv(new Book({ id: 'x', name: 'x', sheets: [{ gid: 1, name: 'x', rows }] }).sheets[0]);
const row = (id, name, extra) => { const r = Array(19).fill(''); r[0] = id; r[1] = name; r[2] = '10,85'; r[3] = '106,66'; r[5] = 'Ngô Kim Hùng'; r[6] = '1'; r[7] = '7-AHD_H1074 LDT'; r[17] = 'Lê Đức Thọ'; r[18] = 'Phường An Hội Đông'; Object.assign(r, extra || {}); while (r.length && r[r.length - 1] === '') r.pop(); return r; };

async function jobFetch(url, init = {}) {
  if (url.startsWith('http://ls-api')) {
    const u = new URL(url);
    const r = await S.app.inject({ method: init.method || 'GET', url: u.pathname, headers: init.headers, payload: init.body });
    return new Response(r.body, { status: r.statusCode, headers: { 'content-type': r.headers['content-type'] || 'application/json' } });
  }
  fetchLog.push(url);
  const gid = (url.match(/gid=(\d+)/) || [])[1];
  const m = MANIFEST.find(x => String(x.gid) === gid);
  if (!m) return new Response('no', { status: 404, headers: { 'content-type': 'text/html' } });
  if (rawCsv[m.name] !== undefined) return new Response(rawCsv[m.name], { headers: { 'content-type': 'text/csv' } });
  if (!sheet[m.name]) return new Response('<html>', { status: 400, headers: { 'content-type': 'text/html' } });
  return new Response(toCsv(sheet[m.name]), { headers: { 'content-type': 'text/csv' } });
}
const sync = () => run({ manifest: MANIFEST, book: MAIN, pubKey: '2PACX-MAIN', apiUrl: 'http://ls-api:3000', syncKey: 'k-test-sync', fetch: jobFetch });
const hungCsv = async () => (await S.app.inject({ method: 'GET', url: '/api/csv/Hung' })).body;
const meta = async id => (await S.sql("SELECT nguon, nhap_luc FROM dong_du_lieu WHERE bang='Hung' AND \"ID\"=$1", [id])).rows;

test.before(async () => {
  S = await startServer('ls_sync', undefined, { fetch: async u => { apiCalls.push(u); throw new Error('ls-api không được ra mạng'); } });
  T = (await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' })).token;
  TH = (await S.gas({ action: 'login', username: 'hung', password: 'Hung@123' })).token;
  // Sheet ban đầu = đúng như máy chủ đã nạp
  const hung = codec.parseCsv(await hungCsv()).map(r => { while (r.length && r[r.length - 1] === '') r.pop(); return r; });
  sheet = { Hung: hung, SuCo: [['ID', 'Thời gian', 'Tên trụ', 'ID trụ', 'Lat', 'Lon', 'Tủ điều khiển', 'Đường', 'Phường/Xã', 'Loại sự cố', 'Mức độ', 'Mô tả', 'Ảnh', 'Người báo cáo', 'Trạng thái', 'Người xử lý', 'Ghi chú xử lý']],
    DiaBan: codec.parseCsv((await S.app.inject({ method: 'GET', url: '/api/csv?u=' + encodeURIComponent('https://docs.google.com/spreadsheets/d/' + MAIN + '/gviz/tq?tqx=out:csv&sheet=Hung') })).body).slice(0, 0).concat([['sheet', 'label'], ['Hung', 'Gò Vấp']]) };
});
test.after(async () => { await S.app.close(); });

test('K9.1 Sheet không đổi → không thêm, không xung đột (chạy lặp)', async () => {
  for (let i = 0; i < 2; i++) {
    const r = await sync();
    assert.strictEqual(r.code, 0, JSON.stringify(r.tabs));
    assert.strictEqual(r.added, 0);
  }
  assert.strictEqual((await S.sql('SELECT count(*)::int n FROM sheet_xung_dot')).rows[0].n, 0);
});

test('K9.2 thêm dòng ở bản cũ → có ở bản mới, nguon=sheet, có nhap_luc; chạy lại không trùng', async () => {
  sheet.Hung.push(row('Q_SHEET_3', 'D3'));
  const r = await sync();
  assert.strictEqual(r.code, 0); assert.strictEqual(r.added, 1);
  const m = await meta('Q_SHEET_3');
  assert.strictEqual(m.length, 1); assert.strictEqual(m[0].nguon, 'sheet'); assert.ok(m[0].nhap_luc);
  assert.match(await hungCsv(), /\r\nQ_SHEET_3,D3,"10,85","106,66"/);
  // kiểu như Sheet: Lat là số
  const v = (await S.sql("SELECT vals FROM dong_du_lieu WHERE \"ID\"='Q_SHEET_3'")).rows[0].vals;
  assert.strictEqual(v[2], 10.85);
  assert.strictEqual((await sync()).added, 0);
  assert.strictEqual((await meta('Q_SHEET_3')).length, 1);
});

test('K9.3 thêm ở bản mới → ID "M-"+UUID, nguon=app, chỉ ở máy chủ (không gọi ra ngoài)', async () => {
  const r = await S.gas({ action: 'full_update', sheet: 'Hung', id: '', tenTru: 'MOI_APP', lat: '10,86', lon: '106,67', clientEpochSeen: Date.now() }, T);
  assert.strictEqual(r.status, 'ok', JSON.stringify(r));
  const q = (await S.sql("SELECT \"ID\", nguon FROM dong_du_lieu WHERE bang='Hung' AND vals->>1='MOI_APP'")).rows;
  assert.strictEqual(q.length, 1); assert.match(q[0].ID, /^M-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); assert.strictEqual(q[0].nguon, 'app');
  assert.ok(!sheet.Hung.some(x => x[1] === 'MOI_APP'), 'Sheet không đổi');
  assert.deepStrictEqual(apiCalls, [], 'ls-api không gọi ra mạng');
  // sync sau đó KHÔNG xoá dòng chỉ có ở máy chủ
  await sync();
  assert.strictEqual((await S.sql("SELECT count(*)::int n FROM dong_du_lieu WHERE vals->>1='MOI_APP'")).rows[0].n, 1);
});

test('K9.4 ID mới của sự cố / bảo trì / nhiệm vụ là M-UUID (không trùng SC_001… của Sheet)', async () => {
  const a = await S.gas({ action: 'report_suco', tenTru: 'D1', loaiSuCo: 'toi', moTa: 'x' }, T);
  const b = await S.gas({ action: 'create_bao_tri', tenTru: 'D1', loai: 'thay_den', chuKy: 12, lanCuoi: '2026-01-01' }, T);
  const c = await S.gas({ action: 'create_nhiem_vu', nguoiGiao: 'admin', nguoiNhan: 'hung', moTa: 'y', khuVuc: 'Hung' }, T);
  for (const x of [a, b, c]) assert.match(String(x.id), /^M-[0-9a-f-]{36}$/, JSON.stringify(x));
});

test('K9.5 Sheet sửa dòng đã nhập → máy chủ giữ nguyên + 1 mục sheet_xung_dot; dòng không ID → xung đột, không nhập', async () => {
  const before = await hungCsv();
  const i = sheet.Hung.findIndex(x => x[0] === 'Q_1');
  sheet.Hung[i] = sheet.Hung[i].slice(); sheet.Hung[i][4] = 'sửa ở bản cũ';
  sheet.Hung.push(row('', 'KHONG_ID'));
  for (let k = 0; k < 2; k++) {
    const r = await sync();
    assert.strictEqual(r.code, 0); assert.strictEqual(r.added, 0);
    const h = r.tabs.find(t => t.tab === 'Hung'); assert.strictEqual(h.conflicts, 1); assert.strictEqual(h.emptyId, 1);
  }
  assert.strictEqual(await hungCsv(), before, 'máy chủ không đổi');
  const x = (await S.sql("SELECT id, trang_thai, dong_sheet, dong_may_chu FROM sheet_xung_dot WHERE bang='Hung' ORDER BY id")).rows;
  assert.strictEqual(x.length, 2, 'chạy lặp không sinh mục trùng');
  const q1 = x.find(y => y.id === 'Q_1');
  assert.strictEqual(q1.trang_thai, 'cho'); assert.strictEqual(q1.dong_sheet[4], 'sửa ở bản cũ'); assert.strictEqual(q1.dong_may_chu[4] || '', '');
  assert.match(x.find(y => y.id !== 'Q_1').id, /^\(trống\)#[0-9a-f]{12}$/);
});

test('K9.5b dòng không ID đã có y hệt trên máy chủ (nạp lần đầu) → không báo; sửa nó ở Sheet → báo', async () => {
  // máy chủ đã có 1 dòng không ID (vd Quan1 nạp từ Sheet), Sheet giữ nguyên dòng đó
  const r0 = row('', 'CU_KHONG_ID');
  await S.gas({ action: 'batch_import', sheet: 'Hung', rows: [r0.concat(Array(31 - r0.length).fill(''))] }, T);
  sheet.Hung.push(r0);
  const before = (await S.sql("SELECT count(*)::int n FROM sheet_xung_dot WHERE trang_thai='cho'")).rows[0].n;
  let r = await sync();
  assert.strictEqual(r.code, 0, JSON.stringify(r.tabs[0])); assert.strictEqual(r.added, 0);
  assert.strictEqual((await S.sql("SELECT count(*)::int n FROM sheet_xung_dot WHERE trang_thai='cho'")).rows[0].n, before, 'dòng không ID đã có → không báo');
  const k = sheet.Hung.length - 1; sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'sửa dòng không ID';
  r = await sync();
  assert.strictEqual((await S.sql("SELECT count(*)::int n FROM sheet_xung_dot WHERE trang_thai='cho'")).rows[0].n, before + 1);
  sheet.Hung[k] = r0; await sync();
});

test('K9.6 Sheet xoá trắng / mất cột ID / ô sai / không đọc được → không đổi gì, mã 6 hoặc 4', async () => {
  const before = await hungCsv();
  const xd0 = (await S.sql('SELECT count(*)::int n FROM sheet_xung_dot')).rows[0].n;
  const keep = sheet.Hung;
  const cases = [
    ['chỉ còn tiêu đề', () => { sheet.Hung = [keep[0]]; }, 6],
    ['CSV rỗng', () => { rawCsv.Hung = ''; }, 6],
    ['mất cột ID', () => { sheet.Hung = keep.map((r, i) => i ? r : ['Mã'].concat(r.slice(1))); }, 6],
    ['ô ngoài cột tiêu đề', () => { sheet.Hung = keep.concat([row('Q_W', 'W').concat(Array(20).fill('')).concat(['thừa'])]); }, 4],
    ['CSV hỏng (dấu phẩy thập phân không bọc nháy)', () => { rawCsv.Hung = toCsv(keep) + '\r\nQ_BAD,X,10,85,106,66'; }, 4],
    ['tiêu đề khác máy chủ', () => { sheet.Hung = keep.map((r, i) => i ? r : r.concat(['Cột mới'])); }, 4],
    ['không đọc được Sheet', () => { sheet.Hung = null; }, 4],
  ];
  for (const [name, set, code] of cases) {
    sheet.Hung = keep; delete rawCsv.Hung; set();
    const r = await sync();
    assert.strictEqual(r.code, code, name + ': ' + JSON.stringify(r.tabs.find(t => t.tab === 'Hung')));
    assert.strictEqual(await hungCsv(), before, name + ': máy chủ phải giữ nguyên');
  }
  sheet.Hung = keep; delete rawCsv.Hung;
  assert.strictEqual((await S.sql('SELECT count(*)::int n FROM sheet_xung_dot')).rows[0].n, xd0);
});

test('K9.7 không đọc tab tài khoản/nhật ký qua link công khai; tab không có cột ID → bỏ qua, liệt kê', async () => {
  fetchLog.length = 0;
  const r = await sync();
  assert.ok(!fetchLog.some(u => /gid=(222|1161779807)\b/.test(u)), fetchLog.join('\n'));
  const d = r.tabs.find(t => t.tab === 'DiaBan'); assert.strictEqual(d.status, 'no_id');
  assert.ok(!r.tabs.some(t => t.tab === 'TaiKhoan' || t.tab === 'LichSu'));
});

test('K9.8 "Dữ liệu từ bản cũ cần xem": chỉ quản trị; Lấy theo Sheet / Giữ bản máy chủ + nhật ký', async () => {
  assert.strictEqual((await S.gas({ action: 'list_sheet_xung_dot' }, TH)).status, 'forbidden');
  assert.strictEqual((await S.gas({ action: 'list_sheet_xung_dot' })).status, 'auth_required');
  let l = await S.gas({ action: 'list_sheet_xung_dot' }, T);
  assert.strictEqual(l.status, 'ok');
  const q1 = l.items.find(x => x.id === 'Q_1'), noid = l.items.find(x => /^\(trống\)/.test(x.id));
  // Lấy theo Sheet → dòng máy chủ = dòng Sheet; lần sync sau không sinh lại
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: q1.stt, choice: 'lay_sheet' }, T)).status, 'ok');
  assert.match(await hungCsv(), /\r\nQ_1,D1,[^\r]*sửa ở bản cũ/);
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: q1.stt, choice: 'giu_may_chu' }, T)).status, 'error', 'đã xử lý thì không xử lý lại');
  // Giữ bản máy chủ cho dòng không ID → không nhập
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: noid.stt, choice: 'giu_may_chu' }, T)).status, 'ok');
  await sync();
  l = await S.gas({ action: 'list_sheet_xung_dot' }, T);
  assert.strictEqual(l.items.length, 0, JSON.stringify(l.items));
  const all = (await S.gas({ action: 'list_sheet_xung_dot', all: true }, T)).items;
  assert.deepStrictEqual(all.map(x => x.trang_thai).sort(), ['giu_may_chu', 'lay_sheet']);
  const log = (await S.rows('LichSu')).map(r => r[2]);
  assert.ok(log.includes('xung_dot_lay_sheet') && log.includes('xung_dot_giu_may_chu'), log.join(','));
  // Sheet đổi tiếp dòng không ID → nội dung khác = mục mới chờ xem
  const k = sheet.Hung.findIndex(x => x[1] === 'KHONG_ID'); sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'ghi chú mới';
  await sync();
  assert.strictEqual((await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.length, 1);
});

test('K9.9 ls-api từ chối gọi Google; job thiếu khoá đồng bộ bị chặn', async () => {
  for (const u of ['https://docs.google.com/x', 'https://script.google.com/macros/s/x/exec', 'https://www.googleapis.com/drive/v3', 'https://lh3.googleusercontent.com/d/x', 'https://drive.google.com/uc?id=1'])
    assert.ok(isGoogleHost(u), u);
  assert.ok(!isGoogleHost('https://api.github.com/repos'));
  const r = await S.app.inject({ method: 'POST', url: '/internal/sheet-sync', headers: { 'x-sync-key': 'sai' }, payload: '{}' });
  assert.strictEqual(r.statusCode, 403);
});

test('K9.10 "Giữ bản máy chủ" rồi Sheet sửa tiếp dòng đó → mở lại chờ xem; cùng nội dung → giữ trạng thái', async () => {
  const i = sheet.Hung.findIndex(x => x[0] === 'Q_2');
  sheet.Hung[i] = sheet.Hung[i].slice(); sheet.Hung[i][4] = 'lần 1';
  await sync();
  let it = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_2');
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: it.stt, choice: 'giu_may_chu' }, T)).status, 'ok');
  await sync();
  assert.ok(!(await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.some(x => x.id === 'Q_2'), 'cùng nội dung → vẫn đã xử lý');
  sheet.Hung[i] = sheet.Hung[i].slice(); sheet.Hung[i][4] = 'lần 2';
  await sync();
  it = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_2');
  assert.ok(it && it.trang_thai === 'cho' && it.dong_sheet[4] === 'lần 2');
  assert.doesNotMatch(await hungCsv(), /lần [12]/, 'máy chủ vẫn giữ bản của mình');
});

test('K9.11 (ca D) xoá ở bản mới một trụ gốc Sheet → job KHÔNG thêm lại; đổi ID → ID cũ không hiện lại', async () => {
  // xoá Q_SHEET_3 (nhập từ Sheet ở K9.2) trên bản mới
  assert.strictEqual((await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_SHEET_3', tenTru: 'D3', clientEpochSeen: Date.now() }, T)).status, 'ok');
  // đổi ID của D2 (Q_2) trên bản mới
  const q2 = sheet.Hung.find(x => x[0] === 'Q_2');
  sheet.Hung.push(row('Q_RENAME', 'DOI_ID'));
  await sync();                                            // Q_RENAME vào máy chủ
  // bản mới đổi ID của dòng (sửa theo tên, ID để trống → ô ID bị xoá)
  assert.strictEqual((await S.gas({ action: 'full_update', sheet: 'Hung', id: '', tenTru: 'DOI_ID', ghiChu: 'đổi ID', clientEpochSeen: Date.now() }, T)).status, 'ok');
  assert.ok(!/\r\nQ_RENAME,/.test(await hungCsv()) && /DOI_ID,[^\r]*đổi ID/.test(await hungCsv()));
  for (let i = 0; i < 2; i++) {
    const r = await sync();
    assert.strictEqual(r.added, 0, 'không thêm lại: ' + JSON.stringify(r.tabs.find(t => t.tab === 'Hung')));
  }
  const csv = await hungCsv();
  assert.ok(!csv.includes('Q_SHEET_3'), 'dòng đã xoá không quay lại');
  assert.ok(!/\r\nQ_RENAME,/.test(csv), 'ID cũ không hiện lại');
  assert.ok(q2);
  assert.ok(!(await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.some(x => x.id === 'Q_SHEET_3' || x.id === 'Q_RENAME'), 'Sheet không đổi → không báo');
  // Sheet SỬA dòng đã bị xoá ở bản mới → báo (lý do: đã xoá trên máy chủ), vẫn không tự thêm
  const k = sheet.Hung.findIndex(x => x[0] === 'Q_SHEET_3'); sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'bản cũ sửa sau khi bản mới xoá';
  const r = await sync();
  assert.strictEqual(r.added, 0);
  const it = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_SHEET_3');
  assert.ok(it && it.ly_do === 'da_xoa_tren_may_chu' && it.dong_may_chu === null && it.dong_sheet_cu, JSON.stringify(it));
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: it.stt, choice: 'giu_may_chu' }, T)).status, 'ok');
  await sync();
  assert.ok(!(await hungCsv()).includes('Q_SHEET_3'));
});

test('K9.12 (ca E) sửa ở bản mới dòng gốc Sheet → KHÔNG báo xung đột; Sheet sửa sau đó → báo đủ 3 bản + cảnh báo máy chủ đã sửa', async () => {
  sheet.Hung.push(row('Q_E', 'E1'));
  await sync();
  assert.strictEqual((await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_E', tenTru: 'E1', ghiChu: 'sửa ở bản mới', clientEpochSeen: Date.now() }, T)).status, 'ok');
  for (let i = 0; i < 2; i++) await sync();
  assert.ok(!(await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.some(x => x.id === 'Q_E'), 'bản mới sửa, Sheet không đổi → không phải xung đột');
  assert.match(await hungCsv(), /Q_E,E1,[^\r]*sửa ở bản mới/);
  const k = sheet.Hung.findIndex(x => x[0] === 'Q_E'); sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'sửa ở bản cũ';
  await sync();
  const it = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_E');
  assert.ok(it, 'Sheet đổi → báo');
  assert.strictEqual(it.dong_sheet_cu[4] || '', '');
  assert.strictEqual(it.dong_sheet[4], 'sửa ở bản cũ');
  assert.strictEqual(it.dong_may_chu[4], 'sửa ở bản mới');
  assert.strictEqual(it.may_chu_da_sua, true);
  assert.match(await hungCsv(), /sửa ở bản mới/, 'chưa xử lý → máy chủ giữ nguyên');
});

test('K9.13 ID trùng: "Lấy theo Sheet" sửa ĐÚNG dòng thứ 2; không tìm thấy → từ chối rõ ràng', async () => {
  sheet.Hung.push(row('Q_DUP', 'DUP_A'), row('Q_DUP', 'DUP_B'));
  await sync();
  const csv0 = await hungCsv();
  assert.ok(csv0.includes('DUP_A') && csv0.includes('DUP_B'));
  const k = sheet.Hung.findIndex(x => x[1] === 'DUP_B'); sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'sửa dòng trùng thứ 2';
  await sync();
  const it = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_DUP#2');
  assert.ok(it, 'mục Q_DUP#2');
  const rs = await S.gas({ action: 'resolve_sheet_xung_dot', stt: it.stt, choice: 'lay_sheet' }, T);
  assert.strictEqual(rs.status, 'ok', JSON.stringify(rs));
  const rows = (await S.rows('Hung')).filter(x => x[0] === 'Q_DUP');
  assert.deepStrictEqual(rows.map(x => [x[1], x[4] || '']), [['DUP_A', ''], ['DUP_B', 'sửa dòng trùng thứ 2']]);
  // dòng thứ 2 bị xoá trên máy chủ trước khi bấm → từ chối
  const j = sheet.Hung.findIndex(x => x[1] === 'DUP_B'); sheet.Hung[j] = sheet.Hung[j].slice(); sheet.Hung[j][4] = 'lần 2';
  await sync();
  const it2 = (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.find(x => x.id === 'Q_DUP#2');
  assert.strictEqual((await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_DUP', tenTru: 'DUP_B', clientEpochSeen: Date.now() }, T)).status, 'ok');
  const rr = await S.gas({ action: 'resolve_sheet_xung_dot', stt: it2.stt, choice: 'lay_sheet' }, T);
  assert.strictEqual(rr.status, 'error'); assert.match(rr.message, /Không tìm thấy dòng Q_DUP#2/);
});

test('K9.14 /internal/sheet-sync từ chối tab tài khoản/nhật ký kể cả khi gọi thẳng', async () => {
  for (const tab of ['TaiKhoan', 'LichSu', 'Setting']) {
    const r = await S.app.inject({ method: 'POST', url: '/internal/sheet-sync', headers: { 'x-sync-key': 'k-test-sync' }, payload: JSON.stringify({ tab, csv: 'Tên đăng nhập,Mật khẩu\r\nx,y', style: 'pub' }) });
    assert.strictEqual(JSON.parse(r.body).status, 'deny', tab);
  }
  assert.ok(!(await S.rows('TaiKhoan')).some(x => x[0] === 'x'));
});

test('K9.15 dòng KHÔNG ID: bản mới sửa → 0 mục; Sheet đổi → 1 mục, không có đường thêm trùng', async () => {
  const base = row('', 'QUAN1_KHONG_ID');
  await S.gas({ action: 'batch_import', sheet: 'Hung', rows: [base.concat(Array(31 - base.length).fill(''))] }, T);
  sheet.Hung.push(base);
  await sync();                                                     // ghi nhận ảnh chụp dòng không ID
  const pend = async () => (await S.gas({ action: 'list_sheet_xung_dot' }, T)).items.filter(x => x.ly_do === 'khong_id');
  const n0 = (await pend()).length;
  // bản mới sửa dòng đó (theo tên, không ID)
  assert.strictEqual((await S.gas({ action: 'full_update', sheet: 'Hung', id: '', tenTru: 'QUAN1_KHONG_ID', ghiChu: 'sửa ở bản mới', clientEpochSeen: Date.now() }, T)).status, 'ok');
  for (let i = 0; i < 2; i++) await sync();
  assert.strictEqual((await pend()).length, n0, 'bản mới sửa dòng không ID → không sinh mục');
  // Sheet đổi chính dòng đó → đúng 1 mục, lặp không sinh thêm
  const k = sheet.Hung.findIndex(x => x[1] === 'QUAN1_KHONG_ID'); sheet.Hung[k] = sheet.Hung[k].slice(); sheet.Hung[k][4] = 'sửa ở bản cũ';
  for (let i = 0; i < 2; i++) await sync();
  const items = (await pend()).filter(x => x.dong_sheet[1] === 'QUAN1_KHONG_ID');
  assert.strictEqual(items.length, 1);
  const count = async () => (await S.rows('Hung')).filter(x => x[1] === 'QUAN1_KHONG_ID').length;
  const c0 = await count();
  const r = await S.gas({ action: 'resolve_sheet_xung_dot', stt: items[0].stt, choice: 'lay_sheet' }, T);
  assert.strictEqual(r.status, 'error'); assert.match(r.message, /không có ID/);
  assert.strictEqual(await count(), c0, 'không thêm trụ trùng');
  assert.strictEqual((await S.gas({ action: 'resolve_sheet_xung_dot', stt: items[0].stt, choice: 'giu_may_chu' }, T)).status, 'ok');
  await sync();
  assert.ok(!(await pend()).some(x => x.dong_sheet[1] === 'QUAN1_KHONG_ID'), 'đã bỏ qua → không báo lại');
  assert.strictEqual(await count(), c0);
});
