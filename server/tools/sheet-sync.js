#!/usr/bin/env node
// Job NHẬP BỔ SUNG một chiều Sheet (bản cũ) → máy chủ (container riêng "sheet-import", mạng egress + apps; ls-api KHÔNG gọi Google).
// Mỗi 5 phút (systemd timer lvp-apps-sheet-import). Đọc Sheet bằng nguồn công bố (pub CSV theo gid; không có thì gviz theo tên tab),
// gửi CSV cho ls-api /internal/sheet-sync — ls-api CHỈ THÊM dòng ID mới, không xoá/ghi đè, khác đi → sheet_xung_dot.
//   node tools/sheet-sync.js [--manifest tools/main-sheets.json] [--book <id>] [--pub-key <2PACX-…>]
//        [--src-dir <thư mục CSV giả lập: <tab>.csv>] [--only Tab1,Tab2] [--no-images]
// Mã thoát: 0 ổn · 4 có tab lỗi CSV/ô/tiêu đề/không lấy được · 6 có tab mất cột ID hoặc Sheet trống. Tab lỗi KHÔNG bị đổi.
// ⚠ Khi anh khoá chia sẻ Sheet (bỏ "ai có link cũng xem"), CSV công bố/gviz sẽ không đọc được → chuyển sang
//   Sheets API + service account (values.get UNFORMATTED_VALUE), chia sẻ Sheet cho email service account ở quyền Xem.
'use strict';
const fs = require('fs');
const path = require('path');

// Không bao giờ đọc tab tài khoản/nhật ký/cài đặt qua link công khai
const DENY = new Set(['TaiKhoan', 'LichSu', 'VaiTro', 'NhomNguoiDung', 'Setting', 'Phan quyen', 'ApiKeys', 'Trang tính3', 'rà soát ĐK']);
const rd = f => fs.readFileSync(f, 'utf8').trim();

async function fetchCsv(fetchFn, url) {
  try {
    const r = await fetchFn(url, { redirect: 'follow' });
    const ct = r.headers.get('content-type') || '';
    if (r.status !== 200 || !/text\/csv/.test(ct)) return { ok: false, why: 'HTTP ' + r.status + ' ' + ct.split(';')[0] };
    return { ok: true, text: await r.text() };
  } catch (e) { return { ok: false, why: e.message }; }
}

async function run(o) {
  const fetchFn = o.fetch || fetch;
  const api = o.apiUrl.replace(/\/$/, '');
  const hdr = { 'x-sync-key': o.syncKey, 'content-type': 'application/json' };
  const out = [];
  for (const m of o.manifest) {
    if (DENY.has(m.name) || (o.only && !o.only.has(m.name))) continue;
    let src = null, style = 'pub';
    if (o.srcDir) {
      const f = path.join(o.srcDir, m.name + '.csv');
      if (!fs.existsSync(f)) continue;
      src = { ok: true, text: fs.readFileSync(f, 'utf8') };
    } else {
      src = await fetchCsv(fetchFn, `https://docs.google.com/spreadsheets/d/e/${o.pubKey}/pub?gid=${m.gid}&single=true&output=csv`);
      if (!src.ok && !m.pubOnly) {
        const g = await fetchCsv(fetchFn, `https://docs.google.com/spreadsheets/d/${o.book}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(m.name)}`);
        if (g.ok) { src = g; style = 'gviz'; } else src = { ok: false, why: src.why + ' / gviz ' + g.why };
      }
    }
    if (!src.ok) { out.push({ tab: m.name, code: 4, status: 'error', message: 'Không lấy được CSV: ' + src.why }); continue; }
    let res;
    try {
      const r = await fetchFn(api + '/internal/sheet-sync', { method: 'POST', headers: hdr, body: JSON.stringify({ book: o.book, tab: m.name, csv: src.text, style }) });
      res = await r.json();
    } catch (e) { res = { tab: m.name, code: 4, status: 'error', message: 'ls-api: ' + e.message }; }
    out.push(res);
  }
  const code = out.some(r => r.code === 6) ? 6 : out.some(r => r.code === 4 || r.code === undefined) ? 4 : 0;
  return { code, tabs: out, added: out.reduce((n, r) => n + (r.added || 0), 0) };
}

module.exports = { run, DENY };

if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2); const arg = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
    const manifest = JSON.parse(fs.readFileSync(arg('manifest') || path.join(__dirname, 'main-sheets.json'), 'utf8'));
    const book = arg('book') || process.env.MAIN_SPREADSHEET_ID || '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
    const pubMap = Object.fromEntries(String(process.env.PUB_KEYS || '').split(',').filter(x => x.includes('=')).map(x => x.split('=').map(y => y.trim())));
    const pubKey = arg('pub-key') || Object.keys(pubMap).find(k => pubMap[k] === book);
    const t0 = Date.now();
    const r = await run({ manifest, book, pubKey, srcDir: arg('src-dir'), only: arg('only') ? new Set(arg('only').split(',')) : null,
      apiUrl: process.env.LS_API_URL || 'http://ls-api:3000', syncKey: rd(process.env.SHEET_SYNC_KEY_FILE || '/run/secrets/ls_sheet_sync_key') });
    for (const t of r.tabs) {
      if (t.status === 'ok') { if (t.added || t.conflicts || t.emptyId) console.log(`${t.tab}: +${t.added} dòng mới, ${t.conflicts} khác Sheet, ${t.emptyId} dòng không ID (${t.sheetRows} dòng Sheet)`); }
      else console.log(`${t.tab}: ${t.status.toUpperCase()} (mã ${t.code}) ${t.message || ''}`);
    }
    console.log(`sheet-import: ${r.added} dòng mới, ${r.tabs.length} tab, ${((Date.now() - t0) / 1000).toFixed(1)} s, mã ${r.code}`);
    if (r.added && !a.includes('--no-images')) {
      // ảnh của dòng mới (Drive) → volume ls_images; chỉ tải ảnh chưa có
      const { spawnSync } = require('child_process');
      const x = spawnSync(process.execPath, [path.join(__dirname, 'fetch-images.mjs')], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
      console.log('ảnh:', (x.stdout || '').trim().split('\n').slice(-1)[0] || '(không in)', x.status === 0 ? '' : '(lỗi ' + x.status + ')');
    }
    process.exitCode = r.code;
  })().catch(e => { console.error('sheet-import lỗi:', e.message); process.exitCode = 4; });
}
