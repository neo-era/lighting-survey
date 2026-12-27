#!/usr/bin/env node
// Đường lùi: xuất mọi thay đổi trên máy chủ KỂ TỪ mốc chuyển (thêm / sửa / XOÁ) để đẩy ngược về Google Sheet.
//   node tools/export-changes.js --since 2027-01-05T07:00:00+07:00 --out /opt/lvp-apps/rollback/<ts>
// Ra: changes.json (theo tab: upserts = trạng thái HIỆN TẠI của từng hàng đã đổi, deletes = hàng đã xoá) +
//     <tab>.upsert.csv (tiêu đề + hàng, dạng hiển thị VN như CSV công bố) + <tab>.delete.csv.
'use strict';
const fs = require('fs');
const path = require('path');
const codec = require('../src/codec');

async function exportChanges(pool, since) {
  const ch = await pool.query(`SELECT c.book_id, c.sheet, c.op, c.r, c.vals, c.at FROM ws_changes c
    JOIN ws_books b ON b.id=c.book_id WHERE b.live AND c.at >= $1 ORDER BY c.id`, [since]);
  const out = {};
  const hdrCache = new Map();
  const header = async (book, sheet) => {
    const k = book + '\u0001' + sheet;
    if (!hdrCache.has(k)) {
      const q = await pool.query(`SELECT r.vals FROM ws_rows r JOIN ws_sheets s USING (book_id,gid) WHERE s.book_id=$1 AND s.name=$2 AND r.r=1`, [book, sheet]);
      hdrCache.set(k, q.rows[0] ? q.rows[0].vals.map(v => String(codec.decCell(v))) : []);
    }
    return hdrCache.get(k);
  };
  const keyOf = (hdr, vals, r) => (String(hdr[0] || '').trim() === 'ID' && vals && vals[0] !== '' && vals[0] != null) ? 'id:' + String(codec.decCell(vals[0])) : 'r:' + r;
  for (const c of ch.rows) {
    if (c.r === 1) continue; // tiêu đề
    const hdr = await header(c.book_id, c.sheet);
    const t = out[c.sheet] || (out[c.sheet] = { book: c.book_id, header: hdr, touched: new Map(), deleted: new Map() });
    const k = keyOf(hdr, c.vals, c.r);
    if (c.op === 'del') { t.deleted.set(k, c.vals); t.touched.delete(k); } else { t.touched.set(k, true); t.deleted.delete(k); }
  }
  const res = {};
  for (const [sheet, t] of Object.entries(out)) {
    const cur = await pool.query(`SELECT r.r, r.vals FROM ws_rows r JOIN ws_sheets s USING (book_id,gid) WHERE s.book_id=$1 AND s.name=$2 AND r.r>1 ORDER BY r.r`, [t.book, sheet]);
    const now = new Map(); for (const x of cur.rows) now.set(keyOf(t.header, x.vals, x.r), x.vals);
    const upserts = []; for (const k of t.touched.keys()) if (now.has(k)) upserts.push(now.get(k).map(codec.decCell));
    const deletes = []; for (const [k, v] of t.deleted) if (!now.has(k)) deletes.push((v || []).map(codec.decCell));
    res[sheet] = { header: t.header, upserts, deletes };
  }
  return res;
}

function toCsv(header, rows) {
  const { Book } = require('../src/book');
  const b = new Book({ id: 'x', name: 'x', sheets: [{ gid: 1, name: 'x', rows: [header, ...rows] }] });
  return codec.renderPubCsv(b.sheets[0]) + '\r\n';
}

module.exports = { exportChanges, toCsv };

if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2); const arg = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
    const since = arg('since'), dir = arg('out');
    if (!since || !dir) { console.error('Cần --since <ISO> --out <thư mục>'); process.exit(2); }
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL_FILE ? fs.readFileSync(process.env.DATABASE_URL_FILE, 'utf8').trim() : process.env.DATABASE_URL;
    const pool = new Pool({ connectionString: url });
    const res = await exportChanges(pool, new Date(since));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'changes.json'), JSON.stringify({ since, exportedAt: new Date().toISOString(), tabs: res }, null, 1));
    for (const [s, t] of Object.entries(res)) {
      if (t.upserts.length) fs.writeFileSync(path.join(dir, s + '.upsert.csv'), toCsv(t.header, t.upserts));
      if (t.deletes.length) fs.writeFileSync(path.join(dir, s + '.delete.csv'), toCsv(t.header, t.deletes));
      console.log(`${s}: ${t.upserts.length} thêm/sửa, ${t.deletes.length} xoá`);
    }
    await pool.end();
  })().catch(e => { console.error(e.message); process.exit(1); });
}
