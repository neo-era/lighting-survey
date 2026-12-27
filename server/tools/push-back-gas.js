#!/usr/bin/env node
// ĐƯỜNG LÙI bước 2: đẩy thay đổi (changes.json của rollback-khaosat.sh) ngược về Google Sheet qua Apps Script cũ,
// trong lúc Apps Script vẫn ĐÓNG BĂNG — mỗi lệnh kèm freezeKey (= Script Property WRITE_FROZEN_KEY, chỉ anh Lâm biết),
// rồi ĐỐI CHIẾU: số dòng + ID từng tab trên CSV công bố của Sheet so với CSDL máy chủ.
//   node tools/push-back-gas.js --dir /data/files/_rollback/<ts> --gas-url <URL /exec cũ> --user <admin> \
//        --pass-file /run/pw --freeze-key-file /run/fk --pub-key 2PACX-… [--dry-run]
// Chỉ đẩy được tab dữ liệu trụ (cột ID + Tên trụ) bằng full_update / delete_row. Tab khác → liệt kê để làm tay.
'use strict';
const fs = require('fs');
const path = require('path');
const codec = require('../src/codec');

// header Sheet → khoá payload (đảo FIELD_MAP trong gas-khaosat.js)
const FIELD_MAP = { id: 'ID', tenTru: 'Tên trụ', lat: 'Lat', lon: 'Lon', ghiChu: 'Ghi chú', nguoiKS: 'Người KS', loai: 'Loại',
  tuDieuKhien: 'Tủ điều khiển', loaiTru: 'Loại trụ', loaiCan: 'Loại cần', loaiDen: 'Loại đèn', congSuat: 'Công suất', hinhAnh: 'Ảnh',
  capNhat: 'Thời gian cập nhật', markerGoc: 'Marker gốc', khoangCach: 'Khoảng cách (m)', maPE: 'Mã PE', duong: 'Đường', phuongXa: 'Phường/ Xã',
  vn2000x: 'VN2000-X', vn2000y: 'VN2000-Y', soLuongDen: 'Số lượng đèn', loaiCap: 'Loại cáp', accuracy: 'Độ chính xác (m)', gpsMode: 'Chế độ GPS',
  labelOffset: 'Label offset', phase: 'Phase electric', heightM: 'Chiều cao trụ (m)', cableSpec: 'Cáp specification', trangThai: 'Trạng thái cải tạo', soNha: 'Số nhà' };
const nh = h => String(h || '').trim().toLowerCase().normalize('NFC');
const BY_HEADER = Object.fromEntries(Object.entries(FIELD_MAP).map(([k, h]) => [nh(h), k]));
const isTruTab = hdr => String(hdr[0] || '').trim() === 'ID' && String(hdr[1] || '').trim() === 'Tên trụ';

function rowPayload(header, row) {
  const p = {};
  header.forEach((h, j) => { const k = BY_HEADER[nh(h)]; if (k) p[k] = row[j] === undefined || row[j] === null ? '' : codec.displayCell(row[j]); });
  return p;
}

// Lập kế hoạch (thuần — có test): lệnh gửi GAS + tab phải làm tay
function plan(changes) {
  const calls = [], manual = [];
  for (const [sheet, t] of Object.entries(changes.tabs || {})) {
    if (!isTruTab(t.header)) { if (t.upserts.length || t.deletes.length) manual.push({ sheet, upserts: t.upserts.length, deletes: t.deletes.length }); continue; }
    for (const r of t.upserts) calls.push({ action: 'full_update', sheet, ...rowPayload(t.header, r) });
    for (const r of t.deletes) calls.push({ action: 'delete_row', sheet, id: codec.displayCell(r[0]), tenTru: codec.displayCell(r[1]) });
  }
  return { calls, manual };
}

async function postGas(fetchFn, url, body) {
  const r = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' });
  const t = await r.text(); try { return JSON.parse(t); } catch (e) { return { status: 'error', message: 'Không phải JSON: ' + t.slice(0, 120) }; }
}

