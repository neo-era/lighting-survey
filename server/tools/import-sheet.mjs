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
const origP = {}, origG = {};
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
      original = r.text; origP[m.name] = r.text.replace(/(\r\n)+$/, '');
      rows = codec.parseCsv(r.text).map(trimRow);
      source = 'CSV công bố';
    } else if (args.gviz) {
      const g = await fetchGviz(m.name);
      if (g.ok) { originalGviz = g.text; origG[m.name] = g.text.replace(/\n+$/, ''); rows = codec.parseCsv(g.text).map(trimRow); source = 'gviz'; }
      else source = 'KHÔNG LẤY ĐƯỢC (pub ' + r.status + ', gviz ' + g.status + ')';
    } else source = 'KHÔNG LẤY ĐƯỢC (HTTP ' + r.status + ')';
  }
  if (!rows) { report.push({ tab: m.name, source, rows: null }); sheets.push({ gid: m.gid, name: m.name, hidden: m.hidden, frozen: m.frozen, maxRows: m.maxRows, maxCols: m.maxCols, rows: [], missing: true }); continue; }
  // bỏ hàng trống cuối
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  // Lưu theo GIÁ TRỊ (số là number, ngày là Date) như Sheet, không lưu chuỗi hiển thị.
  // Nguồn Sheets API (UNFORMATTED) đã có kiểu → giữ nguyên.
  let textCols = [];
  if (source !== 'Sheets API') {
    const t = codec.typeRows(rows, { dataTab: String((rows[0] || [])[1] || '').trim() === 'Tên trụ' });
    rows = t.rows; textCols = t.textCols;
  }
  const typed = rows.reduce((n, r, i) => n + (i ? r.filter(v => typeof v !== 'string').length : 0), 0);
  const sh = { gid: m.gid, name: m.name, hidden: m.hidden, frozen: m.frozen, maxRows: m.maxRows, maxCols: m.maxCols, rows, textCols };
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
  report.push({ tab: m.name, source, rows: rows.length, nonEmpty, byteOk, typed, hash: sha(rows.map(rowKey).join('\n')), vhash: sha(JSON.stringify(rows.map(r => r.map(codec.encCell)))) });
  sheets.push(sh);
}

const missing = report.filter(r => r.rows === null);
console.table(report.map(r => ({ tab: r.tab, nguồn: r.source, hàng: r.rows, ô_có_kiểu: r.typed, khớp_byte: r.byteOk })));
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
  await db.insertBook(c, { id: bookId, name: bookName, sheets: sheets.map(s => ({ ...s, missing: undefined })) }, true, { nguon: 'sheet' });   // dữ liệu bản cũ
  // ảnh chụp dòng Sheet lúc nạp (job sheet-import: chỉ báo khi CHÍNH Sheet đổi; ID đã biết không thêm lại)
  const disp = v => { const d = codec.decCell(codec.encCell(v)); return d === '' || d === null || d === undefined ? '' : String(codec.displayCell(d)); };
  const tt = a => { const x = a.slice(); while (x.length && x[x.length - 1] === '') x.pop(); return x; };
  let nSnap = 0;
  for (const s of sheets) {
    if (!s.rows || !s.rows.length || s.missing) continue;
    const bang = bookName === 'khaosat' ? s.name : bookName + '/' + s.name;
    await c.query('DELETE FROM sheet_anh_chup WHERE bang=$1', [bang]);
    const k = (s.rows[0] || []).findIndex(x => String(x || '').trim().toLowerCase() === 'id');
    if (k < 0) continue;
    const seen = new Map(), ids = [], dongs = [];
    for (const r of s.rows.slice(1)) {
      const d = tt((r || []).map(disp)); if (!d.length) continue;
      let id = String(d[k] || '').trim();
      // dòng không ID: khoá theo chữ ký nội dung (giống job sheet-import)
      if (!id) id = '(trống)#' + crypto.createHash('sha1').update(JSON.stringify(d)).digest('hex').slice(0, 12);
      const n = (seen.get(id) || 0) + 1; seen.set(id, n);
      ids.push(n > 1 ? id + '#' + n : id); dongs.push(JSON.stringify(d));
    }
    if (ids.length) await c.query('INSERT INTO sheet_anh_chup(bang,id,dong) SELECT $1, x.i, x.d FROM unnest($2::text[], $3::jsonb[]) x(i,d) ON CONFLICT (bang,id) DO UPDATE SET dong=EXCLUDED.dong, luc=now()', [bang, ids, dongs]);
    nSnap += ids.length;
  }
  console.log('ảnh chụp dòng Sheet:', nSnap);
  // đối chiếu: đọc lại trong cùng giao dịch
  for (const r of report) {
    if (!r.rows && r.rows !== 0) continue;
    const s = sheets.find(x => x.name === r.tab); if (!s) continue;
    const q = await c.query('SELECT r, vals FROM ws_rows WHERE book_id=$1 AND gid=$2 ORDER BY r', [bookId, s.gid]);
    const back = []; for (const x of q.rows) { while (back.length < x.r - 1) back.push([]); back[x.r - 1] = x.vals; }
    r.dbRows = back.length;
    r.dbHash = sha(back.map(rowKey).join('\n'));
    // so theo GIÁ TRỊ (kiểu + nội dung) và theo chuỗi hiển thị
    r.dbVhash = sha(JSON.stringify(back.map(row => (row || []).map(v => v))));
    r.match = r.dbRows === r.rows && r.dbHash === r.hash && r.dbVhash === r.vhash;
    // CSV dựng lại từ CSDL trùng byte bản gốc
    if (r.byteOk !== null) { const bb = new Book({ id: 'x', name: 'x', sheets: [{ ...s, rows: back.map(row => (row || []).map(codec.decCell)) }] }); r.dbByteOk = (r.source === 'gviz' ? codec.renderGvizCsv(bb.sheets[0]) : codec.renderPubCsv(bb.sheets[0])) === (r.source === 'gviz' ? origG[r.tab] : origP[r.tab]); if (!r.dbByteOk) r.match = false; }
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
  const md = ['| Tab | Nguồn | Hàng nguồn | Hàng CSDL | CSV dựng lại trùng byte | Giá trị + hiển thị từng hàng | Ô số/ngày | CSV từ CSDL trùng byte |', '|---|---|---|---|---|---|---|---|']
    .concat(report.map(r => `| ${r.tab} | ${r.source} | ${r.rows ?? '—'} | ${r.dbRows ?? '—'} | ${r.byteOk === null || r.byteOk === undefined ? '—' : r.byteOk ? 'khớp' : 'LỆCH'} | ${r.match === undefined ? '—' : r.match ? 'khớp' : 'LỆCH'} | ${r.typed ?? '—'} | ${r.dbByteOk === undefined ? '—' : r.dbByteOk ? 'khớp' : 'LỆCH'} |`));
  fs.writeFileSync(args.report, md.join('\n') + '\n');
  console.log('Đã ghi', args.report);
}
if (missing.length) console.log('Chưa có nguồn:', missing.map(r => r.tab).join(', '));
