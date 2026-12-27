// Tầng Postgres: nạp book, áp nhật ký thay đổi trong 1 giao dịch.
'use strict';
const fs = require('fs');
const path = require('path');

async function migrate(pool) {
  const dir = path.join(__dirname, '..', 'sql');
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
    await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
}

async function loadBook(pool, id) {
  const b = await pool.query('SELECT id, name, live FROM ws_books WHERE id=$1', [id]);
  if (!b.rows.length) return null;
  const sh = await pool.query('SELECT gid, name, idx, hidden, frozen, max_rows, max_cols, text_cols FROM ws_sheets WHERE book_id=$1 ORDER BY idx', [id]);
  const rows = await pool.query('SELECT gid, r, vals FROM ws_rows WHERE book_id=$1 ORDER BY gid, r', [id]);
  const byGid = new Map();
  for (const s of sh.rows) byGid.set(String(s.gid), { gid: Number(s.gid), name: s.name, hidden: s.hidden, frozen: s.frozen, maxRows: s.max_rows, maxCols: s.max_cols, textCols: s.text_cols || [], rows: [] });
  for (const r of rows.rows) {
    const s = byGid.get(String(r.gid)); if (!s) continue;
    while (s.rows.length < r.r - 1) s.rows.push([]);
    s.rows[r.r - 1] = r.vals;
  }
  return { id: b.rows[0].id, name: b.rows[0].name, live: b.rows[0].live, sheets: [...byGid.values()] };
}

async function loadLive(pool) {
  const ids = await pool.query('SELECT id FROM ws_books WHERE live ORDER BY created_at');
  const out = [];
  for (const r of ids.rows) out.push(await loadBook(pool, r.id));
  return out;
}

async function loadDrive(pool) {
  const r = await pool.query('SELECT id, name, mime, parents, description, trashed, sharing, owner, created_at FROM drive_files');
  return r.rows.map(x => ({ ...x, created_at: x.created_at.toISOString() }));
}
async function loadKv(pool) {
  const r = await pool.query('SELECT scope, k, v FROM script_kv');
  return r.rows;
}

