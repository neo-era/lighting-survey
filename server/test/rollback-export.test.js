// Mục 5: xuất thay đổi sau mốc chuyển (thêm/sửa/xoá) để đẩy ngược Sheet.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers');
const { exportChanges, toCsv } = require('../tools/export-changes');
let S, T;
test.before(async () => { S = await startServer('ls_rbexp'); T = (await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' })).token; });
test.after(async () => { await S.app.close(); });

test('5b. trước mốc không tính; sau mốc: thêm, sửa, xoá (cả hàng có từ trước) đều ra', async () => {
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_OLD', tenTru: 'OLD', lat: '10,8', lon: '106,6' }, T);
  await new Promise(r => setTimeout(r, 30));
  const mark = new Date();
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NEW', tenTru: 'NEW', lat: '10,81', lon: '106,61' }, T);
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_NEW', tenTru: 'NEW', lat: '10,82', lon: '106,61', ghiChu: 'sửa' }, T);
  await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_1', tenTru: 'D1' }, T);
  // thêm rồi xoá trong cùng đợt → vẫn ra trong danh sách xoá (xoá ID không có trên Sheet = không làm gì, vô hại)
  await S.gas({ action: 'full_update', sheet: 'Hung', id: 'Q_TMP', tenTru: 'TMP', lat: '10,8', lon: '106,6' }, T);
  await S.gas({ action: 'delete_row', sheet: 'Hung', id: 'Q_TMP', tenTru: 'TMP' }, T);
  const r = await exportChanges(S.app.pool, mark);
  const h = r.Hung;
  assert.deepStrictEqual(h.upserts.map(x => x[0]), ['Q_NEW']);
  assert.strictEqual(h.upserts[0][2], 10.82); assert.strictEqual(h.upserts[0][4], 'sửa');
  assert.deepStrictEqual(h.deletes.map(x => x[0]).sort(), ['Q_1', 'Q_TMP']);
  assert.ok(!h.upserts.some(x => x[0] === 'Q_OLD'));
  const csv = toCsv(h.header, h.upserts);
  assert.match(csv, /^ID,Tên trụ,Lat/); assert.match(csv, /Q_NEW,NEW,"10,82"/);
});
