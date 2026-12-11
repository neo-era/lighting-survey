// Mức 3 số hóa 3D — "bản sao số" glTF nhị phân (.glb) + IFC4 (STEP .ifc). src/features/twin3d.js
// Phần 1: khối thuần @@TWIN3D (trích bằng tools/app-source.cjs, ghép với @@POLE3D) — cấu trúc GLB, extras,
//         toạ độ khớp lõi; IFC: STEP hợp lệ, #id tồn tại, GlobalId 22 ký tự tất định, đủ thực thể/Pset, đơn vị mét.
// Phần 2: sandbox app (loadAppSandbox) — _generateTwin theo bộ lọc modal CAD, gốc VN-2000 ↔ lat/lon.
// Run: node tests/twin3d.test.mjs      TWIN_OUT=<thư mục> → ghi sample.glb + sample.ifc để soát bằng công cụ ngoài.
import appSrc from '../tools/app-source.cjs';
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';
import path from 'path';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (!c && extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); };
const near = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol;
const done = () => { console.log('\n=== Result:', pass, 'pass /', fail, 'fail ==='); process.exit(fail ? 1 : 0); };

const src = appSrc.appSource();
const mP = src.match(/\/\/ @@POLE3D_START([\s\S]*?)\/\/ @@POLE3D_END/);
const mT = src.match(/\/\/ @@TWIN3D_START([\s\S]*?)\/\/ @@TWIN3D_END/);
ok('có khối @@TWIN3D_START/END (nạp qua <script src>)', !!mT);
if (!mP || !mT) done();
const T = new Function(mP[1] + '\n' + mT[1] + `
return { p3dBuildScene, p3dLocalProjector, twinGuid, twinOrigin, twinProps, twinStateClass, twinGlb, twinIfc, twinGlbParse };`)();

// ── Dữ liệu giả lập: 1 tủ nổi + 1 tủ ngầm + 6 trụ (1 TTLT, 1 có 2 bóng, 2 cáp ngầm), 1 dòng thiếu toạ độ ──
const row = (o) => { const r = new Array(31).fill(''); for (const k in o) r[k] = String(o[k]); return r; };
const LAT0 = 10.7700, LON0 = 106.7000;
const rows = [
    row({ 0: 'TU', 1: 'TỦ-ĐỨC-BÀ', 2: '10,7700', 3: '106,7000', 6: 5, 7: 'TỦ-ĐỨC-BÀ', 29: 'giu', 30: '12' }),
    row({ 0: 'TN', 1: 'TU-NGAM', 2: '10.7695', 3: '106.7000', 6: 6, 7: 'TỦ-ĐỨC-BÀ' })
];
const STATES = ['moi_led', 'thu', 'thu_can', 'moi_led_thay', 'thao_lap', ''];
for (let i = 1; i <= 6; i++) {
    rows.push(row({ 0: 'P' + i, 1: 'DB-' + i, 2: (LAT0 + i * 0.0003).toFixed(6), 3: LON0, 4: i === 1 ? 'ghi chú "đặc biệt" \\ it\'s' : '',
        5: 'lamvt', 6: i === 6 ? 4 : 1, 7: 'TỦ-ĐỨC-BÀ', 8: 'BTLT', 9: 'L=1,5m', 10: 'LED', 11: '100W', 12: 'https://lh3.googleusercontent.com/d/abc' + i,
        13: '2026-12-01 08:00', 14: i === 1 ? 'TỦ-ĐỨC-BÀ' : 'DB-' + (i - 1), 15: '33', 16: 'PE' + i, 17: 'Đồng Khởi', 18: 'Sài Gòn',
        21: i === 3 ? 2 : 1, 22: i <= 2 ? 'ngam' : 'noi', 23: '0,018', 24: 'rtk', 26: 'ABC'[i % 3], 27: i === 4 ? '10' : '',
        28: 'CXV/DSTA 4X25MM²-0,6/1kV', 29: STATES[i - 1] }));
}
rows.push(row({ 0: 'PX', 1: 'NO-GPS', 6: 1, 7: 'TỦ-ĐỨC-BÀ', 14: 'DB-6' }));

