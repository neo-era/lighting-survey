#!/usr/bin/env node
// K9 trên máy chủ thật với SHEET NGUỒN GIẢ (không đụng Google Sheet thật):
// dựng book thử "K9TEST" (tab K9) trong CSDL thật → chạy job nhập bổ sung với CSV cục bộ → kiểm từng ca → dọn sạch.
// Chạy trong container sheet-import:  docker compose -p lvp-apps --profile job run --rm -T sheet-import node tools/k9-fake.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');
const db = require('../src/db');
const codec = require('../src/codec');
const { Book } = require('../src/book');
const { run } = require('./sheet-sync');

const BOOK = 'K9TEST-gia-lap', TAB = 'K9', GID = 9;
const H = ['ID', 'Tên trụ', 'Lat', 'Lon', 'Ghi chú'];
const rd = f => fs.readFileSync(f, 'utf8').trim();
const toCsv = rows => codec.renderPubCsv(new Book({ id: 'x', name: 'x', sheets: [{ gid: 1, name: 'x', rows }] }).sheets[0]);

(async () => {
  const pool = new Pool({ connectionString: rd(process.env.DATABASE_URL_FILE) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'k9-'));
  const res = [];
  const ok = (name, cond, info) => { res.push({ name, ok: !!cond }); console.log((cond ? 'ĐẠT ' : 'TRƯỢT ') + name + (info ? ' — ' + info : '')); };
  const sheetRows = [H, ['K9_1', 'T1', '10,85', '106,66', ''], ['K9_2', 'T2', '10,86', '106,67', '']];
  const write = rows => fs.writeFileSync(path.join(dir, TAB + '.csv'), typeof rows === 'string' ? rows : toCsv(rows));
  const sync = () => run({ manifest: [{ gid: GID, name: TAB }], book: BOOK, pubKey: 'x', srcDir: dir, apiUrl: process.env.LS_API_URL, syncKey: rd(process.env.SHEET_SYNC_KEY_FILE) });
  const dump = async () => (await pool.query("SELECT r, vals, nguon, nhap_luc FROM ws_rows WHERE book_id=$1 ORDER BY r", [BOOK])).rows;
  const xd = async () => (await pool.query("SELECT id, trang_thai FROM sheet_xung_dot WHERE bang=$1 ORDER BY id", ['K9TEST/' + TAB])).rows;
  try {
    // dựng: máy chủ đã có 2 dòng nhập từ Sheet (xoá dấu vết lần chạy trước, kể cả ảnh chụp)
    await pool.query('DELETE FROM sheet_anh_chup WHERE bang=$1', ['K9TEST/' + TAB]);
    await pool.query('DELETE FROM ws_books WHERE id=$1', [BOOK]);
    const c = await pool.connect();
    try { await c.query('BEGIN'); await db.insertBook(c, { id: BOOK, name: 'K9TEST', sheets: [{ gid: GID, name: TAB, rows: sheetRows.map((r, i) => i ? codec.typeRows([H, r]).rows[1] : r).map(r => r.map(codec.encCell)) }] }, true, { nguon: 'sheet' }); await c.query('COMMIT'); }
    finally { c.release(); }
    // dòng do "bản mới" ghi (nguon=app, ID M-…) — có trước khi ls-api nạp book này
    await pool.query("INSERT INTO ws_rows(book_id,gid,r,vals,nguon) VALUES ($1,$2,(SELECT max(r)+1 FROM ws_rows WHERE book_id=$1),$3,'app')", [BOOK, GID, JSON.stringify(['M-00000000-0000-4000-8000-000000000k9', 'Thêm ở bản mới'])]);
    write(sheetRows);
    let r = await sync();
    ok('1 Sheet không đổi → không thêm, không xung đột, không xoá dòng của bản mới', r.code === 0 && r.added === 0 && (await xd()).length === 0 && (await dump()).length === 4, JSON.stringify(r.tabs[0]));
    const t0 = Date.now();
    write(sheetRows.concat([['K9_3', 'T3 thêm ở bản cũ', '10,87', '106,68', '']]));
    r = await sync();
    const d3 = (await dump()).find(x => x.vals[0] === 'K9_3');
    ok('2 thêm ở "bản cũ" → có ở máy chủ, nguon=sheet, có nhap_luc (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s sau khi job chạy)', r.added === 1 && d3 && d3.nguon === 'sheet' && d3.nhap_luc && d3.vals[2] === 10.87);
    r = await sync();
    const csv = fs.readFileSync(path.join(dir, TAB + '.csv'), 'utf8');
    ok('3 thêm ở bản mới → chỉ ở máy chủ; Sheet không đổi; job không xoá', !csv.includes('Thêm ở bản mới') && (await dump()).some(x => x.vals[1] === 'Thêm ở bản mới') && r.code === 0);
    const before = JSON.stringify((await dump()).map(x => x.vals));
    write(sheetRows.map(x => x[0] === 'K9_1' ? ['K9_1', 'T1', '10,85', '106,66', 'SỬA ở bản cũ'] : x).concat([['K9_3', 'T3 thêm ở bản cũ', '10,87', '106,68', ''], ['', 'dòng không ID', '1', '1', '']]));
    r = await sync(); await sync();
    const x = await xd();
    ok('4 sửa ở Sheet dòng đã nhập → máy chủ giữ nguyên + 1 mục sheet_xung_dot; dòng không ID → xung đột', JSON.stringify((await dump()).map(y => y.vals)) === before && x.length === 2 && x.some(y => y.id === 'K9_1' && y.trang_thai === 'cho') && x.some(y => /^\(trống\)#/.test(y.id)), JSON.stringify(x));
    for (const [name, data, code] of [['Sheet xoá trắng (chỉ còn tiêu đề)', [H], 6], ['CSV rỗng', '', 6], ['mất cột ID', [['Mã'].concat(H.slice(1)), ['K9_9', 'x']], 6], ['ô sai (ngoài cột tiêu đề)', [H, ['K9_8', 'x', '1', '1', '', 'thừa']], 4], ['CSV hỏng (dòng thiếu ô — CSV công bố của Google luôn đủ cột)', toCsv(sheetRows) + '\r\nK9_7,x', 4]]) {
      write(data); r = await sync();
      ok('5 ' + name + ' → không đổi gì, mã ' + code, r.code === code && JSON.stringify((await dump()).map(y => y.vals)) === before, 'mã ' + r.code);
    }
  } finally {
    await pool.query('DELETE FROM sheet_xung_dot WHERE bang=$1', ['K9TEST/' + TAB]);
    await pool.query('DELETE FROM sheet_anh_chup WHERE bang=$1', ['K9TEST/' + TAB]);
    await pool.query('DELETE FROM ws_books WHERE id=$1', [BOOK]);
    fs.rmSync(dir, { recursive: true, force: true });
    const left = (await pool.query('SELECT (SELECT count(*) FROM ws_rows WHERE book_id=$1)::int + (SELECT count(*) FROM sheet_xung_dot WHERE bang=$2)::int + (SELECT count(*) FROM sheet_anh_chup WHERE bang=$2)::int n', [BOOK, 'K9TEST/' + TAB])).rows[0].n;
    console.log('dọn dẹp: còn ' + left + ' dòng thử');
    await pool.end();
  }
  const bad = res.filter(x => !x.ok).length;
  console.log(bad ? `K9 (Sheet giả): TRƯỢT ${bad}/${res.length}` : `K9 (Sheet giả): ĐẠT ${res.length}/${res.length}`);
  process.exitCode = bad ? 1 : 0;
})().catch(e => { console.error(e); process.exit(2); });
