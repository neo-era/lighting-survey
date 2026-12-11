// Mức 1 số hóa 3D — xuất DXF 3D (src/features/dxf3d.js → _generate3dDxf). Kiểm cấu trúc DXF R12 hợp lệ,
// layer riêng, đỉnh trụ có Z, cáp ngầm z<0, toạ độ chân trụ khớp VN-2000 (< 1 mm), nền đường z=0,
// không gọi Overpass lại khi đã có dữ liệu OSM, modal có ô chọn 3D. Run: node tests/dxf3d-export.test.mjs
// D3_DXF_OUT=<thư mục> → ghi file mẫu sample-3D.dxf để soát bằng ezdxf.
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (!c && extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const sb = loadAppSandbox();
ok('sandbox nạp app không lỗi', sb.errors.length === 0, sb.errors.slice(0, 3));
ok('_generate3dDxf là hàm toàn cục', typeof sb.ctx._generate3dDxf === 'function');
if (typeof sb.ctx._generate3dDxf !== 'function') { console.log('\n=== Result:', pass, 'pass /', fail + 1, 'fail ==='); process.exit(1); }

const row = (o) => { const r = new Array(31).fill(''); for (const k in o) r[k] = String(o[k]); return r; };
const LAT0 = 10.7700, LON0 = 106.7000;
const data = [new Array(31).fill('h'),
    row({ 0: 'TU', 1: 'TỦ-ĐỨC-BÀ', 2: '10,7700', 3: '106,7000', 6: 5, 7: 'TỦ-ĐỨC-BÀ' }),
    row({ 0: 'TN', 1: 'TU-NGAM', 2: '10.7695', 3: '106.7000', 6: 6, 7: 'TỦ-ĐỨC-BÀ' })];
for (let i = 1; i <= 6; i++) {
    data.push(row({ 0: 'P' + i, 1: 'DB-' + i, 2: (LAT0 + i * 0.0003).toFixed(6), 3: LON0, 6: i === 6 ? 4 : 1, 7: 'TỦ-ĐỨC-BÀ',
        14: i === 1 ? 'TỦ-ĐỨC-BÀ' : 'DB-' + (i - 1), 21: i === 3 ? 2 : 1, 22: i <= 2 ? 'ngam' : 'noi', 27: i === 4 ? '10' : '' }));
}
data.push(row({ 0: 'PX', 1: 'NO-GPS', 2: '', 3: '', 6: 1, 7: 'TỦ-ĐỨC-BÀ', 14: 'DB-6' }));
sb.ctx.__rows = data;
sb.run('loadedData = __rows;');

// Đường giả chạy Bắc–Nam cách tuyến ~10 m về phía Đông (dữ liệu OSM có sẵn — không được gọi Overpass)
const lonRoad = LON0 + 0.00009;
const osmData = { roads: [{ tags: { highway: 'residential', name: 'Đồng Khởi' }, coords: [[lonRoad, 10.768], [lonRoad, 10.773]] }], buildings: [], water: [], admin: [] };
let overpassCalls = 0;
sb.ctx._fetchOsmBasemap = async () => { overpassCalls++; return osmData; };
const baseOpts = (extra) => Object.assign({ filters: { tus: [], basenames: [], nguoiKS: [], phuongXa: [] },
    outputOffset: { dE: 0, dN: 0 }, cm: 105.75, scale: 1000,
    osmOptions: { roads: true, roadCenter: true, roadEdge: true, roadName: true, roadOther: false, buildings: false, water: false, admin: false },
    _osmPrefetch: { data: osmData, err: null } }, extra || {});

function parse(dxf) {
    const L = dxf.split('\r\n'), P = [];
    for (let i = 0; i + 1 < L.length; i += 2) P.push([L[i].trim(), L[i + 1]]);
    const ents = []; let sec = null;
    for (let i = 0; i < P.length; i++) {
        if (P[i][0] !== '0') continue;
        const e = { t: P[i][1], g: {} };
        for (let j = i + 1; j < P.length && P[j][0] !== '0'; j++) (e.g[P[j][0]] = e.g[P[j][0]] || []).push(P[j][1]);
        if (e.t === 'SECTION') { sec = e.g['2'][0]; continue; }
        e.sec = sec; ents.push(e);
    }
    return { P, ents, lines: L };
}
const n = (e, c, k = 0) => parseFloat(e.g[c][k]);
const lay = e => e.g['8'] && e.g['8'][0];

const dxf = await sb.ctx._generate3dDxf(baseOpts());
if (process.env.D3_DXF_OUT) fs.writeFileSync(path.join(process.env.D3_DXF_OUT, 'sample-3D.dxf'), dxf);
const { P, ents, lines } = parse(dxf);

// ── Cấu trúc ──
ok('dòng chẵn: mã nhóm là số nguyên', P.every(([c]) => /^-?\d+$/.test(c)), P.find(([c]) => !/^-?\d+$/.test(c)));
const nSec = P.filter(([c, v]) => c === '0' && v === 'SECTION').length, nEnd = P.filter(([c, v]) => c === '0' && v === 'ENDSEC').length;
ok('SECTION = ENDSEC (HEADER, TABLES, ENTITIES)', nSec === nEnd && nSec === 3, { nSec, nEnd });
ok('kết thúc bằng 0/EOF', lines[lines.length - 2] === '0' && lines[lines.length - 1] === 'EOF', lines.slice(-3));
ok('HEADER khai báo $ACADVER AC1009 (R12)', /\$ACADVER\r\n1\r\nAC1009/.test(dxf));
ok('không XDATA / APPID (CLAUDE.md v209)', !/\r\n1001\r\n/.test(dxf) && !/\r\nAPPID\r\n/.test(dxf));
ok('không dùng entity ngoài R12 (LWPOLYLINE/MTEXT/3DSOLID…)', !ents.some(e => /^(LWPOLYLINE|MTEXT|3DSOLID|MESH|SPLINE|ELLIPSE|HATCH)$/.test(e.t)));
const body = ents.filter(e => e.sec === 'ENTITIES' && e.t !== 'ENDSEC' && e.t !== 'EOF');
ok('mọi entity trong ENTITIES có layer (8)', body.every(e => lay(e)), body.filter(e => !lay(e)).slice(0, 2).map(e => e.t));
const layerTable = ents.filter(e => e.sec === 'TABLES' && e.t === 'LAYER').map(e => e.g['2'][0]);
ok('mọi layer dùng đều khai báo trong bảng LAYER', [...new Set(body.map(lay))].every(l => layerTable.includes(l)), [...new Set(body.map(lay))].filter(l => !layerTable.includes(l)));
const tabLayer = ents.find(e => e.sec === 'TABLES' && e.t === 'TABLE' && e.g['2'][0] === 'LAYER');
ok('số lượng layer khai báo (70) khớp', tabLayer && n(tabLayer, '70') === layerTable.length, { decl: tabLayer && n(tabLayer, '70'), real: layerTable.length });
ok('đủ layer 3D_TRU, 3D_CAN_DEN, 3D_TU, 3D_CAP_NOI, 3D_CAP_NGAM, 3D_DUONG', ['3D_TRU', '3D_CAN_DEN', '3D_TU', '3D_CAP_NOI', '3D_CAP_NGAM', '3D_DUONG'].every(l => layerTable.includes(l)), layerTable);
// POLYLINE/VERTEX/SEQEND cân bằng
const nPoly = body.filter(e => e.t === 'POLYLINE').length, nSeq = body.filter(e => e.t === 'SEQEND').length;
ok('POLYLINE = SEQEND', nPoly === nSeq && nPoly > 0, { nPoly, nSeq });
ok('mỗi 3DFACE đủ 4 đỉnh x/y/z (10..13, 20..23, 30..33)', body.filter(e => e.t === '3DFACE').every(e => ['10','11','12','13','20','21','22','23','30','31','32','33'].every(c => e.g[c])));

// ── Trụ: toạ độ chân khớp VN-2000, đỉnh có Z ──
const vn = sb.ctx.convertLatLonToVn2000(LAT0 + 0.0003, LON0, 105.75, 0.9999);
const axis = body.filter(e => e.t === 'LINE' && lay(e) === '3D_TRU' && Math.abs(n(e, '10') - n(e, '11')) < 1e-9 && Math.abs(n(e, '20') - n(e, '21')) < 1e-9);
ok('6 trục trụ thẳng đứng (LINE 3D_TRU) — bỏ dòng không toạ độ', axis.length === 6, axis.length);
const a1 = axis.find(e => Math.abs(n(e, '10') - vn.x) < 0.001 && Math.abs(n(e, '20') - vn.y) < 0.001);
ok('chân trụ DB-1 khớp VN-2000 (sai < 1 mm)', !!a1, { vn, first: axis[0] && [n(axis[0], '10'), n(axis[0], '20')] });
ok('trụ DB-1: z chân = 0, z đỉnh = 8 (mặc định STK)', a1 && n(a1, '30') === 0 && Math.abs(n(a1, '31') - 8) < 1e-6);
ok('trụ có cột 27 = 10 → đỉnh z = 10', axis.some(e => Math.abs(n(e, '31') - 10) < 1e-6));
ok('trụ TTLT → đỉnh z = 12', axis.some(e => Math.abs(n(e, '31') - 12) < 1e-6));
ok('thân trụ dạng hộp 3DFACE trên 3D_TRU', body.filter(e => e.t === '3DFACE' && lay(e) === '3D_TRU').length >= 6 * 4);

// ── Cần + đầu đèn ──
const arms = body.filter(e => e.t === 'LINE' && lay(e) === '3D_CAN_DEN');
ok('số cần = tổng số bóng (5×1 + 1×2 = 7)', arms.length === 7, arms.length);
ok('cần nằm ở cao độ thật (z ≥ 8)', arms.every(e => n(e, '30') >= 8 - 1e-6 && n(e, '31') >= 8 - 1e-6));
const arm1 = arms.find(e => Math.abs(n(e, '10') - vn.x) < 0.001 && Math.abs(n(e, '20') - vn.y) < 0.001);
ok('cần DB-1 vươn về phía đường (Đông: x tăng, y gần như giữ)', arm1 && n(arm1, '11') - n(arm1, '10') > 1 && Math.abs(n(arm1, '21') - n(arm1, '20')) < 0.1,
    arm1 && [n(arm1, '11') - n(arm1, '10'), n(arm1, '21') - n(arm1, '20')]);
ok('đầu đèn: điểm POINT trên 3D_DEN (7 điểm)', body.filter(e => e.t === 'POINT' && lay(e) === '3D_DEN').length === 7);

// ── Tủ ──
const tuFaces = body.filter(e => e.t === '3DFACE' && lay(e) === '3D_TU');
ok('2 tủ × 6 mặt hộp', tuFaces.length === 12, tuFaces.length);
const zs = tuFaces.flatMap(e => ['30', '31', '32', '33'].map(c => n(e, c)));
ok('tủ nổi trên mặt đất (z max > 0), tủ ngầm dưới đất (z min < 0)', Math.max(...zs) > 0 && Math.min(...zs) < 0);

// ── Cáp ──
const polys = [];
for (let i = 0; i < body.length; i++) if (body[i].t === 'POLYLINE') {
    const vs = []; let j = i + 1;
    for (; body[j].t === 'VERTEX'; j++) vs.push(body[j]);
    polys.push({ head: body[i], vs });
}
const cab = polys.filter(p => /^3D_CAP_/.test(lay(p.head)));
ok('cáp là POLYLINE 3D (70=8), đỉnh VERTEX 70=32', cab.length > 0 && cab.every(p => n(p.head, '70') === 8 && p.vs.every(v => n(v, '70') === 32)));
ok('cáp: 6 đoạn (DB-1→tủ … DB-6→DB-5), dòng thiếu toạ độ không có cáp', cab.length === 6, cab.length);
const ngam = cab.filter(p => lay(p.head) === '3D_CAP_NGAM');
ok('2 cáp ngầm, mọi đỉnh z ≤ 0 và có z < 0', ngam.length === 2 && ngam.every(p => p.vs.every(v => n(v, '30') <= 0) && p.vs.some(v => n(v, '30') < 0)));
const noi = cab.filter(p => lay(p.head) === '3D_CAP_NOI');
ok('4 cáp nổi treo trên cao (z > 5)', noi.length === 4 && noi.every(p => p.vs.every(v => n(v, '30') > 5)));

// ── Tên trụ ──
const tx = body.filter(e => e.t === 'TEXT' && lay(e) === '3D_TEN_TRU');
ok('8 nhãn tên (6 trụ + 2 tủ) đặt trên cao', tx.length === 8 && tx.filter(e => /^DB-/.test(e.g['1'][0])).every(e => n(e, '30') > 8), tx.length);
ok('tên tiếng Việt mã hoá \\U+', tx.some(e => e.g['1'][0].includes('\\U+')));

// ── Nền đường z=0, tái dùng dữ liệu ──
const road = body.filter(e => /^3D_DUONG/.test(lay(e)));
ok('có nền đường (tim/mép/tên) trên layer 3D_DUONG*', road.length > 0 && road.some(e => lay(e) === '3D_DUONG'));
ok('nền đường ở z = 0', road.every(e => !e.g['30'] || e.g['30'].every(v => parseFloat(v) === 0)));
ok('không còn layer OSM_* trong file 3D', !body.some(e => /^OSM_/.test(lay(e))));
ok('không gọi Overpass khi đã có dữ liệu OSM (_osmPrefetch)', overpassCalls === 0, overpassCalls);

// ── Offset đầu ra + kinh tuyến ──
const dxfOff = await sb.ctx._generate3dDxf(baseOpts({ outputOffset: { dE: -391.75, dN: 223.86 }, osmOptions: null, _osmPrefetch: null }));
const axOff = parse(dxfOff).ents.filter(e => e.t === 'LINE' && lay(e) === '3D_TRU' && n(e, '30') === 0);
ok('offset đầu ra cộng vào toạ độ (dE, dN)', axOff.some(e => Math.abs(n(e, '10') - (vn.x - 391.75)) < 0.001 && Math.abs(n(e, '20') - (vn.y + 223.86)) < 0.001));
ok('không OSM → không layer 3D_DUONG có entity, vẫn không gọi Overpass', !parse(dxfOff).ents.some(e => e.sec === 'ENTITIES' && /^3D_DUONG/.test(lay(e))) && overpassCalls === 0);
const vn6 = sb.ctx.convertLatLonToVn2000(LAT0 + 0.0003, LON0, 105, 0.9996);
const ax6 = parse(await sb.ctx._generate3dDxf(baseOpts({ cm: 105, osmOptions: null, _osmPrefetch: null }))).ents.filter(e => e.t === 'LINE' && lay(e) === '3D_TRU');
ok('kinh tuyến 105° (k0 0,9996) giống bản 2D', ax6.some(e => Math.abs(n(e, '10') - vn6.x) < 0.001 && Math.abs(n(e, '20') - vn6.y) < 0.001));
// OSM bật nhưng chưa có prefetch → tải 1 lần qua _fetchOsmBasemap
await sb.ctx._generate3dDxf(baseOpts({ _osmPrefetch: undefined }));
ok('OSM bật, chưa có dữ liệu → tải đúng 1 lần', overpassCalls === 1, overpassCalls);

// ── Tên trụ có xuống dòng (ô sheet Alt+Enter / nhập Excel) không được làm vỡ cấu trúc cặp mã/giá trị ──
{
    const bad = data.concat([row({ 0: 'NL', 1: 'Trụ A\nB\r\nC', 2: '10.7750', 3: '106.7000', 6: 1, 7: 'TỦ-ĐỨC-BÀ' })]);
    sb.ctx.__rows = bad; sb.run('loadedData = __rows;');
    const dx = await sb.ctx._generate3dDxf(baseOpts({ osmOptions: null, _osmPrefetch: null }));
    sb.ctx.__rows = data; sb.run('loadedData = __rows;');
    const ls = dx.split('\r\n');
    ok('tên trụ có xuống dòng: không dòng nào chứa \\n/\\r, mã nhóm luôn là số', !ls.some(l => /[\r\n]/.test(l)) &&
        parse(dx).P.every(([c]) => /^-?\d+$/.test(c)));
    ok('…chữ vẫn giữ (xuống dòng → khoảng trắng)', ls.some(l => /^Tr\\U\+1EE5 A B C$/.test(l)));
}

// ── Lọc ──
let threw = null;
try { await sb.ctx._generate3dDxf(baseOpts({ filters: { tus: ['KHONG-CO'], basenames: [], nguoiKS: [], phuongXa: [] } })); } catch (e) { threw = e; }
ok('bộ lọc rỗng → báo lỗi rõ', threw && /toạ độ|marker/i.test(threw.message));

// ── UI: modal có ô "Xuất 3D", mặc định tắt, nhớ localStorage ──
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const cb = html.match(/<input[^>]*id="cgExport3d"[^>]*>/);
ok('modal có ô chọn cgExport3d', !!cb);
ok('ô 3D mặc định TẮT (không checked) + lưu localStorage cg_export_3d', cb && !/\schecked(?=[\s>=\/])/.test(cb[0]) && /cg_export_3d/.test(cb[0]));
const ce = fs.readFileSync(path.join(REPO, 'src/features/cad-export.js'), 'utf8');
const d3 = fs.readFileSync(path.join(REPO, 'src/features/dxf3d.js'), 'utf8');
ok('mở modal khôi phục ô 3D từ localStorage', /cg_export_3d/.test(ce) && /cgExport3d/.test(ce));
ok('luồng xuất DXF gọi _cgExport3dIfEnabled (→ _generate3dDxf, tên …-3D.dxf)', (ce.match(/_cgExport3dIfEnabled\(/g) || []).length >= 2 && /_generate3dDxf\(/.test(d3) && /-3D\.dxf/.test(d3));

console.log('\n=== Result:', pass, 'pass /', fail, 'fail ===');
process.exit(fail > 0 ? 1 : 0);
