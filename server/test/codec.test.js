'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const codec = require('../src/codec');
const { Book } = require('../src/book');
const { buildServices } = require('../src/gservices');

test('CSV công bố: đọc → dựng lại trùng từng byte (nháy kép, dấu phẩy, xuống dòng, ô trống cuối, tiếng Việt)', () => {
  const src = 'ID,Tên trụ,Lat,Ghi chú,\r\nQ_1,D1,"10,8509",,\r\nQ_2,"H535/59-3 ""cũ""","10,85","dòng 1\nđòng 2",x\r\n,,,,\r\nQ_3,Đ3,"106,6","a,b",';
  const rows = codec.parseCsv(src).map(r => { while (r.length && r[r.length - 1] === '') r.pop(); return r; });
  const b = new Book({ id: 'x', name: 'x', sheets: [{ gid: 0, name: 'T', rows }] });
  assert.strictEqual(codec.renderPubCsv(b.sheets[0]), src);
});

test('gviz: mọi ô bao nháy, \\n', () => {
  const b = new Book({ id: 'x', name: 'x', sheets: [{ gid: 0, name: 'T', rows: [['ID', 'Tên'], ['1', 'a"b']] }] });
  assert.strictEqual(codec.renderGvizCsv(b.sheets[0]), '"ID","Tên"\n"1","a""b"');
});

test('hiển thị số/ngày kiểu Sheet VN', () => {
  assert.strictEqual(codec.displayCell(10.8321205), '10,8321205');
  assert.strictEqual(codec.displayCell(42), '42');
  assert.strictEqual(codec.displayCell(true), 'TRUE');
  assert.strictEqual(codec.displayCell(new Date('2026-12-27T11:30:00Z')), '27/12/2026 18:30:00');
});

test('Utilities.formatDate theo múi giờ + mẫu Java', () => {
  const d = new Date('2026-12-27T17:05:09.007Z');
  assert.strictEqual(codec.formatDate(d, 'Asia/Ho_Chi_Minh', "yyyyMMdd'T'HHmmss"), '20261228T000509');
  assert.strictEqual(codec.formatDate(d, 'GMT+7', 'yyyy-MM-dd HH:mm'), '2026-12-28 00:05');
  assert.strictEqual(codec.formatDate(d, 'UTC', 'HH:mm dd/MM/yyyy'), '17:05 27/12/2026');
  assert.strictEqual(codec.formatDate(d, '+07:00', 'MM/yyyy'), '12/2026');
});

test('băm mật khẩu: computeDigest + base64Encode giống GAS (byte có dấu)', () => {
  const svc = buildServices({ props: new Map(), log() {}, ownerEmail: () => 'a@b' });
  const U = svc.Utilities;
  const bytes = U.computeDigest(U.DigestAlgorithm.SHA_256, 'abc');
  assert.ok(bytes.every(b => b >= -128 && b <= 127));
  assert.strictEqual(U.base64Encode(bytes), crypto.createHash('sha256').update('abc').digest('base64'));
  const h = U.computeHmacSha256Signature('payload', 'key');
  assert.strictEqual(U.base64EncodeWebSafe(h), crypto.createHmac('sha256', 'key').update('payload').digest('base64').replace(/\+/g, '-').replace(/\//g, '_'));
  assert.strictEqual(U.base64Encode('Mật khẩu'), Buffer.from('Mật khẩu').toString('base64'));
});

test('Book: xoá/chèn hàng ghi nhật ký đúng thứ tự', () => {
  const b = new Book({ id: 'x', name: 'x', sheets: [{ gid: 5, name: 'T', rows: [['h'], ['a'], ['b'], ['c']] }] });
  const s = b.sheets[0];
  s.deleteRows(2, 1); s.appendRow(['d']);
  assert.deepStrictEqual(s.rows, [['h'], ['b'], ['c'], ['d']]);
  assert.deepStrictEqual(b.takeOps().map(o => o.t + (o.r || '')), ['del2', 'row4']);
});
