// Giao diện bản máy chủ: generateId → M-UUID; bảng so cột "Dữ liệu từ bản cũ cần xem"; dòng nhỏ chạy song song.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

function load() {
  const ctx = { window: {}, document: { getElementById: () => null, querySelector: () => null }, setInterval: () => 0, clearInterval: () => {}, crypto: require('crypto').webcrypto, console };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext('function generateId(){ return "Q1_20261227T101010000000"; }', ctx);   // như index.html (khai báo hàm toàn cục)
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'deploy', 'ls-shim-end.js'), 'utf8'), ctx);
  return ctx;
}
test('generateId của app bị thay bằng M- + UUID v4', () => {
  const c = load();
  const ids = new Set(Array.from({ length: 50 }, () => vm.runInContext('generateId()', c)));
  assert.strictEqual(ids.size, 50);
  for (const id of ids) assert.match(id, /^M-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('so cột 3 bản (Sheet lúc nhập / bây giờ / máy chủ); cảnh báo máy chủ đã sửa; dòng không ID; chống chèn HTML', () => {
  const c = load();
  const d = vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'Tên trụ', 'Ghi chú'], dong_sheet_cu: ['Q_1', 'D1', ''], dong_may_chu: ['Q_1', 'D1', 'máy chủ sửa'], dong_sheet: ['Q_1', 'D1', '<b>x</b>'], may_chu_da_sua: true });
  assert.match(d, /Sheet lúc nhập<\/th><th>Sheet bây giờ<\/th><th>Máy chủ hiện tại/);
  assert.match(d, /Ghi chú/); assert.doesNotMatch(d, /<td>Tên trụ/); assert.match(d, /&lt;b&gt;x&lt;\/b&gt;/); assert.match(d, /máy chủ sửa/);
  assert.match(d, /GHI ĐÈ chỉnh sửa ở máy chủ/);
  assert.doesNotMatch(vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'G'], dong_sheet_cu: ['Q', ''], dong_may_chu: ['Q', ''], dong_sheet: ['Q', 'x'] }), /GHI ĐÈ/);
  assert.match(vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'G'], dong_sheet_cu: ['Q', ''], dong_may_chu: null, dong_sheet: ['Q', 'x'], ly_do: 'da_xoa_tren_may_chu' }), /đã xoá ở bản mới/);
  const n = vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'Tên trụ'], dong_may_chu: null, dong_sheet: ['', 'KHONG_ID'] });
  assert.match(n, /KHONG_ID/); assert.doesNotMatch(n, /<td>ID</);
});
test('mục dòng không ID: không có nút "Lấy theo Sheet" (tránh trùng trụ), chỉ "Bỏ qua"', () => {
  const c = load(); const box = { innerHTML: '' };
  c.document.getElementById = id => (id === 'xdList' ? box : null);
  vm.runInContext('__xd', c).items = [
    { stt: 1, bang: 'Quan1', id: '(trống)#abc', ly_do: 'khong_id', luc: '2026-12-27T00:00:00Z', tieu_de: ['ID', 'Tên trụ'], dong_sheet: ['', 'X'], dong_may_chu: null },
    { stt: 2, bang: 'Hung', id: 'Q_1', ly_do: 'sheet_doi', luc: '2026-12-27T00:00:00Z', tieu_de: ['ID', 'G'], dong_sheet: ['Q_1', 'a'], dong_sheet_cu: ['Q_1', ''], dong_may_chu: ['Q_1', ''] }];
  vm.runInContext('__xdRender()', c);
  const parts = box.innerHTML.split('<div class="xd-it">');
  assert.doesNotMatch(parts[1], /lay_sheet/); assert.match(parts[1], /Bỏ qua/); assert.match(parts[1], /tránh trùng trụ/);
  assert.match(parts[2], /lay_sheet/);
});

test('build-frontend parallel: dòng nhỏ "Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ", không có băng rôn BẢN THỬ', () => {
  const root = '/tmp/ls-fe-test-root'; fs.rmSync(root, { recursive: true, force: true });
  const out = path.join(root, 'site', 'khaosat');
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'cu.txt'), 'bản trước');
  execFileSync('bash', [path.join(__dirname, '..', 'deploy', 'build-frontend.sh'), path.join(__dirname, '..', '..'), out, 'parallel'], { stdio: 'pipe' });
  // không phục vụ script dòng lệnh gọi GAS / công cụ / tệp dữ liệu; bản trước nằm ngoài thư mục site
  for (const f of ['fill-marker-goc.js', 'import-excel.js', 'import-lamp-poles.js', 'import-q3-cabinets.js', 'update-lamp-match.js', 'record-trailer.js', 'gas-khaosat.js', 'package.json', 'server', 'tests', 'tools'])
    assert.ok(!fs.existsSync(path.join(out, f)), 'không được có ' + f);
  assert.ok(fs.existsSync(path.join(out, 'sw.js')) && fs.existsSync(path.join(out, 'src')));
  assert.ok(!fs.existsSync(out + '.old'), 'không còn khaosat.old cạnh site');
  assert.strictEqual(fs.readFileSync(path.join(root, 'site-prev', 'khaosat', 'cu.txt'), 'utf8'), 'bản trước');
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(html, /id="lsServerNote"[^>]*>Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ</);
  assert.doesNotMatch(html, /lsTrialBanner/);
  assert.match(html, /const KHAOSAT_GAS_URL = '\/api\/gas'/);
  assert.ok(fs.existsSync(path.join(out, 'ls-shim-end.js')));
  fs.rmSync(root, { recursive: true, force: true });
});
