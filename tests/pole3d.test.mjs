// Lõi số hóa 3D (src/core/pole3d.js, khối @@POLE3D_START/END) — hàm thuần, không DOM/Leaflet.
// Kiểm: chiều cao data vs mặc định, số cần theo số bóng, hướng cần quay về đường, tủ nổi/ngầm,
// cáp nổi/ngầm (ngầm z < 0), dựng cảnh từ nhiều dòng. Run: node tests/pole3d.test.mjs
import appSrc from '../tools/app-source.cjs';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (!c && extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const angNear = (a, b, tol = 0.5) => { const d = ((a - b) % 360 + 540) % 360 - 180; return Math.abs(d) <= tol; };

const src = appSrc.appSource();
const m = src.match(/\/\/ @@POLE3D_START([\s\S]*?)\/\/ @@POLE3D_END/);
if (!m) { console.log('✗ chưa có khối @@POLE3D_START/END'); console.log('\n=== Result: 0 pass / 1 fail ==='); process.exit(1); }
const P = new Function(m[1] + `
return { P3D_DEFAULTS, p3dNum, p3dPoleHeight, p3dLocalProjector, p3dPoleModel, p3dArmAzimuths,
  p3dIsDrivable, p3dRoadSegments, p3dBuildRoadIndex, p3dNearestRoad, p3dHeadingFromRoad, p3dCableModel, p3dBuildScene };`)();

const row = (o) => { const r = new Array(31).fill(''); for (const k in o) r[k] = String(o[k]); return r; };
const proj = P.p3dLocalProjector(10.77, 106.70);

// ── Số / toạ độ ──
ok('p3dNum đọc "10,75" (dấu phẩy thập phân)', near(P.p3dNum('10,75'), 10.75));
ok('p3dNum rỗng → NaN', isNaN(P.p3dNum('')));
const o0 = proj(10.77, 106.70);
ok('projector cục bộ: gốc = (0,0)', near(o0.x, 0) && near(o0.y, 0));
const oN = proj(10.771, 106.70), oE = proj(10.77, 106.701);
ok('projector: Bắc → y dương ~111 m / 0,001°', oN.y > 110 && oN.y < 112 && near(oN.x, 0, 1e-9));
ok('projector: Đông → x dương ~109 m / 0,001°', oE.x > 108 && oE.x < 110);

// ── Chiều cao ──
ok('STK trống chiều cao → 8 m mặc định', (() => { const h = P.p3dPoleHeight(row({ 6: 1 })); return h.height === 8 && h.heightSource === 'default'; })());
ok('trang trí → 4 m mặc định', P.p3dPoleHeight(row({ 6: 2 })).height === 4);
ok('HTLT → 8,5 m mặc định', P.p3dPoleHeight(row({ 6: 3 })).height === 8.5);
ok('TTLT → 12 m mặc định', P.p3dPoleHeight(row({ 6: 4 })).height === 12);
ok('cột 27 = "10" → 10 m, nguồn data', (() => { const h = P.p3dPoleHeight(row({ 6: 1, 27: '10' })); return h.height === 10 && h.heightSource === 'data'; })());
ok('cột 27 = "7,5" (dấu phẩy) → 7,5 m', P.p3dPoleHeight(row({ 6: 1, 27: '7,5' })).height === 7.5);
ok('cột 27 vô lý (500) → mặc định', P.p3dPoleHeight(row({ 6: 1, 27: '500' })).heightSource === 'default');
ok('hằng số chỉnh được: defaults.poleHeight ghi đè', P.p3dPoleHeight(row({ 6: 1 }), { poleHeight: { 1: 9 } }).height === 9);

// ── Mô hình trụ ──
const base = { 2: '10,77', 3: '106.70', 6: 1, 1: 'T1' };
const m1 = P.p3dPoleModel(row(base), { project: proj, heading: 90, headingSource: 'road' });
ok('trụ: kind=pole, chân (0,0,0)', m1.kind === 'pole' && near(m1.base.x, 0) && near(m1.base.y, 0) && m1.base.z === 0);
ok('trụ: top.z = chiều cao 8', m1.top.z === 8 && m1.height === 8 && m1.heightSource === 'default');
ok('1 bóng → 1 cần, hướng = heading 90° (Đông)', m1.arms.length === 1 && angNear(m1.arms[0].azimuth, 90));
const a0 = m1.arms[0];
ok('cần 1: đầu đèn lệch Đông = độ vươn, z = đỉnh + vươn·tan(ngẩng)', near(a0.head.x, a0.reach, 1e-9) && near(a0.head.y, 0, 1e-9) &&
    near(a0.head.z, 8 + a0.reach * Math.tan(a0.tilt * Math.PI / 180), 1e-9), a0);
ok('cần: gốc cần = đỉnh trụ', near(a0.start.x, 0) && near(a0.start.z, 8));
ok('heading/headingSource giữ nguyên', m1.heading === 90 && m1.headingSource === 'road');
const nArms = n => P.p3dPoleModel(row({ ...base, 21: n }), { project: proj, heading: 0 }).arms.map(a => a.azimuth);
ok('2 bóng → 2 cần đối xứng (0°, 180°)', JSON.stringify(nArms(2)) === JSON.stringify([0, 180]));
ok('3 bóng → 3 cần (0, 180, 90)', JSON.stringify(nArms(3)) === JSON.stringify([0, 180, 90]));
ok('4 bóng → 4 cần (0, 180, 90, 270)', JSON.stringify(nArms(4)) === JSON.stringify([0, 180, 90, 270]));
ok('9 bóng → kẹp về 4 cần; trống → 1 cần', nArms(9).length === 4 && nArms('').length === 1);
ok('không heading → 0° + headingSource=default', (() => { const mm = P.p3dPoleModel(row(base), { project: proj }); return mm.heading === 0 && mm.headingSource === 'default'; })());
ok('lampCount theo số cần', P.p3dPoleModel(row({ ...base, 21: 3 }), { project: proj }).lampCount === 3);
ok('dòng thiếu toạ độ → null', P.p3dPoleModel(row({ 6: 1 }), { project: proj }) === null);
ok('loại đèn / công suất / trạng thái được mang theo', (() => {
    const mm = P.p3dPoleModel(row({ ...base, 10: 'LED', 11: '100W', 29: 'moi_led' }), { project: proj });
    return mm.lampType === 'LED' && mm.power === '100W' && mm.state === 'moi_led';
})());

// ── Tủ ──
const cab5 = P.p3dPoleModel(row({ ...base, 6: 5 }), { project: proj });
ok('tủ nổi: kind=cabinet, hộp trên mặt đất (zMin=0, zMax>0)', cab5.kind === 'cabinet' && cab5.box.zMin === 0 && cab5.box.zMax > 0 && cab5.arms.length === 0);
const cab6 = P.p3dPoleModel(row({ ...base, 6: 6 }), { project: proj });
ok('tủ ngầm: hộp dưới mặt đất (zMax=0, zMin<0)', cab6.box.zMax === 0 && cab6.box.zMin < 0);
ok('tủ: có kích thước rộng/sâu', cab5.box.width > 0 && cab5.box.depth > 0);

// ── Đường + hướng ──
ok('drivable: residential có, footway không', P.p3dIsDrivable({ highway: 'residential' }) && !P.p3dIsDrivable({ highway: 'footway' }));
// Đường chạy Bắc–Nam tại x = +10 m (kinh độ lệch Đông)
const lonRoad = 106.70 + 10 / 109.4 * 0.001;
const roads = [{ tags: { highway: 'residential' }, coords: [[lonRoad, 10.769], [lonRoad, 10.771]] },
               { tags: { highway: 'footway' }, coords: [[106.6999, 10.769], [106.6999, 10.771]] }];
const segs = P.p3dRoadSegments(roads, proj);
ok('p3dRoadSegments bỏ lối đi bộ, giữ 1 đoạn', segs.length === 1, segs.length);
const idx = P.p3dBuildRoadIndex(segs, 50);
const nr = P.p3dNearestRoad(0, 0, idx, 40);
ok('p3dNearestRoad: cách ~10 m', nr && Math.abs(nr.dist - 10) < 0.2, nr);
const hd = P.p3dHeadingFromRoad(0, 0, idx);
ok('heading quay về đường phía Đông ≈ 90°, nguồn road', hd.source === 'road' && angNear(hd.heading, 90, 1), hd);
const hdW = P.p3dHeadingFromRoad(20, 0, idx);
ok('trụ bên kia đường → heading ≈ 270°', angNear(hdW.heading, 270, 1), hdW);
const hdOn = P.p3dHeadingFromRoad(segs[0].x1, 0, idx);
ok('trụ nằm trên tim → heading vuông góc trục đường (90 hoặc 270)', angNear(hdOn.heading, 90, 1) || angNear(hdOn.heading, 270, 1), hdOn);
ok('không có đường gần → default 0°', (() => { const h = P.p3dHeadingFromRoad(500, 500, idx); return h.source === 'default' && h.heading === 0; })());
ok('không có đường + có trụ cha → vuông góc tuyến cáp, nguồn parent', (() => {
    const h = P.p3dHeadingFromRoad(0, 0, null, { parent: { x: 0, y: -30 } });
    return h.source === 'parent' && (angNear(h.heading, 90, 1) || angNear(h.heading, 270, 1));
})());
ok('index null + không cha → default', P.p3dHeadingFromRoad(0, 0, null).source === 'default');

// ── Cáp ──
const pa = P.p3dPoleModel(row({ ...base, 1: 'A' }), { project: proj });
const ch = P.p3dPoleModel(row({ ...base, 1: 'B', 2: '10.7703' }), { project: proj });
const cn = P.p3dCableModel(ch, pa, 'noi');
ok('cáp nổi: 2 điểm, treo gần đỉnh (z = cao − 0,5)', cn.type === 'noi' && cn.points.length === 2 && near(cn.points[0][2], 7.5) && near(cn.points[1][2], 7.5), cn);
ok('cáp nổi: điểm đầu = trụ con, cuối = trụ cha', near(cn.points[0][1], ch.base.y) && near(cn.points[1][1], pa.base.y));
const cg = P.p3dCableModel(ch, pa, 'ngam');
ok('cáp ngầm: mọi điểm z ≤ 0, đoạn chính z = −0,7', cg.type === 'ngam' && cg.points.every(p => p[2] <= 0) && cg.points.some(p => near(p[2], -0.7)), cg);
ok('cáp ngầm: có ống lên tại chân 2 trụ (4 điểm)', cg.points.length === 4 && cg.points[0][2] === 0 && cg.points[3][2] === 0);
ok('cáp: loại trống → nổi (mặc định)', P.p3dCableModel(ch, pa, '').type === 'noi');
ok('cáp: thiếu cha → null', P.p3dCableModel(ch, null, 'noi') === null);
ok('cáp nổi về tủ nổi: điểm cuối ở nóc tủ', (() => { const c = P.p3dCableModel(ch, cab5, 'noi'); return near(c.points[1][2], cab5.box.zMax); })());
ok('cáp: chiều dài ngang', near(cn.length, Math.hypot(ch.base.x - pa.base.x, ch.base.y - pa.base.y), 1e-9));

// ── Dựng cảnh ──
const rows = [
    row({ 0: 'T0', 1: 'TU1', 2: '10.77', 3: '106.70', 6: 5 }),
    row({ 0: 'P1', 1: 'P1', 2: '10.7701', 3: '106.70', 6: 1, 14: 'TU1', 22: 'ngam' }),
    row({ 0: 'P2', 1: 'P2', 2: '10.7702', 3: '106.70', 6: 1, 14: 'P1', 21: 2, 27: '10' }),
    row({ 0: 'P3', 1: 'P3', 2: '', 3: '', 6: 1, 14: 'P2' }),
];
const sc = P.p3dBuildScene(rows, { project: proj, roadIndex: idx });
ok('cảnh: 3 đối tượng có toạ độ, bỏ dòng thiếu', sc.objects.length === 3 && sc.stats.skippedNoCoord === 1, sc.stats);
ok('cảnh: 2 cáp (P1→TU1 ngầm, P2→P1 nổi); P3 thiếu toạ độ không có cáp', sc.cables.length === 2 && sc.cables.some(c => c.type === 'ngam') && sc.cables.some(c => c.type === 'noi'));
ok('cảnh: heading lấy theo đường (≈90°)', sc.objects.filter(o => o.kind === 'pole').every(o => o.headingSource === 'road' && angNear(o.heading, 90, 1)));
ok('cảnh: thống kê nguồn chiều cao', sc.stats.heightData === 1 && sc.stats.heightDefault === 1, sc.stats);
ok('cảnh: resolveParent tuỳ biến được', (() => {
    const s2 = P.p3dBuildScene(rows, { project: proj, resolveParent: () => null });
    return s2.cables.length === 0;
})());
ok('cảnh: mỗi object giữ tham chiếu row', sc.objects.every(o => Array.isArray(o.row)));

ok('lõi không đụng DOM/Leaflet/window', !/\b(document|window|L\.|localStorage|loadedData)\b/.test(m[1].replace(/\/\/.*$/gm, '')));

// ── Trụ cha NẰM NGOÀI tập dòng (bộ lọc / giới hạn khung nhìn) — giống bản 2D (_parentLL tra toàn bộ dữ liệu) ──
{
    const par = row({ 0: 'PA', 1: 'CHA', 2: '10.7700', 3: '106.7000', 6: 1 });
    const child = row({ 0: 'CH', 1: 'CON', 2: '10.7700', 3: '106.7003', 6: 1, 14: 'CHA' });   // cha ở phía Tây
    const sc = P.p3dBuildScene([child], { project: proj, resolveParent: r => (r === child ? par : null) });
    const o = sc.objects[0];
    ok('cha ngoài tập dòng vẫn dùng để định hướng cần (headingSource = parent)', o && o.headingSource === 'parent', o && o.headingSource);
    ok('…hướng cần vuông góc tuyến cáp (0° hoặc 180°)', o && (angNear(o.heading, 0) || angNear(o.heading, 180)), o && o.heading);
    ok('…nhưng KHÔNG vẽ cáp tới cha ngoài tập dòng (đếm cableNoParent)', sc.cables.length === 0 && sc.stats.cableNoParent === 1);
}

console.log('\n=== Result:', pass, 'pass /', fail, 'fail ===');
process.exit(fail > 0 ? 1 : 0);
