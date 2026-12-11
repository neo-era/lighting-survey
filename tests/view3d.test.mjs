// Mức 2 số hóa 3D — "Xem 3D" trong app (src/features/view3d.js).
// Phần thuần (khối // @@VIEW3D_START … // @@VIEW3D_END) dựng dữ liệu cảnh từ rows: màu theo trạng thái / theo tủ,
// số instance, giới hạn theo khung nhìn, heightSource, chú giải, nền đường/nhà OSM.
// Phần giao diện: nút ☰ trỏ hàm có thật, three.js nạp lười (không có thẻ <script> three trong index.html).
// Run: node tests/view3d.test.mjs
import appSrc from '../tools/app-source.cjs';
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';
import path from 'path';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (!c && extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };
const done = () => { console.log('\n=== Result:', pass, 'pass /', fail, 'fail ==='); process.exit(fail ? 1 : 0); };
const REPO = appSrc.REPO;

const src = appSrc.appSource();
const mP = src.match(/\/\/ @@POLE3D_START([\s\S]*?)\/\/ @@POLE3D_END/);
const mV = src.match(/\/\/ @@VIEW3D_START([\s\S]*?)\/\/ @@VIEW3D_END/);
ok('có khối @@VIEW3D_START/END trong mã nguồn app', !!mV);
if (!mP || !mV) done();
const V = new Function(mP[1] + mV[1] + `
return { V3D_MAX_OBJECTS, V3D_STATE_STYLES, _v3dStateKey, _v3dStateStyle, _v3dHasCoord, _v3dFilterRows, _v3dLimitRows,
  _v3dCabinetColors, _v3dRoadWidth, _v3dBuildSceneData, _v3dInfo };`)();

const row = (o) => { const r = new Array(31).fill(''); for (const k in o) r[k] = String(o[k]); return r; };
const LAT0 = 10.7700, LON0 = 106.7000;

