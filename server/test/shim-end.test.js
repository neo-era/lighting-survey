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
test('so cột: chỉ hiện cột khác; dòng không ID hiện mọi ô có dữ liệu; chống chèn HTML', () => {
  const c = load();
  const d = vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'Tên trụ', 'Ghi chú'], dong_may_chu: ['Q_1', 'D1', ''], dong_sheet: ['Q_1', 'D1', '<b>x</b>'] });
  assert.match(d, /Ghi chú/); assert.doesNotMatch(d, /Tên trụ/); assert.match(d, /&lt;b&gt;x&lt;\/b&gt;/);
  const n = vm.runInContext('__xdDiff', c)({ tieu_de: ['ID', 'Tên trụ'], dong_may_chu: null, dong_sheet: ['', 'KHONG_ID'] });
  assert.match(n, /KHONG_ID/); assert.doesNotMatch(n, />ID</);
});
test('build-frontend parallel: dòng nhỏ "Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ", không có băng rôn BẢN THỬ', () => {
  const out = '/tmp/ls-fe-test';
  execFileSync('bash', [path.join(__dirname, '..', 'deploy', 'build-frontend.sh'), path.join(__dirname, '..', '..'), out, 'parallel'], { stdio: 'pipe' });
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(html, /id="lsServerNote"[^>]*>Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ</);
  assert.doesNotMatch(html, /lsTrialBanner/);
  assert.match(html, /const KHAOSAT_GAS_URL = '\/api\/gas'/);
  assert.ok(fs.existsSync(path.join(out, 'ls-shim-end.js')));
  fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(out + '.old', { recursive: true, force: true });
});
