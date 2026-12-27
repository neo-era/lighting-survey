// K4/K5 — mở app thật tại khaosat.lavipco.com bằng Chromium (Playwright), không gõ mật khẩu vào trang:
// lấy phiên qua API rồi đặt vào localStorage như app tự làm sau khi đăng nhập.
// Chạy: docker run --rm -v <pwfile>:/run/pw:ro -v <out>:/out -v <dir này>:/k mcr.microsoft.com/playwright:v1.57.0-noble \
//         sh -c "cd /k && npm i -s playwright@1.57.0 && node k4-browser.mjs"
import { chromium } from 'playwright';
import fs from 'fs';
const U = process.env.U || 'https://khaosat.lavipco.com';
const pw = fs.readFileSync('/run/pw', 'utf8').trim();
const lg = await (await fetch(U + '/api/gas', { method: 'POST', body: JSON.stringify({ action: 'login', username: 'thu.maychu', password: pw }) })).json();
if (lg.status !== 'ok') { console.log('LOGIN LỖI', lg.message); process.exit(1); }
const session = Object.assign({}, lg.user, { token: lg.token });

const out = { hosts: {}, consoleErrors: [], steps: {} };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
await ctx.addInitScript(s => { try { localStorage.setItem('ks_user', s); } catch (e) {} }, JSON.stringify(session));
const page = await ctx.newPage();
page.on('request', r => { try { const h = new URL(r.url()).hostname; out.hosts[h] = (out.hosts[h] || 0) + 1; } catch (e) {} });
page.on('console', m => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 200)); });
page.on('dialog', d => d.accept());

await page.goto(U + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => typeof switchDistrict === 'function' && typeof map !== 'undefined' && map, null, { timeout: 60000 });
await page.waitForTimeout(4000);
out.steps.banner = await page.evaluate(() => ({ thu: !!document.getElementById('lsTrialBanner'), songSong: (document.getElementById('lsServerNote') || {}).textContent || '' }));
// ID do bản mới sinh: M- + UUID
out.steps.newId = await page.evaluate(() => typeof generateId === 'function' ? generateId() : '(không có generateId)');
// màn hình "Dữ liệu từ bản cũ cần xem" (tài khoản thử là admin)
out.steps.xungDot = await page.evaluate(async () => {
  for (let i = 0; i < 20 && !document.getElementById('btnSheetXungDot'); i++) await new Promise(r => setTimeout(r, 500));
  const btn = !!document.getElementById('btnSheetXungDot');
  openSheetXungDot();
  for (let i = 0; i < 20 && /Đang tải/.test((document.getElementById('xdList') || {}).textContent || 'Đang tải'); i++) await new Promise(r => setTimeout(r, 500));
  const t = (document.getElementById('xdList') || {}).textContent || '';
  document.getElementById('xdOverlay').style.display = 'none';
  return { nut: btn, noiDung: t.slice(0, 80), soMuc: document.querySelectorAll('#xdList .xd-it').length };
});

// 1. tải bản đồ 1 địa bàn
await page.evaluate(() => switchDistrict('Hung'));
await page.waitForFunction(() => Array.isArray(loadedData) && loadedData.length > 100 && currentSheet === 'Hung', null, { timeout: 90000 });
await page.waitForTimeout(3000);
out.steps.loadHung = await page.evaluate(() => ({ rows: loadedData.length - 1, markers: markers.length, sheet: currentSheet }));
await page.screenshot({ path: '/out/k4-ban-do-hung.png' });

// 2. thêm → sửa → xoá 1 trụ thử (đúng hàm app dùng khi bấm Lưu)
out.steps.crud = await page.evaluate(async () => {
  const base = loadedData[1].slice();
  const row = Array(31).fill('');
  row[0] = 'Q_THU_K4_' + Date.now(); row[1] = 'THU-K4'; row[2] = base[2]; row[3] = base[3]; row[5] = 'thu.maychu'; row[6] = '1'; row[7] = base[7]; row[17] = base[17]; row[18] = base[18];
  loadedData.push(row);
  const add = await syncRowToGAS(row, { silent: true });
  row[1] = 'THU-K4-SUA'; row[4] = 'đã sửa';
  const edit = await syncRowToGAS(row, { silent: true, oldTenTru: 'THU-K4' });
  const csv1 = await (await fetch('/api/csv/Hung')).text();
  const del = await (await fetch(KHAOSAT_GAS_URL, { method: 'POST', body: JSON.stringify({ action: 'delete_row', sheet: 'Hung', id: row[0], tenTru: row[1] }) })).json();
  const csv2 = await (await fetch('/api/csv/Hung')).text();
  loadedData.pop();
  return { add, edit, sauSua: csv1.includes('THU-K4-SUA') && !csv1.includes(',THU-K4,'), xoa: del.status, sauXoa: !csv2.includes(row[0]) };
});

// 3. xuất DXF bản vẽ mặt bằng 1 tủ
out.steps.dxf = await page.evaluate(async () => {
  const tu = String(loadedData.slice(1).find(r => r[7])[7]);
  const dxf = await _generateCadDrawing({ filters: { tus: [tu] }, templateId: 'knop12', scale: 1000, cm: 105.75, paper: 'a3', outputOffset: { dE: 0, dN: 0 }, realBlocks: true, metadata: {} });
  const s = typeof dxf === 'string' ? dxf : (dxf && (dxf.dxf || dxf.text)) || '';
  return { tu, bytes: s.length, ok: /SECTION/.test(s) && /EOF\s*$/.test(s), inserts: (s.match(/\nINSERT\r?\n/g) || []).length };
});

// 4. ảnh đã chuyển về máy chủ
out.steps.img = await page.evaluate(async () => {
  const r = loadedData.slice(1).find(x => /googleusercontent|drive\.google/.test(String(x[12])));
  if (!r) return { note: 'tab không có ảnh' };
  const u = _migrateDriveUrl(String(r[12]).split(/[;|, ]+/).find(s => /google/.test(s)));
  const res = await fetch(u);
  return { url: u, status: res.status, type: res.headers.get('content-type') };
});

out.k5_noScriptGoogle = !Object.keys(out.hosts).some(h => h === 'script.google.com');
out.k5_noDocsGoogle = !Object.keys(out.hosts).some(h => h === 'docs.google.com');
await browser.close();
fs.writeFileSync('/out/k4.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
