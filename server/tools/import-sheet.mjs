#!/usr/bin/env node
// Nhập Google Sheet vào Postgres + đối chiếu.
//   node tools/import-sheet.mjs --manifest tools/main-sheets.json --book <ID> --name khaosat \
//        --pub-key 2PACX-... [--json-dir /import] [--replace] [--dry-run] [--report /out/doi-chieu.md]
// Nguồn từng tab: <json-dir>/<tên tab>.json (mảng hàng, lấy qua Google Sheets API) nếu có,
// không thì CSV "Publish to web" theo gid. Nạp TOÀN BỘ trong 1 giao dịch; đối chiếu số hàng + hash
// từng hàng (đọc lại từ CSDL) phải khớp 100 %, không khớp thì huỷ.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const db = require('../src/db.js');
const codec = require('../src/codec.js');
const { Book } = require('../src/book.js');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => {
  if (x.startsWith('--')) a.push([x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return a;
}, []));
const need = k => { if (!args[k]) { console.error('Thiếu --' + k); process.exit(2); } return args[k]; };

const manifest = JSON.parse(fs.readFileSync(need('manifest'), 'utf8'));
const bookId = need('book'), bookName = args.name || 'khaosat';
const pubKey = args['pub-key'];
const jsonDir = args['json-dir'];
const skip = new Set(String(args.skip || '').split(',').filter(Boolean));

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rowKey = r => (r || []).map(v => codec.displayCell(codec.decCell(v))).join('\u0001').replace(/\u0001+$/, '');
const trimRow = r => { const x = (r || []).map(v => (v === null || v === undefined ? '' : String(v))); while (x.length && x[x.length - 1] === '') x.pop(); return x; };

async function fetchGviz(name) {
  const url = `https://docs.google.com/spreadsheets/d/${bookId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}`;
  const r = await fetch(url, { redirect: 'follow' });
  const ct = r.headers.get('content-type') || '';
  if (r.status !== 200 || !/text\/csv/.test(ct)) return { ok: false, status: r.status };
  return { ok: true, text: await r.text() };
}
async function fetchPub(gid) {
  const url = `https://docs.google.com/spreadsheets/d/e/${pubKey}/pub?gid=${gid}&single=true&output=csv`;
  const r = await fetch(url, { redirect: 'follow' });
  const ct = r.headers.get('content-type') || '';
  if (r.status !== 200 || !/text\/csv/.test(ct)) return { ok: false, status: r.status };
  return { ok: true, text: await r.text() };
}

const report = [];
const sheets = [];
for (const m of manifest) {
  if (skip.has(m.name)) { report.push({ tab: m.name, source: 'bỏ qua', rows: 0 }); continue; }
  let rows = null, source = '', original = null, originalGviz = null;
  const jf = jsonDir && path.join(jsonDir, m.name + '.json');
  if (jf && fs.existsSync(jf)) {
    const j = JSON.parse(fs.readFileSync(jf, 'utf8'));
    rows = (Array.isArray(j) ? j : (j.values || [])).map(trimRow);
    source = 'Sheets API';
  } else if (pubKey) {
    const r = await fetchPub(m.gid);
    if (r.ok) {
      original = r.text;
      rows = codec.parseCsv(r.text).map(trimRow);
      source = 'CSV công bố';
    } else if (args.gviz) {
      const g = await fetchGviz(m.name);
      if (g.ok) { originalGviz = g.text; rows = codec.parseCsv(g.text).map(trimRow); source = 'gviz'; }
      else source = 'KHÔNG LẤY ĐƯỢC (pub ' + r.status + ', gviz ' + g.status + ')';
    } else source = 'KHÔNG LẤY ĐƯỢC (HTTP ' + r.status + ')';
  }
  if (!rows) { report.push({ tab: m.name, source, rows: null }); sheets.push({ gid: m.gid, name: m.name, hidden: m.hidden, frozen: m.frozen, maxRows: m.maxRows, maxCols: m.maxCols, rows: [], missing: true }); continue; }
  // bỏ hàng trống cuối
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  const sh = { gid: m.gid, name: m.name, hidden: m.hidden, frozen: m.frozen, maxRows: m.maxRows, maxCols: m.maxCols, rows };
  // CSV: dựng lại phải trùng từng byte với bản gốc
  let byteOk = null;
  if (original !== null) {
    const b = new Book({ id: 'x', name: 'x', sheets: [sh] });
    byteOk = codec.renderPubCsv(b.sheets[0]) === original.replace(/(\r\n)+$/, '');
  } else if (originalGviz !== null) {
    const b = new Book({ id: 'x', name: 'x', sheets: [sh] });
    byteOk = codec.renderGvizCsv(b.sheets[0]) === originalGviz.replace(/\n+$/, '');
  }
  const nonEmpty = rows.filter(r => r.length).length;
  report.push({ tab: m.name, source, rows: rows.length, nonEmpty, byteOk, hash: sha(rows.map(rowKey).join('\n')) });
  sheets.push(sh);
}