// ── Trạng thái → kiểu tô ──
ok('trạng thái rỗng → "chua" (chưa phân loại)', V._v3dStateKey('') === 'chua');
ok('giu / thu / moi_led / moi_led_thay / thao_lap giữ nguyên khoá', ['giu', 'thu', 'moi_led', 'moi_led_thay', 'thao_lap'].every(k => V._v3dStateKey(k) === k));
ok('thu_can, thu_udc, thu_can_udc gộp nhóm "thu_*" riêng (khác "thu")', ['thu_can', 'thu_udc', 'thu_can_udc'].every(k => V._v3dStateKey(k) === 'thu_kem'));
ok('lắp mới chi tiết (moi_stk_170w…) → "moi_khac"', V._v3dStateKey('moi_stk_170w') === 'moi_khac');
ok('giá trị lạ → "khac"', V._v3dStateKey('xyz') === 'khac');
const keys = V.V3D_STATE_STYLES.map(s => s.key);
ok('bảng màu trạng thái có đủ khoá + nhãn + màu #rrggbb', ['chua', 'giu', 'thu', 'thu_kem', 'moi_led', 'moi_led_thay', 'moi_khac', 'thao_lap', 'khac']
    .every(k => keys.includes(k)) && V.V3D_STATE_STYLES.every(s => /^#[0-9a-f]{6}$/i.test(s.color) && s.label));
ok('màu trạng thái khác nhau đôi một', new Set(V.V3D_STATE_STYLES.map(s => s.color.toLowerCase())).size === V.V3D_STATE_STYLES.length);

// ── Lọc như bản đồ ──
const rows = [
    row({ 0: 'TU', 1: 'TU-A', 2: '10,7700', 3: '106,7000', 6: 5, 7: 'TU-A', 29: 'giu' }),
    row({ 0: 'TN', 1: 'TU-B', 2: '10.7690', 3: '106.7010', 6: 6, 7: 'TU-B' })
];
for (let i = 1; i <= 6; i++) rows.push(row({ 0: 'P' + i, 1: 'A-' + i, 2: (LAT0 + i * 0.0003).toFixed(6), 3: LON0, 6: i === 6 ? 4 : 1,
    7: i <= 4 ? 'TU-A' : 'TU-B', 10: 'LED', 11: '100W', 14: i === 1 ? 'TU-A' : 'A-' + (i - 1), 21: i === 3 ? 2 : 1,
    22: i <= 2 ? 'ngam' : 'noi', 27: i === 4 ? '10' : '', 29: ['moi_led', 'thu', 'giu', 'moi_led_thay', 'thao_lap', 'thu_can'][i - 1], 5: i % 2 ? 'lam' : 'hung' }));
rows.push(row({ 0: 'PX', 1: 'NO-GPS', 2: '', 3: '', 6: 1, 7: 'TU-A' }));

const noF = { types: [], nguoiKS: '', phuongXa: '', duong: '', tuDieuKhien: [] };
ok('không lọc → giữ mọi dòng', V._v3dFilterRows(rows, noF).length === rows.length);
ok('lọc tủ TU-B', V._v3dFilterRows(rows, Object.assign({}, noF, { tuDieuKhien: ['TU-B'] })).every(r => r[7] === 'TU-B'));
ok('lọc loại [5,6] → chỉ tủ', V._v3dFilterRows(rows, Object.assign({}, noF, { types: [5, 6] })).length === 2);
ok('lọc người KS', V._v3dFilterRows(rows, Object.assign({}, noF, { nguoiKS: 'hung' })).length === 3);
ok('_v3dHasCoord: dòng không GPS → false', !V._v3dHasCoord(rows[rows.length - 1]) && V._v3dHasCoord(rows[0]));

// ── Giới hạn số đối tượng ──
const many = [];
for (let i = 0; i < 5000; i++) many.push(row({ 0: 'M' + i, 1: 'M' + i, 2: (10.70 + (i % 100) * 0.001).toFixed(6), 3: (106.60 + Math.floor(i / 100) * 0.001).toFixed(6), 6: 1 }));
const lAll = V._v3dLimitRows(rows, { max: 3000 });
ok('ít dòng → không giới hạn, bỏ dòng không GPS', lAll.mode === 'all' && lAll.rows.length === rows.length - 1 && lAll.noCoord === 1);
const bounds = { minLat: 10.70, maxLat: 10.72, minLon: 106.60, maxLon: 106.62 };   // 21 × 21 điểm = 441
const lView = V._v3dLimitRows(many, { max: 3000, bounds });
ok('quá nhiều → chỉ lấy trong khung nhìn', lView.mode === 'viewport' && lView.rows.length === 441 && lView.total === 5000, { mode: lView.mode, n: lView.rows.length });
const lNear = V._v3dLimitRows(many, { max: 100, bounds });
ok('khung nhìn vẫn quá nhiều → lấy N gần tâm khung', lNear.mode === 'viewport-nearest' && lNear.rows.length === 100, { mode: lNear.mode, n: lNear.rows.length });
const cLat = (bounds.minLat + bounds.maxLat) / 2, cLon = (bounds.minLon + bounds.maxLon) / 2;
const kLon = Math.cos(cLat * Math.PI / 180);
const dist = r => Math.hypot(parseFloat(r[2]) - cLat, (parseFloat(r[3]) - cLon) * kLon);
const maxIn = Math.max(...lNear.rows.map(dist));
const outsideCloser = lView.rows.filter(r => !lNear.rows.includes(r)).some(r => dist(r) < maxIn - 1e-9);
ok('N gần tâm: không có điểm ngoài nhóm nào gần tâm hơn', !outsideCloser);
const lNoB = V._v3dLimitRows(many, { max: 3000 });
ok('quá nhiều, không có khung nhìn → cắt còn max', lNoB.rows.length === 3000 && lNoB.mode === 'cap');

// ── Màu theo tủ ──
const cc = V._v3dCabinetColors(['TU-B', 'TU-A', 'TU-A', '']);
ok('màu theo tủ: mỗi tủ 1 màu, ổn định theo tên (sắp xếp)', cc.get('TU-A') && cc.get('TU-B') && cc.get('TU-A') !== cc.get('TU-B')
    && V._v3dCabinetColors(['TU-A', 'TU-B']).get('TU-A') === cc.get('TU-A'));

// ── Dựng dữ liệu cảnh ──
const sc = V._v3dBuildSceneData(lAll.rows, { colorMode: 'state' });
ok('cảnh: 6 trụ + 2 tủ', sc.poles.length === 6 && sc.cabinets.length === 2, { p: sc.poles.length, c: sc.cabinets.length });
ok('cần đèn: tổng = số bóng (A-3 có 2 bóng → 7)', sc.arms.length === 7 && sc.heads.length === 7);
const pA4 = sc.poles.find(p => p.info.name === 'A-4');
ok('A-4 có cột 27 = 10 → cao 10 m, heightSource data, không mờ', pA4 && pA4.h === 10 && pA4.heightSource === 'data' && !pA4.faded);
const pA1 = sc.poles.find(p => p.info.name === 'A-1');
ok('A-1 chiều cao mặc định 8 m → faded (phân biệt)', pA1 && pA1.h === 8 && pA1.heightSource === 'default' && pA1.faded);
const stColor = k => V.V3D_STATE_STYLES.find(s => s.key === k).color;
ok('tô theo trạng thái: A-1 moi_led, A-2 thu, A-6 thu_kem', pA1.color === stColor('moi_led')
    && sc.poles.find(p => p.info.name === 'A-2').color === stColor('thu') && sc.poles.find(p => p.info.name === 'A-6').color === stColor('thu_kem'));
ok('toạ độ cục bộ quanh tâm cảnh (|x|,|y| < 2 km)', sc.poles.every(p => Math.abs(p.x) < 2000 && Math.abs(p.y) < 2000));
ok('cáp: 1 tủ→A-1 + 5 đoạn = 6 (ngầm 2, nổi 4)', sc.cables.underground.length === 2 && sc.cables.aerial.length === 4,
    { u: sc.cables.underground.length, a: sc.cables.aerial.length });
ok('cáp ngầm có điểm z < 0', sc.cables.underground.every(c => c.some(p => p[2] < 0)));
ok('cáp nổi treo trên cao (z > 0)', sc.cables.aerial.every(c => c.every(p => p[2] > 0)));
const tuB = sc.cabinets.find(c => c.info.name === 'TU-B');
ok('tủ ngầm: vẽ nắp nhìn thấy trên mặt đất (zMax > 0, mỏng)', tuB && tuB.zMax > 0 && tuB.zMax - tuB.zMin < 0.3 && tuB.underground);
const leg = sc.legend;
ok('chú giải chỉ gồm trạng thái có mặt + đếm đúng', leg.items.find(i => i.key === 'moi_led').count === 1
    && leg.items.find(i => i.key === 'giu').count === 2 && !leg.items.some(i => i.key === 'khac'), leg.items);
ok('chú giải có ghi chú chiều cao giả định (số trụ mặc định)', leg.heightDefault === 5 && leg.heightData === 1);
ok('stats: trụ/tủ/cáp', sc.stats.poles === 6 && sc.stats.cabinets === 2 && sc.stats.cables === 6);
ok('thẻ thông tin trụ có tên, tủ, đèn, công suất, chiều cao + nguồn, trạng thái', (() => {
    const t = V._v3dInfo(pA4); return /A-4/.test(t.title) && t.lines.some(l => /TU-A/.test(l.v)) && t.lines.some(l => /LED/.test(l.v))
        && t.lines.some(l => /100W/.test(l.v)) && t.lines.some(l => /10 m/.test(l.v) && /số liệu/.test(l.v)) && t.lines.some(l => /LED/.test(l.v) && l.k === 'Trạng thái'); })());
ok('thẻ thông tin trụ giả định ghi rõ "giả định"', V._v3dInfo(pA1).lines.some(l => /giả định/.test(l.v)));

const scT = V._v3dBuildSceneData(lAll.rows, { colorMode: 'cabinet' });
const ccT = V._v3dCabinetColors(lAll.rows.map(r => r[7]));
ok('tô theo tủ: trụ cùng tủ cùng màu, khác tủ khác màu', scT.poles.find(p => p.info.name === 'A-1').color === ccT.get('TU-A')
    && scT.poles.find(p => p.info.name === 'A-5').color === ccT.get('TU-B') && scT.legend.mode === 'cabinet' && scT.legend.items.length === 2);

// ── Nền OSM ──
const lonRoad = LON0 + 0.00009;
const osm = { roads: [{ tags: { highway: 'residential', name: 'Đồng Khởi' }, coords: [[lonRoad, 10.768], [lonRoad, 10.773]] },
                      { tags: { highway: 'footway' }, coords: [[LON0 - 0.0002, 10.768], [LON0 - 0.0002, 10.772]] }],
              buildings: [{ tags: { building: 'yes', 'building:levels': '5' }, coords: [[106.7003, 10.7705], [106.7004, 10.7705], [106.7004, 10.7706], [106.7003, 10.7706], [106.7003, 10.7705]] },
                          { tags: { building: 'yes' }, coords: [[106.7006, 10.7705], [106.7007, 10.7705], [106.7007, 10.7706], [106.7006, 10.7705]] }] };
const scO = V._v3dBuildSceneData(lAll.rows, { colorMode: 'state', osmData: osm });
ok('đường OSM: chỉ đường xe chạy, có bề rộng', scO.roads.length === 1 && scO.roads[0].width > 3 && scO.roads[0].pts.length === 2);
ok('đường ở z=0 (toạ độ 2D)', scO.roads[0].pts.every(p => p.length === 2));
ok('nhà: 5 tầng → 16 m; không có tầng → 2 tầng 6,4 m', scO.buildings.length === 2 && Math.abs(scO.buildings[0].height - 16) < 1e-9 && Math.abs(scO.buildings[1].height - 6.4) < 1e-9);
ok('nhà: vòng không lặp điểm cuối', scO.buildings.every(b => { const r = b.ring, a = r[0], z = r[r.length - 1]; return r.length >= 3 && (a[0] !== z[0] || a[1] !== z[1]); }));
ok('có đường → hướng cần quay về đường (headingRoad > 0)', scO.stats.headingRoad > 0 && sc.stats.headingRoad === 0);
ok('_v3dRoadWidth: width tag / lanes / mặc định', V._v3dRoadWidth({ width: '9' }) === 9 && V._v3dRoadWidth({ lanes: '2' }) === 7 && V._v3dRoadWidth({ highway: 'residential' }) > 3);

// ── Hiệu năng phần thuần ──
const big = [];
for (let i = 0; i < 3000; i++) big.push(row({ 0: 'B' + i, 1: 'B' + i, 2: (10.70 + (i % 60) * 0.0003).toFixed(6), 3: (106.60 + Math.floor(i / 60) * 0.0003).toFixed(6), 6: 1 + (i % 4), 7: 'T' + (i % 20), 14: i % 60 ? 'B' + (i - 1) : '', 21: 1 + (i % 2), 29: ['giu', 'thu', 'moi_led'][i % 3] }));
const t0 = Date.now();
const scB = V._v3dBuildSceneData(big, { colorMode: 'state' });
const ms = Date.now() - t0;
ok(`3000 trụ dựng dữ liệu cảnh < 1500 ms (đo: ${ms} ms)`, ms < 1500 && scB.poles.length + scB.cabinets.length === 3000);

// ── Giao diện + nạp lười ──
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
ok('index.html nạp src/features/view3d.js', html.includes('<script src="src/features/view3d.js"></script>'));
ok('index.html KHÔNG có thẻ <script> three.js (nạp lười)', !/<script[^>]+three[@./]/i.test(html));
const btn = html.match(/<button[^>]*id="btnView3d"[^>]*>/);
ok('nút #btnView3d trong ☰ panel gọi openView3D()', !!btn && /onclick="openView3D\(\)"/.test(btn[0]));
const secExport = html.indexOf('id="sec-export"'), secEnd = html.indexOf('ctrl-divider', secExport);
ok('nút Xem 3D nằm trong nhóm Xuất dữ liệu', btn && html.indexOf(btn[0]) > secExport && html.indexOf(btn[0]) < secEnd);
const vsrc = fs.readFileSync(path.join(REPO, 'src/features/view3d.js'), 'utf8');
ok('view3d.js ghim phiên bản three cố định (three@0.160.1)', /three@0\.160\.1/.test(vsrc));
ok('view3d.js không dùng thư viện cần token (mapbox/cesium ion)', !/mapbox|cesium/i.test(vsrc));
ok('view3d.js không dùng var(--text) làm nền', !/background(-color)?\s*:\s*var\(--text\)/.test(vsrc));
const sw = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
ok('sw.js precache view3d.js', sw.includes("'src/features/view3d.js'"));

const sb = loadAppSandbox();
ok('sandbox nạp app không lỗi', sb.errors.length === 0, sb.errors.slice(0, 3));
for (const fn of ['openView3D', 'closeView3D', '_v3dLoadThree', '_v3dBuildSceneData', '_v3dNorth', '_v3dSetColorMode', '_v3dToggleCones'])
    ok(`${fn} là hàm toàn cục`, typeof sb.ctx[fn] === 'function');
ok('lúc nạp trang chưa tải three (_v3dThree null)', sb.run('typeof _v3dThree === "undefined" ? "u" : String(_v3dThree)') === 'null');
// mọi on*="…" trong view3d.js trỏ hàm có thật
const handlers = new Set();
for (const m of vsrc.matchAll(/\son(?:click|change|input)="([^"]+)"/g)) for (const c of m[1].matchAll(/(?:^|[;\s(!])([A-Za-z_$][\w$]*)\s*\(/g)) handlers.add(c[1]);
const bad = [...handlers].filter(h => !['event', 'this', 'stopPropagation'].includes(h) && typeof sb.ctx[h] !== 'function');
ok('handler trong overlay 3D đều là hàm có thật', bad.length === 0 && handlers.size > 0, bad);

done();
