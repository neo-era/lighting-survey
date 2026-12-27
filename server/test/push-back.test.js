// Đường lùi: đẩy ngược về Apps Script khi đang đóng băng (freezeKey) + đối chiếu số dòng.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plan, pushBack, verify } = require('../tools/push-back-gas');
const H = ['ID', 'Tên trụ', 'Lat', 'Lon', 'Ghi chú', 'Thời gian cập nhật', 'Marker gốc'];
const changes = { tabs: {
  Hung: { header: H, upserts: [['Q_NEW', '1', 10.8509, 106.66, 'mới', new Date('2027-01-05T15:10:00Z'), 'TU-1']], deletes: [['Q_1', 'D1', 10.8, 106.6, '', '', '']] },
  SuCo: { header: ['ID', 'Thời gian', 'Tên trụ'], upserts: [['SC_9', 'x', 'D1']], deletes: [] },
  Quan1: { header: H, upserts: [], deletes: [] } } };

test('kế hoạch: full_update dạng hiển thị VN, delete_row theo ID; tab không phải trụ → làm tay', () => {
  const { calls, manual } = plan(changes);
  assert.deepStrictEqual(calls[0], { action: 'full_update', sheet: 'Hung', id: 'Q_NEW', tenTru: '1', lat: '10,8509', lon: '106,66', ghiChu: 'mới', capNhat: '05/01/2027 22:10:00', markerGoc: 'TU-1' });
  assert.deepStrictEqual(calls[1], { action: 'delete_row', sheet: 'Hung', id: 'Q_1', tenTru: 'D1' });
  assert.deepStrictEqual(manual, [{ sheet: 'SuCo', upserts: 1, deletes: 0 }]);
});

test('gửi: đăng nhập rồi mọi lệnh kèm token + freezeKey + clientEpochSeen', async () => {
  const sent = [];
  const fetchFn = async (url, init) => { const b = JSON.parse(init.body); sent.push(b); return new Response(JSON.stringify(b.action === 'login' ? { status: 'ok', token: 'T1' } : { status: 'ok' })); };
  const r = await pushBack({ changes, gasUrl: 'https://script.google.com/x/exec', user: 'admin', password: 'p', freezeKey: 'FK', fetchFn, log: () => {} });
  assert.strictEqual(r.sent, 2); assert.strictEqual(r.failed.length, 0);
  assert.deepStrictEqual(sent[0], { action: 'login', username: 'admin', password: 'p' });
  for (const b of sent.slice(1)) { assert.strictEqual(b.token, 'T1'); assert.strictEqual(b.freezeKey, 'FK'); assert.ok(b.clientEpochSeen > 0); }
});

test('gửi: GAS từ chối (sai freezeKey) → dừng sau 3 lỗi, báo lỗi', async () => {
  const many = { tabs: { Hung: { header: H, upserts: Array.from({ length: 10 }, (_, i) => ['Q' + i, 'T', 1, 1, '', '', '']), deletes: [] } } };
  const fetchFn = async (u, init) => new Response(JSON.stringify(JSON.parse(init.body).action === 'login' ? { status: 'ok', token: 'T' } : { status: 'error', message: 'tạm dừng lưu' }));
  const r = await pushBack({ changes: many, gasUrl: 'u', user: 'a', password: 'p', freezeKey: 'sai', fetchFn, log: () => {} });
  assert.strictEqual(r.sent, 0); assert.strictEqual(r.failed.length, 3);
});

test('đối chiếu: số dòng Sheet = CSDL, có ID đã đẩy, không còn ID đã xoá', async () => {
  const pool = { query: async (sql) => /SELECT gid/.test(sql) ? { rows: [{ gid: 7 }] } : { rows: [{ id: 'Q_2' }, { id: 'Q_NEW' }] } };
  const csv = 'ID,Tên trụ\r\nQ_2,a\r\nQ_NEW,1';
  const ok = await verify({ pool, changes: { tabs: { Hung: changes.tabs.Hung } }, pubKey: 'K', book: 'B', fetchFn: async u => { assert.match(u, /pub\?gid=7&single=true&output=csv/); return new Response(csv); } });
  assert.deepStrictEqual(ok.map(x => x.ok), [true]);
  const bad = await verify({ pool, changes: { tabs: { Hung: changes.tabs.Hung } }, pubKey: 'K', book: 'B', fetchFn: async () => new Response('ID,Tên trụ\r\nQ_2,a\r\nQ_1,D1') });
  assert.deepStrictEqual(bad[0].missing, ['Q_NEW']); assert.deepStrictEqual(bad[0].still, ['Q_1']); assert.strictEqual(bad[0].ok, false);
});