// Ghi cả book mới (nhập dữ liệu / tạo bản sao)
async function insertBook(c, book, live, opts = {}) {
  await c.query('INSERT INTO ws_books(id, name, live) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, live=EXCLUDED.live', [book.id, book.name, !!live]);
  await c.query('DELETE FROM ws_sheets WHERE book_id=$1', [book.id]);
  let idx = 0;
  for (const s of book.sheets) {
    await c.query('INSERT INTO ws_sheets(book_id,gid,name,idx,hidden,frozen,max_rows,max_cols,text_cols) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [book.id, s.gid, s.name, idx++, !!s.hidden, s.frozen || 0, s.maxRows || 0, s.maxCols || 0, s.textCols || []]);
    await upsertRows(c, book.id, s.gid, s.rows.map((v, i) => ({ r: i + 1, v, src: opts.nguon })).filter(x => x.v && x.v.length));
  }
}

async function upsertRows(c, bookId, gid, list) {
  const CH = 2000;
  for (let i = 0; i < list.length; i += CH) {
    const part = list.slice(i, i + CH);
    // nguon: dòng nhập từ Sheet = 'sheet' (+ nhap_luc); ghi ở bản mới = 'app'. Ghi đè vị trí bằng dòng khác ID → 'app'.
    await c.query(`INSERT INTO ws_rows(book_id,gid,r,vals,updated_at,nguon,nhap_luc)
      SELECT $1,$2,x.r,x.v,now(),coalesce(x.s,'app'),CASE WHEN x.s='sheet' THEN now() END FROM unnest($3::int[], $4::jsonb[], $5::text[]) AS x(r,v,s)
      ON CONFLICT (book_id,gid,r) DO UPDATE SET vals=EXCLUDED.vals, updated_at=now(),
        nguon = CASE WHEN EXCLUDED.nguon='sheet' THEN 'sheet' WHEN ws_rows.vals->0 IS DISTINCT FROM EXCLUDED.vals->0 THEN 'app' ELSE ws_rows.nguon END,
        nhap_luc = CASE WHEN EXCLUDED.nguon='sheet' THEN now() WHEN ws_rows.vals->0 IS DISTINCT FROM EXCLUDED.vals->0 THEN NULL ELSE ws_rows.nhap_luc END`,
      [bookId, gid, part.map(p => p.r), part.map(p => JSON.stringify(p.v)), part.map(p => p.src || null)]);
  }
}

// ops: [{book, t:'row'|'del'|'ins'|'sheet'|'dropsheet', ...}] + {t:'file'|'copybook'|'kv'|'newbook'}
async function applyOps(pool, ops, opts) {
  if (!ops.length) return;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const liveCache = new Map();
    const isLive = async id => { if (!liveCache.has(id)) { const q = await c.query('SELECT live FROM ws_books WHERE id=$1', [id]); liveCache.set(id, !!(q.rows[0] && q.rows[0].live)); } return liveCache.get(id); };
    if (opts && opts.failForTest) throw new Error('lỗi giả lập ghi CSDL (kiểm thử)');
    let pend = null; // gom các op 'row' liên tiếp cùng sheet
    const flushPend = async () => {
      if (!pend) return;
      const del = [], up = [];
      for (const [r, v] of pend.map) (v && v.length ? up : del).push({ r, v, src: pend.src && pend.src.get(r) });
      if (del.length) await c.query('DELETE FROM ws_rows WHERE book_id=$1 AND gid=$2 AND r = ANY($3::int[])', [pend.book, pend.gid, del.map(d => d.r)]);
      if (up.length) await upsertRows(c, pend.book, pend.gid, up);
      if (await isLive(pend.book) && up.length) {
        await c.query(`INSERT INTO ws_changes(book_id, sheet, op, r, vals)
          SELECT $1, (SELECT name FROM ws_sheets WHERE book_id=$1 AND gid=$2), 'set', x.r, x.v FROM unnest($3::int[], $4::jsonb[]) AS x(r,v)`,
          [pend.book, pend.gid, up.map(p => p.r), up.map(p => JSON.stringify(p.v))]);
      }
      pend = null;
    };
    for (const o of ops) {
      if (o.t === 'row') {
        if (!pend || pend.book !== o.book || String(pend.gid) !== String(o.gid)) { await flushPend(); pend = { book: o.book, gid: o.gid, map: new Map() }; }
        pend.map.set(o.r, o.v); if (o.src) (pend.src || (pend.src = new Map())).set(o.r, o.src);
        continue;
      }
      await flushPend();
      if (o.t === 'del') {
        if (await isLive(o.book)) await c.query(`INSERT INTO ws_changes(book_id, sheet, op, r, vals)
          SELECT r.book_id, s.name, 'del', r.r, r.vals FROM ws_rows r JOIN ws_sheets s USING (book_id, gid)
          WHERE r.book_id=$1 AND r.gid=$2 AND r.r >= $3::int AND r.r < $4::int`, [o.book, o.gid, o.r, o.r + o.n]);
        await c.query('DELETE FROM ws_rows WHERE book_id=$1 AND gid=$2 AND r >= $3::int AND r < $4::int', [o.book, o.gid, o.r, o.r + o.n]);
        await c.query('UPDATE ws_rows SET r = r + 100000000 WHERE book_id=$1 AND gid=$2 AND r >= $3::int', [o.book, o.gid, o.r + o.n]);
        await c.query('UPDATE ws_rows SET r = r - 100000000 - $3::int WHERE book_id=$1 AND gid=$2 AND r >= 100000000', [o.book, o.gid, o.n]);
      } else if (o.t === 'ins') {
        await c.query('UPDATE ws_rows SET r = r + 100000000 WHERE book_id=$1 AND gid=$2 AND r >= $3::int', [o.book, o.gid, o.r]);
        await c.query('UPDATE ws_rows SET r = r - 100000000 + $3::int WHERE book_id=$1 AND gid=$2 AND r >= 100000000', [o.book, o.gid, o.n]);
      } else if (o.t === 'sheet') {
        const m = o.meta;
        await c.query(`INSERT INTO ws_sheets(book_id,gid,name,idx,hidden,frozen,max_rows,max_cols,text_cols) VALUES ($1,$2,$3,0,$4,$5,$6,$7,$8)
          ON CONFLICT (book_id,gid) DO UPDATE SET name=EXCLUDED.name, hidden=EXCLUDED.hidden, frozen=EXCLUDED.frozen, max_rows=EXCLUDED.max_rows, max_cols=EXCLUDED.max_cols, text_cols=EXCLUDED.text_cols`,
          [o.book, m.gid, m.name, !!m.hidden, m.frozen || 0, m.maxRows || 0, m.maxCols || 0, m.textCols || []]);
        if (o.order) for (let i = 0; i < o.order.length; i++) await c.query('UPDATE ws_sheets SET idx=$3 WHERE book_id=$1 AND gid=$2', [o.book, o.order[i], i]);
      } else if (o.t === 'dropsheet') {
        await c.query('DELETE FROM ws_sheets WHERE book_id=$1 AND gid=$2', [o.book, o.gid]);
      } else if (o.t === 'newbook') {
        await insertBook(c, o.data, o.live);
      } else if (o.t === 'copybook') {
        await c.query('INSERT INTO ws_books(id,name,live) VALUES ($1,$2,false)', [o.to, o.name]);
        await c.query('INSERT INTO ws_sheets(book_id,gid,name,idx,hidden,frozen,max_rows,max_cols,text_cols) SELECT $2,gid,name,idx,hidden,frozen,max_rows,max_cols,text_cols FROM ws_sheets WHERE book_id=$1', [o.from, o.to]);
        await c.query('INSERT INTO ws_rows(book_id,gid,r,vals,nguon,nhap_luc) SELECT $2,gid,r,vals,nguon,nhap_luc FROM ws_rows WHERE book_id=$1', [o.from, o.to]);
      } else if (o.t === 'dropbook') {
        await c.query('DELETE FROM ws_books WHERE id=$1 AND NOT live', [o.id]);
      } else if (o.t === 'file') {
        const f = o.file;
        await c.query(`INSERT INTO drive_files(id,name,mime,parents,description,trashed,sharing,owner) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, parents=EXCLUDED.parents, description=EXCLUDED.description, trashed=EXCLUDED.trashed, sharing=EXCLUDED.sharing`,
          [f.id, f.name, f.mime, f.parents || [], f.description || '', !!f.trashed, f.sharing || 'PRIVATE', f.owner || '']);
      } else if (o.t === 'kv') {
        if (o.v === null || o.v === undefined) await c.query('DELETE FROM script_kv WHERE scope=$1 AND k=$2', [o.scope, o.k]);
        else await c.query('INSERT INTO script_kv(scope,k,v) VALUES ($1,$2,$3) ON CONFLICT (scope,k) DO UPDATE SET v=EXCLUDED.v', [o.scope, o.k, String(o.v)]);
      } else if (o.t === 'xungdot') {
        // dòng Sheet khác máy chủ / dòng không ID — không ghi đè, chờ anh xem. Đã xử lý mà Sheet đổi tiếp → mở lại.
        await c.query(`INSERT INTO sheet_xung_dot(bang,id,dong_sheet,dong_may_chu,tieu_de,dong_sheet_cu,may_chu_da_sua,ly_do) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (bang,id) DO UPDATE SET dong_may_chu=EXCLUDED.dong_may_chu, tieu_de=EXCLUDED.tieu_de,
            dong_sheet_cu=EXCLUDED.dong_sheet_cu, may_chu_da_sua=EXCLUDED.may_chu_da_sua, ly_do=EXCLUDED.ly_do,
            trang_thai = CASE WHEN sheet_xung_dot.dong_sheet = EXCLUDED.dong_sheet THEN sheet_xung_dot.trang_thai ELSE 'cho' END,
            luc = CASE WHEN sheet_xung_dot.dong_sheet = EXCLUDED.dong_sheet THEN sheet_xung_dot.luc ELSE now() END,
            dong_sheet=EXCLUDED.dong_sheet`,
          [o.bang, o.id, JSON.stringify(o.dongSheet), o.dongMayChu ? JSON.stringify(o.dongMayChu) : null, JSON.stringify(o.tieuDe || []),
           o.dongSheetCu ? JSON.stringify(o.dongSheetCu) : null, !!o.mayChuDaSua, o.lyDo || null]);
      } else if (o.t === 'snaps') {
        for (let i = 0; i < o.ids.length; i += 5000)
          await c.query(`INSERT INTO sheet_anh_chup(bang,id,dong) SELECT $1, x.i, x.d FROM unnest($2::text[], $3::jsonb[]) x(i,d)
            ON CONFLICT (bang,id) DO UPDATE SET dong=EXCLUDED.dong, luc=now()`, [o.bang, o.ids.slice(i, i + 5000), o.dongs.slice(i, i + 5000).map(d => JSON.stringify(d))]);
      } else if (o.t === 'snap') {
        await c.query(`INSERT INTO sheet_anh_chup(bang,id,dong) VALUES ($1,$2,$3) ON CONFLICT (bang,id) DO UPDATE SET dong=EXCLUDED.dong, luc=now()`,
          [o.bang, o.id, JSON.stringify(o.dong)]);
      } else if (o.t === 'xungdot_prune') {
        await c.query("DELETE FROM sheet_xung_dot WHERE bang=$1 AND trang_thai='cho' AND NOT (id = ANY($2::text[]))", [o.bang, o.keep || []]);
      } else if (o.t === 'xungdot_del') {
        await c.query("DELETE FROM sheet_xung_dot WHERE bang=$1 AND id=$2 AND trang_thai='cho'", [o.bang, o.id]);
      } else if (o.t === 'xungdot_resolve') {
        // xử lý xong → ảnh chụp = dòng Sheet hiện tại (Sheet đổi tiếp mới báo lại)
        await c.query(`INSERT INTO sheet_anh_chup(bang,id,dong) SELECT bang, id, dong_sheet FROM sheet_xung_dot WHERE stt=$1 AND id NOT LIKE '(trống)#%'
          ON CONFLICT (bang,id) DO UPDATE SET dong=EXCLUDED.dong, luc=now()`, [o.stt]);
        await c.query('UPDATE sheet_xung_dot SET trang_thai=$2, xu_ly_boi=$3, xu_ly_luc=now() WHERE stt=$1', [o.stt, o.choice, o.by]);
      } else if (o.t === 'mail') {
        await c.query('INSERT INTO mail_outbox(recipient,subject,body,sent,error) VALUES ($1,$2,$3,$4,$5)', [o.to, o.subject, o.body, !!o.sent, o.error || null]);
      }
    }
    await flushPend();
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

async function loadSnaps(pool, bang) {
  const q = await pool.query('SELECT id, dong FROM sheet_anh_chup WHERE bang=$1', [bang]);
  return q.rows.map(r => [r.id, r.dong]);
}
async function listXungDot(pool, all) {
  const q = await pool.query(`SELECT stt, bang, id, luc, dong_sheet, dong_sheet_cu, dong_may_chu, may_chu_da_sua, ly_do, tieu_de, trang_thai, xu_ly_boi, xu_ly_luc FROM sheet_xung_dot
    ${all ? '' : "WHERE trang_thai='cho'"} ORDER BY luc DESC, stt DESC LIMIT 500`);
  return q.rows.map(r => ({ ...r, luc: r.luc.toISOString(), xu_ly_luc: r.xu_ly_luc ? r.xu_ly_luc.toISOString() : null }));
}
module.exports = { loadSnaps, listXungDot, migrate, loadBook, loadLive, loadDrive, loadKv, applyOps, insertBook };
