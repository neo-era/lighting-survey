#!/usr/bin/env node
// Tải mọi ảnh Google Drive được tham chiếu trong dữ liệu về IMAGE_DIR/<id>.jpg; ghi báo cáo + danh sách lỗi.
//   node tools/fetch-images.mjs [--report /data/files/anh-bao-cao.json] [--concurrency 6]
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { Pool } = require('pg');

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, arr) => { if (x.startsWith('--')) a.push([x.slice(2), arr[i + 1]]); return a; }, []));
const dir = process.env.IMAGE_DIR || '/data/images';
const conc = +(args.concurrency || 6);
const url = process.env.DATABASE_URL_FILE ? fs.readFileSync(process.env.DATABASE_URL_FILE, 'utf8').trim() : process.env.DATABASE_URL;
const pool = new Pool({ connectionString: url });

const RX = [/lh3\.googleusercontent\.com\/d\/([\w-]{20,})/g, /drive\.google\.com\/uc\?(?:export=view&)?id=([\w-]{20,})/g, /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]{20,})/g];
const r = await pool.query("SELECT r.vals::text t FROM ws_rows r JOIN ws_books b ON b.id=r.book_id AND b.live WHERE r.vals::text ~ '(googleusercontent|drive\\.google)'");
const ids = new Set(), refs = { cells: 0 };
for (const row of r.rows) for (const rx of RX) for (const m of row.t.matchAll(rx)) { ids.add(m[1]); refs.cells++; }
await pool.end();
fs.mkdirSync(dir, { recursive: true });

const list = [...ids];
const res = { total: list.length, ok: 0, skipped: 0, fail: [], bytes: 0 };
async function one(id) {
  const out = path.join(dir, id + '.jpg');
  if (fs.existsSync(out) && fs.statSync(out).size > 0) { res.skipped++; return; }
  for (const u of ['https://lh3.googleusercontent.com/d/' + id + '=s0', 'https://lh3.googleusercontent.com/d/' + id, 'https://drive.google.com/uc?export=download&id=' + id]) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
      const x = await fetch(u, { redirect: 'follow', signal: ctl.signal });
      clearTimeout(t);
      const ct = x.headers.get('content-type') || '';
      if (x.status === 200 && /^image\//.test(ct)) {
        const buf = Buffer.from(await x.arrayBuffer());
        fs.writeFileSync(out + '.part', buf); fs.renameSync(out + '.part', out);
        res.ok++; res.bytes += buf.length; return;
      }
    } catch (e) { /* thử nguồn tiếp */ }
  }
  res.fail.push(id);
}
let i = 0;
await Promise.all(Array.from({ length: conc }, async () => { while (i < list.length) { const id = list[i++]; await one(id); if ((res.ok + res.skipped + res.fail.length) % 200 === 0) console.log('…', res.ok + res.skipped + res.fail.length, '/', list.length); } }));
const onDisk = fs.readdirSync(dir).filter(f => ids.has(f.replace(/\.jpg$/, ''))).length;
const summary = { ...res, refCells: refs.cells, onDisk, mb: +(res.bytes / 1048576).toFixed(1) };
console.log(JSON.stringify({ ...summary, fail: res.fail.length }));
if (args.report) fs.writeFileSync(args.report, JSON.stringify(summary, null, 1));
process.exitCode = onDisk === list.length ? 0 : 4;