// Phép chiếu kiểu VN-2000 (toạ độ lớn ~600 000 / 1 190 000) để kiểm trừ gốc
const loc = T.p3dLocalProjector(LAT0, LON0);
const project = (la, lo) => { const p = loc(la, lo); return { x: 603981.9 + p.x, y: 1192036.5 + p.y }; };
const scene = T.p3dBuildScene(rows, { project });
ok('cảnh lõi: 8 đối tượng (6 trụ + 2 tủ), 6 cáp', scene.objects.length === 8 && scene.cables.length === 6, scene.stats);

const org = T.twinOrigin(scene);
ok('twinOrigin: gốc là số mét nguyên gần tâm cảnh', Number.isInteger(org.x) && Number.isInteger(org.y) && Math.abs(org.x - 603981.9) < 200 && Math.abs(org.y - 1192036.5) < 300, org);
const META = { origin: { x: org.x, y: org.y, lat: LAT0, lon: LON0 }, crs: { cm: 105.75, k0: 0.9999, dE: 0, dN: 0 },
               projectName: 'Chiếu sáng Quận 1', timestamp: '2026-12-12T08:00:00', fileName: 'sample.ifc' };

// ── GUID ──
const IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
const g1 = T.twinGuid('obj:P1/pole');
ok('twinGuid: 22 ký tự, bảng chữ IFC, ký tự đầu 0..3', g1.length === 22 && [...g1].every(c => IFC64.includes(c)) && '0123'.includes(g1[0]), g1);
ok('twinGuid tất định (cùng khoá → cùng GUID)', T.twinGuid('obj:P1/pole') === g1);
ok('twinGuid khác khoá → khác GUID', T.twinGuid('obj:P2/pole') !== g1);

// ── Thuộc tính ──
const FIELDS = ['idTru', 'tenTru', 'loai', 'loaiTen', 'tuDieuKhien', 'loaiTru', 'loaiCan', 'loaiDen', 'congSuat', 'soLuongDen', 'soBong',
    'maPE', 'duong', 'phuongXa', 'soNha', 'phase', 'chieuCao', 'heightSource', 'loaiCap', 'cableSpec', 'trangThai', 'trangThaiTen',
    'markerGoc', 'khoangCach', 'lat', 'lon', 'vn2000X', 'vn2000Y', 'accuracy', 'gpsMode', 'capNhat', 'hinhAnh', 'ghiChu', 'nguoiKS',
    'huong', 'huongNguon'];
const pole1 = scene.objects.find(o => o.name === 'DB-1');
const props = T.twinProps(pole1);
ok('twinProps: đủ ' + FIELDS.length + ' trường', FIELDS.every(k => props.some(p => p.key === k)), FIELDS.filter(k => !props.some(p => p.key === k)));
const pv = k => (props.find(p => p.key === k) || {}).value;
ok('twinProps: chiều cao 8, nguồn default, VN-2000 = base, ảnh = row[12]',
    pv('chieuCao') === 8 && pv('heightSource') === 'default' && near(pv('vn2000X'), pole1.base.x) && near(pv('vn2000Y'), pole1.base.y) && pv('hinhAnh') === 'https://lh3.googleusercontent.com/d/abc1');
ok('twinProps: accuracy "0,018" → 0.018 (số)', pv('accuracy') === 0.018);
ok('twinStateClass: thu → thu hồi, moi_led_thay → thay đèn, moi_led → lắp mới, "" → hiện hữu',
    T.twinStateClass('thu').key === 'thu_hoi' && T.twinStateClass('moi_led_thay').key === 'thay_den' &&
    T.twinStateClass('moi_led').key === 'lap_moi' && T.twinStateClass('').key === 'hien_huu');