async function pushBack({ changes, gasUrl, user, password, freezeKey, fetchFn = fetch, dryRun = false, log = console.log }) {
  const { calls, manual } = plan(changes);
  const res = { sent: 0, failed: [], manual, calls: calls.length };
  if (dryRun) return res;
  const lg = await postGas(fetchFn, gasUrl, { action: 'login', username: user, password });
  if (lg.status !== 'ok' || !lg.token) throw new Error('Đăng nhập Apps Script thất bại: ' + (lg.message || lg.status));
  for (const c of calls) {
    const out = await postGas(fetchFn, gasUrl, { ...c, token: lg.token, freezeKey, clientEpochSeen: Date.now(), nguoiThucHien: user });
    if (out.status === 'ok') res.sent++; else res.failed.push({ action: c.action, sheet: c.sheet, id: c.id, message: out.message || out.status });
    if (res.failed.length >= 3 && res.sent === 0) { log('3 lệnh đầu đều lỗi — dừng:', res.failed[0].message); break; }
  }
  return res;
}

// Đối chiếu: Sheet (CSV công bố) vs CSDL — cùng số dòng dữ liệu, có đủ ID đã đẩy, không còn ID đã xoá
async function verify({ pool, changes, pubKey, fetchFn = fetch, book }) {
  const out = [];
  for (const [sheet, t] of Object.entries(changes.tabs || {})) {
    if (!isTruTab(t.header)) continue;
    const s = await pool.query('SELECT gid FROM ws_sheets WHERE book_id=$1 AND name=$2', [book, sheet]);
    const db = await pool.query('SELECT vals->>0 id FROM ws_rows r JOIN ws_sheets s USING (book_id,gid) WHERE s.book_id=$1 AND s.name=$2 AND r.r>1 AND vals::text <> $3', [book, sheet, '[]']);
    const url = `https://docs.google.com/spreadsheets/d/e/${pubKey}/pub?gid=${s.rows[0].gid}&single=true&output=csv&t=${Date.now()}`;
    const rows = codec.parseCsv(await (await fetchFn(url)).text()).slice(1).filter(r => r.some(x => x !== ''));
    const ids = new Set(rows.map(r => r[0]));
    const missing = t.upserts.map(r => codec.displayCell(r[0])).filter(id => !ids.has(id));
    const still = t.deletes.map(r => codec.displayCell(r[0])).filter(id => ids.has(id));
    out.push({ sheet, sheetRows: rows.length, dbRows: db.rows.length, missing, still, ok: rows.length === db.rows.length && !missing.length && !still.length });
  }
  return out;
}

module.exports = { plan, pushBack, verify, rowPayload };

if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2); const arg = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
    const changes = JSON.parse(fs.readFileSync(path.join(arg('dir'), 'changes.json'), 'utf8'));
    const rd = f => fs.readFileSync(f, 'utf8').trim();
    const book = process.env.MAIN_SPREADSHEET_ID || '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
    if (!a.includes('--verify-only')) {
      const r = await pushBack({ changes, gasUrl: arg('gas-url'), user: arg('user'), password: a.includes('--dry-run') ? '' : rd(arg('pass-file')),
        freezeKey: a.includes('--dry-run') ? '' : rd(arg('freeze-key-file')), dryRun: a.includes('--dry-run') });
      console.log(`Lệnh: ${r.calls}, đã gửi OK: ${r.sent}, lỗi: ${r.failed.length}`); r.failed.slice(0, 20).forEach(f => console.log('  LỖI', f));
      r.manual.forEach(m => console.log(`  LÀM TAY tab ${m.sheet}: ${m.upserts} thêm/sửa, ${m.deletes} xoá (xem ${m.sheet}.upsert.csv / .delete.csv)`));
      if (a.includes('--dry-run')) return;
    }
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL_FILE ? rd(process.env.DATABASE_URL_FILE) : process.env.DATABASE_URL });
    const v = await verify({ pool, changes, pubKey: arg('pub-key'), book });
    v.forEach(x => console.log(`${x.ok ? 'KHỚP' : 'LỆCH'} ${x.sheet}: Sheet ${x.sheetRows} dòng / CSDL ${x.dbRows}` + (x.missing.length ? ` thiếu ${x.missing.join(',')}` : '') + (x.still.length ? ` chưa xoá ${x.still.join(',')}` : '')));
    await pool.end();
    if (v.some(x => !x.ok)) { console.log('Có tab LỆCH — CSV công bố trễ tới ~5 phút: chạy lại với --verify-only'); process.exitCode = 4; }
  })().catch(e => { console.error(e.message); process.exit(1); });
}
