// Mục 3: nạp theo GIÁ TRỊ — số là number, ngày là Date, cột chữ giữ chuỗi; CSV dựng lại trùng từng byte.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const codec = require('../src/codec');
const { Book } = require('../src/book');

const PUB = 'ID,Tên trụ,Lat,Lon,Ghi chú,Người KS,Loại,Tủ điều khiển,Loại trụ,Loại cần,Loại đèn,Công suất,Ảnh,Thời gian cập nhật,Marker gốc,Khoảng cách (m)\r\n' +
  'Q_1,1,"10,8509","106,66",,hung,1,TU-1,BTLT,,LED,100,,27/12/2026 10:05:00,TU-1,25\r\n' +
  'Q_2,H535/59-3,"10,851","106,661",ghi chú 001,hung,1,TU-1,BTLT,,LED,1.250,,26/12/2026 08:00:00,1,"30,5"';

test('3a. typeRows: Lat/Lon/Khoảng cách/Loại → number, Thời gian → Date, Tên trụ "1" giữ chuỗi', () => {
  const t = codec.typeRows(codec.parseCsv(PUB));
  const r1 = t.rows[1], r2 = t.rows[2];
  assert.strictEqual(r1[2], 10.8509); assert.strictEqual(r1[3], 106.66); assert.strictEqual(r1[15], 25); assert.strictEqual(r1[6], 1);
  assert.ok(r1[13] instanceof Date); assert.strictEqual(r1[13].toISOString(), '2026-12-27T03:05:00.000Z');
  assert.strictEqual(r1[1], '1', 'Tên trụ là cột chữ');
  assert.strictEqual(r2[14], '1', 'Marker gốc là cột chữ');
  assert.strictEqual(r2[11], '1.250', 'Công suất là cột chữ');
  assert.strictEqual(r2[15], 30.5);
  assert.deepStrictEqual(t.textCols, [1, 2, 5, 6, 8, 9, 10, 11, 12, 15]);
});

test('3b. CSV dựng lại từ dữ liệu có kiểu trùng từng byte bản gốc', () => {
  const t = codec.typeRows(codec.parseCsv(PUB));
  const b = new Book({ id: 'x', name: 'x', sheets: [{ gid: 1, name: 'Hung', rows: t.rows, textCols: t.textCols }] });
  assert.strictEqual(codec.renderPubCsv(b.sheets[0]), PUB);
});

test('3c. preset Tham Lương: dE/dN là số đúng phần thập phân', () => {
  const csv = 'id,name,region,dE,dN,cm,k0\r\ntham_luong,📍 Tham Lương,Bình Tân,"-391,75","223,86","105,75","0,9999"';
  const t = codec.typeRows(codec.parseCsv(csv), { dataTab: false });
  assert.deepStrictEqual(t.rows[1].slice(3), [-391.75, 223.86, 105.75, 0.9999]);
  assert.strictEqual(t.rows[1][0], 'tham_luong');
});

test('3d. không đoán bừa: "001", "1.250" (cột thường), ngày không có giờ giữ chuỗi nếu hiển thị khác', () => {
  assert.strictEqual(codec.inferCell('001'), '001');
  assert.strictEqual(codec.inferCell('+5'), '+5');
  assert.strictEqual(codec.inferCell('abc'), 'abc');
});