// ══════════════════════ GLB ══════════════════════
const glb = T.twinGlb(scene, META);
ok('twinGlb trả Uint8Array', glb instanceof Uint8Array);
const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
ok('GLB magic "glTF", version 2', dv.getUint32(0, true) === 0x46546C67 && dv.getUint32(4, true) === 2);
ok('GLB header length = số byte file, chia hết 4', dv.getUint32(8, true) === glb.byteLength && glb.byteLength % 4 === 0, [dv.getUint32(8, true), glb.byteLength]);
const jLen = dv.getUint32(12, true);
ok('chunk 0 = JSON, độ dài chia hết 4', dv.getUint32(16, true) === 0x4E4F534A && jLen % 4 === 0);
const bOff = 20 + jLen, bLen = dv.getUint32(bOff, true);
ok('chunk 1 = BIN, độ dài chia hết 4, vừa khít file', dv.getUint32(bOff + 4, true) === 0x004E4942 && bLen % 4 === 0 && bOff + 8 + bLen === glb.byteLength);
let gl = null;
try { gl = JSON.parse(Buffer.from(glb.subarray(20, 20 + jLen)).toString('utf8')); } catch (e) { }
ok('JSON chunk hợp lệ (UTF-8)', !!gl);
if (!gl) done();
ok('asset.version 2.0', gl.asset && gl.asset.version === '2.0');
ok('buffers[0].byteLength ≤ chunk BIN (đệm ≤ 3 byte)', gl.buffers[0].byteLength <= bLen && bLen - gl.buffers[0].byteLength < 4);
const ax = gl.asset.extras || {};
ok('asset.extras ghi gốc VN-2000 + lat/lon + hệ trục', ax.origin && ax.origin.vn2000X === org.x && ax.origin.vn2000Y === org.y && near(ax.origin.lat, LAT0) && ax.crs && ax.crs.cm === 105.75 && /Y/.test(ax.axes || ''), ax);
const objNodes = gl.nodes.filter(n => n.extras && (n.extras.doiTuong === 'tru' || n.extras.doiTuong === 'tu'));
ok('số node trụ/tủ = số đối tượng (8)', objNodes.length === scene.objects.length, objNodes.length);
ok('node.name = tên trụ', scene.objects.every(o => objNodes.some(n => n.name === o.name)));
ok('mỗi node trụ/tủ có extras đủ trường', objNodes.every(n => FIELDS.every(k => k in n.extras)), FIELDS.filter(k => !(k in objNodes[0].extras)));
const cabNodes = gl.nodes.filter(n => n.extras && n.extras.doiTuong === 'cap');
ok('6 node cáp (extras.tu/den/loaiCap)', cabNodes.length === 6 && cabNodes.every(n => n.extras.tu && n.extras.den && n.extras.loaiCap));
// Toạ độ: translation = (x−ox, 0, −(y−oy))
const n1 = objNodes.find(n => n.name === 'DB-1');
ok('node DB-1: translation = (x−ox, 0, −(y−oy)) khớp lõi', n1 && near(n1.translation[0], pole1.base.x - org.x) && n1.translation[1] === 0 && near(n1.translation[2], -(pole1.base.y - org.y)), n1 && n1.translation);
// Accessor & buffer view hợp lệ
const bin = glb.subarray(bOff + 8, bOff + 8 + bLen);
const CS = { 5126: 4, 5125: 4, 5123: 2 }, NC = { SCALAR: 1, VEC3: 3 };
const accOk = gl.accessors.every(a => {
    const v = gl.bufferViews[a.bufferView];
    const stride = v.byteStride || CS[a.componentType] * NC[a.type];
    const end = (v.byteOffset || 0) + (a.byteOffset || 0) + stride * (a.count - 1) + CS[a.componentType] * NC[a.type];
    return a.count > 0 && end <= (v.byteOffset || 0) + v.byteLength && ((v.byteOffset || 0) + (a.byteOffset || 0)) % CS[a.componentType] === 0;
});
ok('mọi accessor nằm trong bufferView, căn theo kích thước thành phần', accOk);
ok('bufferView nằm trong buffer, offset chia hết 4', gl.bufferViews.every(v => (v.byteOffset || 0) % 4 === 0 && (v.byteOffset || 0) + v.byteLength <= gl.buffers[0].byteLength));
const readVec3 = (ai) => {
    const a = gl.accessors[ai], v = gl.bufferViews[a.bufferView];
    const f = new Float32Array(bin.buffer.slice(bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0), bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0) + a.count * 12));
    return f;
};
const posAcc = gl.accessors.filter((a, i) => gl.meshes.some(m => m.primitives.some(p => p.attributes.POSITION === i)));
ok('POSITION có min/max', posAcc.every(a => Array.isArray(a.min) && Array.isArray(a.max) && a.min.length === 3));
// min/max đúng với dữ liệu
const pi0 = gl.meshes[n1.mesh].primitives[0].attributes.POSITION;
const f0 = readVec3(pi0);
let mx = [-Infinity, -Infinity, -Infinity], mn = [Infinity, Infinity, Infinity];
for (let i = 0; i < f0.length; i += 3) for (let k = 0; k < 3; k++) { mx[k] = Math.max(mx[k], f0[i + k]); mn[k] = Math.min(mn[k], f0[i + k]); }
ok('min/max khớp dữ liệu đỉnh', [0, 1, 2].every(k => near(mx[k], gl.accessors[pi0].max[k], 1e-5) && near(mn[k], gl.accessors[pi0].min[k], 1e-5)));
ok('thân trụ DB-1: đáy y=0, đỉnh ≥ 8 m (Y lên)', near(mn[1], 0, 1e-5) && mx[1] >= 8 - 1e-5, [mn[1], mx[1]]);
// Đầu đèn ở đúng vị trí lõi
const lampPrim = gl.meshes[n1.mesh].primitives.find(p => gl.materials[p.material].name === 'Bộ đèn');
ok('DB-1 có primitive "Bộ đèn"', !!lampPrim);
if (lampPrim) {
    const f = readVec3(lampPrim.attributes.POSITION);
    let top = -Infinity, cx = 0, cz = 0;
    for (let i = 0; i < f.length; i += 3) { top = Math.max(top, f[i + 1]); cx += f[i]; cz += f[i + 2]; }
    cx /= f.length / 3; cz /= f.length / 3;
    const h = pole1.arms[0].head;
    ok('đầu đèn: nóc = head.z, tâm = head (đổi trục glTF)', near(top, h.z, 1e-4) && near(cx, h.x - pole1.base.x, 1e-3) && near(cz, -(h.y - pole1.base.y), 1e-3), { top, cx, cz, h });
}
// Pháp tuyến đơn vị, chỉ số trong phạm vi
const normOk = gl.meshes.every(m => m.primitives.every(p => { const f = readVec3(p.attributes.NORMAL); for (let i = 0; i < f.length; i += 3) if (!near(Math.hypot(f[i], f[i + 1], f[i + 2]), 1, 1e-4)) return false; return true; }));
ok('NORMAL đơn vị', normOk);
const idxOk = gl.meshes.every(m => m.primitives.every(p => {
    const a = gl.accessors[p.indices], v = gl.bufferViews[a.bufferView];
    const u = new Uint32Array(bin.buffer.slice(bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0), bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0) + a.count * 4));
    const nv = gl.accessors[p.attributes.POSITION].count;
    return a.count % 3 === 0 && u.every(i => i < nv);
}));
ok('indices: bội 3, < số đỉnh', idxOk);
// Vật liệu theo trạng thái
const matNames = gl.materials.map(m => m.name);
ok('vật liệu theo trạng thái: Lắp mới / Thu hồi / Thay đèn / Tháo lắp / Hiện hữu', ['Lắp mới', 'Thu hồi', 'Thay đèn', 'Tháo lắp', 'Hiện hữu'].every(s => matNames.some(n => n.indexOf(s) >= 0)), matNames);
const nThu = objNodes.find(n => n.name === 'DB-2');
ok('DB-2 (thu) dùng vật liệu Thu hồi', nThu && /Thu hồi/.test(gl.materials[gl.meshes[nThu.mesh].primitives[0].material].name));
ok('twinGlbParse đọc lại được', (() => { try { return T.twinGlbParse(glb).json.nodes.length === gl.nodes.length; } catch (e) { return false; } })());