const missing = report.filter(r => r.rows === null);
console.table(report.map(r => ({ tab: r.tab, nguồn: r.source, hàng: r.rows, khớp_byte: r.byteOk })));
if (report.some(r => r.byteOk === false)) { console.error('DỪNG — CSV dựng lại không trùng bản gốc'); process.exit(3); }
if (args['dry-run']) process.exit(0);

const pool = new Pool({ connectionString: fs.existsSync(String(process.env.DATABASE_URL_FILE || '')) ? fs.readFileSync(process.env.DATABASE_URL_FILE, 'utf8').trim() : process.env.DATABASE_URL });
await db.migrate(pool);
const c = await pool.connect();
try {
  await c.query('BEGIN');
  const ex = await c.query('SELECT count(*)::int n FROM ws_rows WHERE book_id=$1', [bookId]);
  if (ex.rows[0].n && !args.replace) throw new Error('Book ' + bookId + ' đã có dữ liệu — nạp vào bảng rỗng (hoặc --replace cho bản thử)');
  if (args.replace) await c.query('DELETE FROM ws_books WHERE id=$1', [bookId]);
  await db.insertBook(c, { id: bookId, name: bookName, sheets: sheets.map(s => ({ ...s, missing: undefined })) }, true);
  // đối chiếu: đọc lại trong cùng giao dịch
  for (const r of report) {
    if (!r.rows && r.rows !== 0) continue;
    const s = sheets.find(x => x.name === r.tab); if (!s) continue;
    const q = await c.query('SELECT r, vals FROM ws_rows WHERE book_id=$1 AND gid=$2 ORDER BY r', [bookId, s.gid]);
    const back = []; for (const x of q.rows) { while (back.length < x.r - 1) back.push([]); back[x.r - 1] = x.vals; }
    r.dbRows = back.length;
    r.dbHash = sha(back.map(rowKey).join('\n'));
    r.match = r.dbRows === r.rows && r.dbHash === r.hash;
  }
  const bad = report.filter(r => r.match === false);
  if (bad.length) { console.table(bad); throw new Error('KHÔNG KHỚP — huỷ giao dịch'); }
  await c.query('COMMIT');
  console.log('KHỚP 100 % — đã ghi', report.filter(r => r.match).length, 'tab');
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error(e.message); process.exitCode = 3;
} finally { c.release(); await pool.end(); }

if (args.report) {
  const md = ['| Tab | Nguồn | Hàng nguồn | Hàng CSDL | CSV dựng lại trùng byte | Hash từng hàng |', '|---|---|---|---|---|---|']
    .concat(report.map(r => `| ${r.tab} | ${r.source} | ${r.rows ?? '—'} | ${r.dbRows ?? '—'} | ${r.byteOk === null || r.byteOk === undefined ? '—' : r.byteOk ? 'khớp' : 'LỆCH'} | ${r.match === undefined ? '—' : r.match ? 'khớp' : 'LỆCH'} |`));
  fs.writeFileSync(args.report, md.join('\n') + '\n');
  console.log('Đã ghi', args.report);
}
if (missing.length) console.log('Chưa có nguồn:', missing.map(r => r.tab).join(', '));