// ══════════════════════ IFC ══════════════════════
const ifc = T.twinIfc(scene, META);
ok('IFC: chuỗi STEP bắt đầu ISO-10303-21; kết thúc END-ISO-10303-21;', /^ISO-10303-21;\r?\n/.test(ifc) && /END-ISO-10303-21;\s*$/.test(ifc));
ok("FILE_SCHEMA(('IFC4'))", /FILE_SCHEMA\(\('IFC4'\)\);/.test(ifc));
ok('chỉ ký tự ASCII (Unicode mã hoá \\X2\\…\\X0\\)', /^[\x0a\x0d\x20-\x7e]*$/.test(ifc) && /\\X2\\/.test(ifc));
const data = ifc.slice(ifc.indexOf('DATA;') + 5, ifc.lastIndexOf('ENDSEC;'));
const E = new Map();
const lineRe = /#(\d+)=([A-Z0-9]+)\(([\s\S]*?)\);\r?\n/g;
let mm; while ((mm = lineRe.exec(data))) E.set(+mm[1], { t: mm[2], a: mm[3] });
ok('đọc được thực thể', E.size > 50, E.size);
const stripStr = s => s.replace(/'(?:[^']|'')*'/g, "''");
const refs = [...data.matchAll(/'(?:[^']|'')*'|#(\d+)/g)].filter(x => x[1]).map(x => +x[1]);
ok('mọi tham chiếu #id đều tồn tại', refs.every(r => E.has(r)), refs.filter(r => !E.has(r)).slice(0, 5));
const ofType = t => [...E.values()].filter(e => e.t === t);
const guids = [...E.values()].filter(e => /^IFC(PROJECT|SITE|MEMBER|LIGHTFIXTURE|ELECTRICDISTRIBUTIONBOARD|CABLESEGMENT|PROPERTYSET|REL[A-Z]+|DISTRIBUTIONCIRCUIT)$/.test(e.t)).map(e => e.a.match(/^'([^']*)'/)[1]);
ok('GlobalId: 22 ký tự IFC hợp lệ, ký tự đầu 0..3', guids.length > 20 && guids.every(g => g.length === 22 && [...g].every(c => IFC64.includes(c)) && '0123'.includes(g[0])), guids.find(g => g.length !== 22));
ok('GlobalId không trùng', new Set(guids).size === guids.length, guids.length - new Set(guids).size);
// Tất định: xuất lại (khác timestamp, đảo thứ tự dòng) → cùng GlobalId cho trụ P1
const scene2 = T.p3dBuildScene(rows.slice().reverse(), { project });
const ifc2 = T.twinIfc(scene2, Object.assign({}, META, { timestamp: '2027-01-01T00:00:00' }));
const guidOf = (txt, name) => { const m = txt.match(new RegExp("IFCMEMBER\\('([^']{22})',\\$,'" + name + "'")); return m && m[1]; };
ok('GlobalId trụ ổn định theo ID khi xuất lại / đổi thứ tự', guidOf(ifc, 'DB-1') && guidOf(ifc, 'DB-1') === guidOf(ifc2, 'DB-1'), [guidOf(ifc, 'DB-1'), guidOf(ifc2, 'DB-1')]);
ok('GlobalId trụ = twinGuid(obj:<ID>/pole)', guidOf(ifc, 'DB-1') === T.twinGuid('obj:P1/pole'));
// Cấu trúc
ok('1 IfcProject, 1 IfcSite (RefLatitude/RefLongitude/RefElevation)', ofType('IFCPROJECT').length === 1 && ofType('IFCSITE').length === 1 && /\(10,46,12,0\),\(106,42,0,0\),0\./.test(ofType('IFCSITE')[0].a), ofType('IFCSITE')[0] && ofType('IFCSITE')[0].a);
ok('đơn vị chiều dài: mét (IFCSIUNIT .LENGTHUNIT. .METRE.)', ofType('IFCSIUNIT').some(e => /\.LENGTHUNIT\.,\$,\.METRE\./.test(e.a)));
ok('IfcMapConversion: Eastings/Northings = gốc', ofType('IFCMAPCONVERSION').length === 1 && new RegExp(`,${org.x}\\.,${org.y}\\.,0\\.,`).test(ofType('IFCMAPCONVERSION')[0].a), ofType('IFCMAPCONVERSION')[0]);
ok('IfcProjectedCRS ghi VN-2000 + kinh tuyến trục', ofType('IFCPROJECTEDCRS').length === 1 && /VN-2000/.test(ofType('IFCPROJECTEDCRS')[0].a) && /105/.test(ofType('IFCPROJECTEDCRS')[0].a));
const poles = ofType('IFCMEMBER').filter(e => /\.POST\.$/.test(e.a));
ok('trụ = IfcMember .POST. (6)', poles.length === 6, poles.length);
ok('cần đèn = IfcMember .USERDEFINED. (7)', ofType('IFCMEMBER').filter(e => /\.USERDEFINED\.$/.test(e.a)).length === 7);
ok('đèn = IfcLightFixture (7 = tổng số bóng)', ofType('IFCLIGHTFIXTURE').length === 7);
ok('tủ = IfcElectricDistributionBoard (2)', ofType('IFCELECTRICDISTRIBUTIONBOARD').length === 2);
ok('cáp = IfcCableSegment (6)', ofType('IFCCABLESEGMENT').length === 6);
ok('hình học: IfcExtrudedAreaSolid + IfcSweptDiskSolid/IfcPolyline cho cáp', ofType('IFCEXTRUDEDAREASOLID').length >= 6 + 7 + 7 + 2 && ofType('IFCSWEPTDISKSOLID').length === 6 && ofType('IFCPOLYLINE').length >= 6);
const psets = ofType('IFCPROPERTYSET').filter(e => /'LS_LightingSurvey'/.test(e.a));
ok('Pset LS_LightingSurvey cho mọi trụ/tủ + cáp (8 + 6)', psets.length === 14, psets.length);
const pName = e => { const m = e.a.match(/^'((?:[^']|'')*)'/); return m && m[1]; };
const poleIdx = [...E.entries()].find(([, e]) => e.t === 'IFCMEMBER' && /'DB-1'/.test(e.a))[0];
const rdp = ofType('IFCRELDEFINESBYPROPERTIES').find(e => new RegExp(`\\(#${poleIdx}\\)`).test(e.a));
const psetRef = rdp && +rdp.a.match(/#(\d+)$/)[1];
const psProps = psetRef ? E.get(psetRef).a.match(/\(([#\d,]+)\)$/)[1].split(',').map(s => E.get(+s.slice(1))) : [];
ok('Pset của DB-1 đủ trường', FIELDS.every(k => psProps.some(p => pName(p) === k)), FIELDS.filter(k => !psProps.some(p => pName(p) === k)));
ok("Pset DB-1: chieuCao = IFCLENGTHMEASURE(8.)", psProps.some(p => pName(p) === 'chieuCao' && /IFCLENGTHMEASURE\(8\.\)/.test(p.a)));
ok('chuỗi có nháy/gạch chéo được thoát đúng', /ghi ch\\X2\\00FA\\X0\\ \\X2\\201C\\X0\\|ghi ch\\X2\\00FA\\X0\\ "/.test(ifc) && /\\\\ it''s/.test(ifc));
ok('quan hệ tủ → trụ: IfcDistributionCircuit theo tủ + IfcRelAssignsToGroup', ofType('IFCDISTRIBUTIONCIRCUIT').length === 1 && ofType('IFCRELASSIGNSTOGROUP').length === 1 &&
    ofType('IFCRELASSIGNSTOGROUP')[0].a.match(/\(([#\d,]+)\)/)[1].split(',').length === 8 + 6);
ok('Site chứa trụ/tủ/cáp (IfcRelContainedInSpatialStructure)', ofType('IFCRELCONTAINEDINSPATIALSTRUCTURE').length === 1);
ok('trụ gom cần + đèn (IfcRelAggregates)', ofType('IFCRELAGGREGATES').length === 1 + 6);
ok('không còn chuỗi "undefined"/"NaN"', !/undefined|NaN|Infinity/.test(ifc));
const nums = [...stripStr(data).matchAll(/[(,](-?\d+(?:\.\d*)?(?:E[-+]?\d+)?)(?=[,)])/g)].map(x => x[1]);
ok('số thực STEP hợp lệ (có dấu chấm hoặc là số nguyên)', nums.every(s => /^-?\d+(\.\d*)?(E[-+]?\d+)?$/.test(s)));

// ══════════════════════ Sandbox app ══════════════════════
const sb = loadAppSandbox();
ok('sandbox nạp app không lỗi', sb.errors.length === 0, sb.errors.slice(0, 3));
ok('_generateTwin + _cgExportTwin là hàm toàn cục', typeof sb.ctx._generateTwin === 'function' && typeof sb.ctx._cgExportTwin === 'function');
if (typeof sb.ctx._generateTwin === 'function') {
    sb.ctx.__rows = [new Array(31).fill('h')].concat(rows);
    sb.run('loadedData = __rows;');
    const optsBase = { filters: { tus: [], basenames: [], nguoiKS: [], phuongXa: [] }, outputOffset: { dE: 0, dN: 0 }, cm: 105.75,
                       scale: 1000, osmOptions: null, orientByRoad: false, _osmPrefetch: null };
    const rg = await sb.ctx._generateTwin('glb', optsBase);
    ok('_generateTwin(glb) → {data Uint8Array, filename .glb}', rg && rg.data && rg.data.length > 1000 && /\.glb$/.test(rg.filename), rg && rg.filename);
    const pj = T.twinGlbParse(rg.data).json;
    const o = pj.asset.extras.origin;
    const vn = sb.ctx.convertLatLonToVn2000(o.lat, o.lon, 105.75, 0.9999);
    ok('gốc lat/lon ↔ VN-2000 khớp (< 1 cm)', Math.abs(vn.x - o.vn2000X) < 0.01 && Math.abs(vn.y - o.vn2000Y) < 0.01, { vn, o });
    const d1 = pj.nodes.find(n => n.name === 'DB-1');
    const v1 = sb.ctx.convertLatLonToVn2000(LAT0 + 0.0003, LON0, 105.75, 0.9999);
    ok('node DB-1 = VN-2000 thật − gốc (< 1 mm)', d1 && near(d1.translation[0], v1.x - o.vn2000X, 1e-3) && near(d1.translation[2], -(v1.y - o.vn2000Y), 1e-3));
    ok('bỏ dòng thiếu toạ độ (8 node trụ/tủ)', pj.nodes.filter(n => n.extras && /^(tru|tu)$/.test(n.extras.doiTuong)).length === 8);
    const ri = await sb.ctx._generateTwin('ifc', Object.assign({}, optsBase, { filters: { tus: [], basenames: [], nguoiKS: [], phuongXa: [] } }));
    ok('_generateTwin(ifc) → STEP IFC4 .ifc', ri && /FILE_SCHEMA\(\('IFC4'\)\)/.test(ri.data) && /\.ifc$/.test(ri.filename));
    const rOff = await sb.ctx._generateTwin('ifc', Object.assign({}, optsBase, { outputOffset: { dE: -391.75, dN: 223.86 } }));
    ok('offset đầu ra: IfcProjectedCRS ghi lưới cục bộ (dE/dN)', /-391\.75/.test(rOff.data) && /223\.86/.test(rOff.data));
    let threw = false;
    try { await sb.ctx._generateTwin('glb', Object.assign({}, optsBase, { filters: { tus: ['KHONG-CO'], basenames: [], nguoiKS: [], phuongXa: [] } })); } catch (e) { threw = true; }
    ok('bộ lọc rỗng → báo lỗi', threw);
    if (process.env.TWIN_OUT) {
        fs.mkdirSync(process.env.TWIN_OUT, { recursive: true });
        fs.writeFileSync(path.join(process.env.TWIN_OUT, 'sample.glb'), Buffer.from(rg.data));
        fs.writeFileSync(path.join(process.env.TWIN_OUT, 'sample.ifc'), ri.data);
        console.log('  → đã ghi', process.env.TWIN_OUT);
    }
}
// UI: nút trong modal Xuất CAD
const html = fs.readFileSync(path.join(appSrc.REPO, 'index.html'), 'utf8');
ok('modal Xuất CAD có nút Bản sao số GLB + IFC', /_cgExportTwin\('glb'\)/.test(html) && /_cgExportTwin\('ifc'\)/.test(html));
done();
