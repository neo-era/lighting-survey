// Lighting Survey — Mức 3 số hóa 3D: "bản sao số" (digital twin) glTF nhị phân (.glb) + IFC4 (.ifc). Thiết kế: docs/design-3d.md
// Hình học lấy từ lõi src/core/pole3d.js (p3dBuildScene) qua _d3PrepareScene (src/features/dxf3d.js) — cùng bộ lọc/
// kinh tuyến/offset/OSM của modal Xuất CAD. Khối @@TWIN3D là HÀM THUẦN (không DOM, không thư viện) để test Node.
// Globals: twinGuid, twinOrigin, twinProps, twinStateClass, twinGlb, twinGlbParse, twinIfc,
//          _generateTwin, _cgTwinOpts, _cgExportTwin
// Test: tests/twin3d.test.mjs

// @@TWIN3D_START
// ── Nhãn + màu ──
const TWIN_TYPE_LABEL = { 1: 'Trụ STK', 2: 'Trụ trang trí', 3: 'Trụ HTLT', 4: 'Trụ TTLT', 5: 'Tủ chiếu sáng nổi', 6: 'Tủ chiếu sáng ngầm' };
const TWIN_STATE_LABEL = {
    '': 'Chưa chọn', giu: 'Giữ nguyên', thu: 'Thu hồi', thu_can: 'Thu hồi + cần đèn', thu_udc: 'Thu hồi + UDC',
    thu_can_udc: 'Thu hồi + cần đèn + UDC', moi_led: 'Lắp mới LED', moi_led_thay: 'LED thay HPS', thao_lap: 'Tháo gỡ, lắp đặt lại',
    moi_stk_170w: 'Trụ STK 12m + LED 170W', moi_stk_tuong: 'Trụ STK 12m + LED 170W (tường chắn)', moi_dacau: 'Đèn pha LED 40W dạ cầu',
    moi_6m_2x60w: 'Trụ 6m + 2 đèn pha LED 60W', moi_plc50a: 'Tủ điều khiển PLC-50A', moi_tiepdia: 'Cọc tiếp địa'
};
// Nhóm trạng thái → vật liệu (màu khớp layer CS_* của bản vẽ 2D)
const TWIN_STATE_CLASSES = {
    hien_huu:   { key: 'hien_huu',   label: 'Hiện hữu',              color: [0.55, 0.58, 0.62] },
    thu_hoi:    { key: 'thu_hoi',    label: 'Thu hồi',               color: [0.86, 0.15, 0.15] },
    thu_can_udc:{ key: 'thu_can_udc',label: 'Thu hồi cần/UDC',       color: [0.20, 0.35, 0.85] },
    lap_moi:    { key: 'lap_moi',    label: 'Lắp mới',               color: [0.09, 0.64, 0.29] },
    thay_den:   { key: 'thay_den',   label: 'Thay đèn',              color: [0.05, 0.55, 0.90] },
    thao_lap:   { key: 'thao_lap',   label: 'Tháo lắp lại',          color: [0.96, 0.55, 0.10] }
};
function twinStateClass(state) {
    const s = String(state || '').trim();
    if (s === 'thu') return TWIN_STATE_CLASSES.thu_hoi;
    if (/^thu_/.test(s)) return TWIN_STATE_CLASSES.thu_can_udc;
    if (s === 'moi_led_thay') return TWIN_STATE_CLASSES.thay_den;
    if (s === 'thao_lap') return TWIN_STATE_CLASSES.thao_lap;
    if (/^moi_/.test(s)) return TWIN_STATE_CLASSES.lap_moi;
    return TWIN_STATE_CLASSES.hien_huu;
}

// ── GlobalId IFC tất định: băm 128 bit (cyrb128) của khoá → mã nén 22 ký tự (bảng chữ IFC) ──
const TWIN_IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function _twinHash128(str) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0, k; i < str.length; i++) {
        k = str.charCodeAt(i);
        h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
        h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
    const b = [];
    [h1, h2, h3, h4].forEach(h => { h >>>= 0; b.push(h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255); });
    b[6] = (b[6] & 0x0f) | 0x80;   // "phiên bản 8" (UUID tự định nghĩa) — giữ dạng UUID hợp lệ
    b[8] = (b[8] & 0x3f) | 0x80;   // variant RFC 4122
    return b;
}
// Cùng thuật toán nén với ifcopenshell.guid.compress: byte 0 → 2 ký tự, 5 nhóm 3 byte → 4 ký tự
function twinGuid(key) {
    const b = _twinHash128(String(key));
    const enc = (n, len) => { let s = ''; for (let i = 0; i < len; i++) { s = TWIN_IFC64[n % 64] + s; n = Math.floor(n / 64); } return s; };
    let out = enc(b[0], 2);
    for (let i = 1; i < 16; i += 3) out += enc((b[i] << 16) + (b[i + 1] << 8) + b[i + 2], 4);
    return out;
}

// Gốc cục bộ = tâm khung bao chân trụ/tủ, làm tròn mét (float32 trong glTF giữ được mm quanh gốc)
function twinOrigin(scene) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    (scene.objects || []).forEach(o => { a = Math.min(a, o.base.x); c = Math.max(c, o.base.x); b = Math.min(b, o.base.y); d = Math.max(d, o.base.y); });
    if (!isFinite(a)) return { x: 0, y: 0 };
    return { x: Math.round((a + c) / 2), y: Math.round((b + d) / 2) };
}

// ── Thuộc tính 1 trụ/tủ (dùng chung glTF extras + IFC property set). kind: label | text | real | int | length ──
function _twinS(v) { return v == null ? '' : String(v).trim(); }
function _twinN(v) { const n = p3dNum(v); return isFinite(n) ? n : null; }
function twinProps(o) {
    const r = o.row || [];
    const P = [];
    const add = (key, label, value, kind) => P.push({ key, label, value, kind });
    add('idTru', 'ID', _twinS(r[0]), 'label');   // không đặt 'id': ifcopenshell get_psets chèn khoá 'id' riêng
    add('tenTru', 'Tên trụ', _twinS(r[1]), 'label');
    add('loai', 'Loại', o.type, 'int');
    add('loaiTen', 'Tên loại', TWIN_TYPE_LABEL[o.type] || '', 'label');
    add('tuDieuKhien', 'Tủ điều khiển', _twinS(r[7]), 'label');
    add('loaiTru', 'Loại trụ', _twinS(r[8]), 'label');
    add('loaiCan', 'Loại cần', _twinS(r[9]), 'label');
    add('loaiDen', 'Loại đèn', _twinS(r[10]), 'label');
    add('congSuat', 'Công suất', _twinS(r[11]), 'label');
    add('soLuongDen', 'Số lượng đèn (dữ liệu)', _twinS(r[21]), 'label');
    add('soBong', 'Số bóng (mô hình)', o.lampCount || 0, 'int');
    add('maPE', 'Mã PE', _twinS(r[16]), 'label');
    add('duong', 'Đường', _twinS(r[17]), 'label');
    add('phuongXa', 'Phường/Xã', _twinS(r[18]), 'label');
    add('soNha', 'Số nhà', _twinS(r[30]), 'label');
    add('phase', 'Pha', _twinS(r[26]), 'label');
    add('chieuCao', 'Chiều cao (m)', Math.round(o.height * 1000) / 1000, 'length');
    add('heightSource', 'Nguồn chiều cao', o.heightSource || '', 'label');
    add('loaiCap', 'Loại cáp', o.cableType || 'noi', 'label');
    add('cableSpec', 'Quy cách cáp', _twinS(r[28]), 'label');
    add('trangThai', 'Trạng thái cải tạo', _twinS(r[29]), 'label');
    add('trangThaiTen', 'Tên trạng thái', TWIN_STATE_LABEL[_twinS(r[29])] || _twinS(r[29]), 'label');
    add('markerGoc', 'Marker gốc', _twinS(r[14]), 'label');
    add('khoangCach', 'Khoảng cách (m)', _twinN(r[15]), 'length');
    add('lat', 'Vĩ độ (WGS-84)', o.lat, 'real');
    add('lon', 'Kinh độ (WGS-84)', o.lon, 'real');
    add('vn2000X', 'VN-2000 X (Đông, m)', o.base.x, 'real');
    add('vn2000Y', 'VN-2000 Y (Bắc, m)', o.base.y, 'real');
    add('accuracy', 'Độ chính xác GPS (m)', _twinN(r[23]), 'length');
    add('gpsMode', 'Chế độ GPS', _twinS(r[24]), 'label');
    add('capNhat', 'Thời gian cập nhật', _twinS(r[13]), 'label');
    add('hinhAnh', 'Ảnh', _twinS(r[12]), 'text');
    add('ghiChu', 'Ghi chú', _twinS(r[4]), 'text');
    add('nguoiKS', 'Người khảo sát', _twinS(r[5]), 'label');
    add('huong', 'Hướng cần (độ, 0 = Bắc)', Math.round(o.heading * 100) / 100, 'real');
    add('huongNguon', 'Nguồn hướng', o.headingSource || '', 'label');
    return P;
}
function _twinCableProps(c) {
    return [
        { key: 'tu', label: 'Từ (trụ con)', value: c.from, kind: 'label' },
        { key: 'den', label: 'Đến (trụ cha)', value: c.to, kind: 'label' },
        { key: 'loaiCap', label: 'Loại cáp', value: c.type, kind: 'label' },
        { key: 'cableSpec', label: 'Quy cách cáp', value: _twinS(c.child && c.child.row && c.child.row[28]), kind: 'label' },
        { key: 'chieuDaiNgang', label: 'Chiều dài ngang (m)', value: Math.round(c.length * 1000) / 1000, kind: 'length' },
        { key: 'khoangCach', label: 'Khoảng cách khảo sát (m)', value: _twinN(c.child && c.child.row && c.child.row[15]), kind: 'length' },
        { key: 'tuDieuKhien', label: 'Tủ điều khiển', value: _twinS(c.child && c.child.cabinetName), kind: 'label' }
    ];
}
const _twinPropsObj = P => { const o = {}; P.forEach(p => { o[p.key] = p.value; }); return o; };

// ── Hình học tam giác (hệ lõi x Đông / y Bắc / z lên; tâm = chân đối tượng) ──
const TWIN_LAMP = { len: 0.6, wid: 0.3, hgt: 0.12 };   // khớp DXF 3D
const TWIN_ARM_W = 0.06, TWIN_CABLE_R = 0.02, TWIN_CYL_SEG = 12;
const _v = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    len: a => Math.hypot(a[0], a[1], a[2]),
    norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
};
function _twinMesh() { return { pos: [], nrm: [], idx: [] }; }
// Mặt phẳng lồi (≥3 đỉnh, thứ tự vòng). center = điểm bên trong khối → quay pháp tuyến ra ngoài.
function _twinFace(m, pts, center) {
    let n = _v.norm(_v.cross(_v.sub(pts[1], pts[0]), _v.sub(pts[2], pts[0])));
    const fc = _v.mul(pts.reduce((s, p) => _v.add(s, p), [0, 0, 0]), 1 / pts.length);
    if (_v.dot(n, _v.sub(fc, center)) < 0) { pts = pts.slice().reverse(); n = _v.mul(n, -1); }
    const base = m.pos.length / 3;
    pts.forEach(p => { m.pos.push(p[0], p[2], -p[1]); m.nrm.push(n[0], n[2], -n[1]); });   // lõi → glTF (Y lên)
    for (let i = 1; i + 1 < pts.length; i++) m.idx.push(base, base + i, base + i + 1);
}
// Hộp 8 đỉnh (0..3 đáy, 4..7 nóc, cùng thứ tự vòng)
function _twinBox(m, c) {
    const ctr = _v.mul(c.reduce((s, p) => _v.add(s, p), [0, 0, 0]), 1 / 8);
    [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach(ix => _twinFace(m, ix.map(i => c[i]), ctr));
}
// Hộp quanh đoạn a→b, tiết diện vuông cạnh w
function _twinBeam(m, a, b, w) {
    const d = _v.norm(_v.sub(b, a));
    const ref = Math.abs(d[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1];
    const p = _v.mul(_v.norm(_v.cross(d, ref)), w / 2), q = _v.mul(_v.norm(_v.cross(d, _v.cross(d, ref))), w / 2);
    const ring = s => [_v.add(_v.add(s, p), q), _v.add(_v.sub(s, p), q), _v.sub(_v.sub(s, p), q), _v.sub(_v.add(s, p), q)];
    _twinBox(m, ring(a).concat(ring(b)));
}
// Hộp theo tâm (cx,cy), trục dài theo azimuth az, z0 → z1
function _twinOrientedBox(cx, cy, az, len, wid, z0, z1) {
    const r = az * Math.PI / 180, ux = Math.sin(r), uy = Math.cos(r), vx = uy, vy = -ux;
    const ft = [[-len / 2, -wid / 2], [len / 2, -wid / 2], [len / 2, wid / 2], [-len / 2, wid / 2]]
        .map(([a, b]) => [cx + a * ux + b * vx, cy + a * uy + b * vy]);
    return ft.map(([x, y]) => [x, y, z0]).concat(ft.map(([x, y]) => [x, y, z1]));
}
function _twinCylinder(m, r, h) {
    const ring = z => Array.from({ length: TWIN_CYL_SEG }, (_, i) => { const t = 2 * Math.PI * i / TWIN_CYL_SEG; return [r * Math.cos(t), r * Math.sin(t), z]; });
    const lo = ring(0), hi = ring(h), ctr = [0, 0, h / 2];
    for (let i = 0; i < TWIN_CYL_SEG; i++) {
        const j = (i + 1) % TWIN_CYL_SEG;
        // Pháp tuyến cạnh bên: phẳng theo từng mặt (đủ cho trụ 12 cạnh)
        _twinFace(m, [lo[i], lo[j], hi[j], hi[i]], ctr);
    }
    _twinFace(m, lo, ctr); _twinFace(m, hi, ctr);
}
// Đổi điểm tuyệt đối của mô hình lõi → toạ độ tương đối chân đối tượng
const _twinRel = (o, p) => [p.x - o.base.x, p.y - o.base.y, p.z];

// Lưới tam giác cho 1 đối tượng: { body, lamps } (cả 2 có thể rỗng)
function _twinObjectMeshes(o) {
    const body = _twinMesh(), lamps = _twinMesh();
    if (o.kind === 'cabinet') {
        _twinBox(body, o.box.corners.map(c => [c[0] - o.base.x, c[1] - o.base.y, c[2]]));
        return { body, lamps };
    }
    _twinCylinder(body, o.shaftWidth / 2, o.height);
    for (const a of o.arms) {
        _twinBeam(body, _twinRel(o, a.start), _twinRel(o, a.head), TWIN_ARM_W);
        const hx = a.head.x - o.base.x, hy = a.head.y - o.base.y;
        _twinBox(lamps, _twinOrientedBox(hx, hy, a.azimuth, TWIN_LAMP.len, TWIN_LAMP.wid, a.head.z - TWIN_LAMP.hgt, a.head.z));
    }
    return { body, lamps };
}
// Điểm cáp đã lọc trùng liên tiếp (tuyệt đối)
function _twinCablePts(c) {
    const out = [];
    c.points.forEach(p => { const l = out[out.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) > 1e-6) out.push(p); });
    return out;
}

// ── UTF-8 (không dựa vào TextEncoder để chạy được mọi môi trường) ──
function _twinUtf8(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
        let c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
}
function _twinUtf8Decode(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length;) {
        const b = bytes[i++];
        let c;
        if (b < 0x80) c = b;
        else if (b < 0xe0) c = ((b & 31) << 6) | (bytes[i++] & 63);
        else if (b < 0xf0) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        else c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        s += String.fromCodePoint(c);
    }
    return s;
}

// ══════════════ glTF 2.0 nhị phân (.glb) ══════════════
// meta: { origin: {x, y, lat, lon}, crs: {cm, k0, dE, dN}, projectName, timestamp }
// Hệ trục glTF: X = Đông, Y = lên, Z = −Bắc (Nam); đơn vị mét; gốc = meta.origin (VN-2000 + offset).
function twinGlb(scene, meta) {
    meta = meta || {};
    const org = meta.origin || Object.assign({ lat: null, lon: null }, twinOrigin(scene));
    const crs = meta.crs || {};
    const materials = [], matIdx = {};
    const mat = (key, name, color, emissive) => {
        if (matIdx[key] !== undefined) return matIdx[key];
        const m = { name, pbrMetallicRoughness: { baseColorFactor: color.concat([1]), metallicFactor: 0.2, roughnessFactor: 0.7 } };
        if (emissive) m.emissiveFactor = emissive;
        matIdx[key] = materials.length; materials.push(m);
        return matIdx[key];
    };
    const posF = [], nrmF = [], idxU = [];
    const accessors = [], meshes = [], nodes = [];
    const prim = (m, material) => {
        if (!m.idx.length) return null;
        const v0 = posF.length / 3, i0 = idxU.length;
        const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < m.pos.length; i += 3) for (let k = 0; k < 3; k++) {
            const f = Math.fround(m.pos[i + k]);
            if (f < mn[k]) mn[k] = f; if (f > mx[k]) mx[k] = f;
        }
        posF.push(...m.pos); nrmF.push(...m.nrm); idxU.push(...m.idx);
        const nv = m.pos.length / 3;
        const aPos = accessors.push({ bufferView: 0, byteOffset: v0 * 12, componentType: 5126, count: nv, type: 'VEC3', min: mn, max: mx }) - 1;
        const aNrm = accessors.push({ bufferView: 1, byteOffset: v0 * 12, componentType: 5126, count: nv, type: 'VEC3' }) - 1;
        const aIdx = accessors.push({ bufferView: 2, byteOffset: i0 * 4, componentType: 5125, count: m.idx.length, type: 'SCALAR' }) - 1;
        return { attributes: { POSITION: aPos, NORMAL: aNrm }, indices: aIdx, material, mode: 4 };
    };
    const lampMat = () => mat('lamp', 'Bộ đèn', [1.0, 0.86, 0.35], [1.0, 0.8, 0.3]);
    const objChildren = [], cabChildren = [];
    for (const o of scene.objects || []) {
        const sc = twinStateClass(o.state);
        const { body, lamps } = _twinObjectMeshes(o);
        const prims = [prim(body, mat('st_' + sc.key, sc.label, sc.color)), prim(lamps, lamps.idx.length ? lampMat() : 0)].filter(Boolean);
        const extras = Object.assign({ doiTuong: o.kind === 'cabinet' ? 'tu' : 'tru' }, _twinPropsObj(twinProps(o)));
        const node = { name: o.name || o.id || '(không tên)', translation: [o.base.x - org.x, 0, -(o.base.y - org.y)], extras };
        if (prims.length) { node.mesh = meshes.length; meshes.push({ name: node.name, primitives: prims }); }
        objChildren.push(nodes.push(node) - 1);
    }
    for (const c of scene.cables || []) {
        const pts = _twinCablePts(c);
        if (pts.length < 2) continue;
        const b = c.child.base, m = _twinMesh();
        for (let i = 1; i < pts.length; i++) {
            const a = [pts[i - 1][0] - b.x, pts[i - 1][1] - b.y, pts[i - 1][2]], e = [pts[i][0] - b.x, pts[i][1] - b.y, pts[i][2]];
            _twinBeam(m, a, e, TWIN_CABLE_R * 2);
        }
        const p = prim(m, c.type === 'ngam' ? mat('cap_ngam', 'Cáp ngầm', [0.55, 0.25, 0.1]) : mat('cap_noi', 'Cáp nổi', [0.75, 0.1, 0.75]));
        const node = { name: 'Cáp ' + c.from + ' → ' + c.to, translation: [b.x - org.x, 0, -(b.y - org.y)],
                       extras: Object.assign({ doiTuong: 'cap' }, _twinPropsObj(_twinCableProps(c))) };
        if (p) { node.mesh = meshes.length; meshes.push({ name: node.name, primitives: [p] }); }
        cabChildren.push(nodes.push(node) - 1);
    }
    const gTru = nodes.push({ name: 'Trụ và tủ', children: objChildren }) - 1;
    const gCap = nodes.push({ name: 'Cáp', children: cabChildren }) - 1;
    const roots = [gTru, gCap].filter(i => nodes[i].children.length);
    [gTru, gCap].forEach(i => { if (!nodes[i].children.length) delete nodes[i].children; });

    // BIN: positions | normals | indices (mỗi khúc căn 4 byte)
    const posB = posF.length * 4, nrmB = nrmF.length * 4, idxB = idxU.length * 4;
    const binLen = posB + nrmB + idxB;
    const bin = new ArrayBuffer(Math.max(4, Math.ceil(binLen / 4) * 4));
    new Float32Array(bin, 0, posF.length).set(posF);
    new Float32Array(bin, posB, nrmF.length).set(nrmF);
    new Uint32Array(bin, posB + nrmB, idxU.length).set(idxU);
    const bufferViews = [
        { buffer: 0, byteOffset: 0, byteLength: Math.max(posB, 12), byteStride: 12, target: 34962 },
        { buffer: 0, byteOffset: posB, byteLength: Math.max(nrmB, 12), byteStride: 12, target: 34962 },
        { buffer: 0, byteOffset: posB + nrmB, byteLength: Math.max(idxB, 4), target: 34963 }
    ];
    const json = {
        asset: {
            version: '2.0', generator: 'Lighting Survey — bản sao số (twin3d)',
            copyright: '',
            extras: {
                title: meta.projectName || 'Hệ thống chiếu sáng',
                createdAt: meta.timestamp || '',
                units: 'm',
                axes: 'glTF: X = Đông, Y = lên, Z = −Bắc (Nam). Toạ độ VN-2000 = (X + gốc.X, −Z + gốc.Y), cao độ = Y',
                origin: { vn2000X: org.x, vn2000Y: org.y, lat: org.lat, lon: org.lon, elevation: 0 },
                crs: { name: 'VN-2000', projection: 'Transverse Mercator', cm: crs.cm, k0: crs.k0, dE: crs.dE || 0, dN: crs.dN || 0,
                       note: (crs.dE || crs.dN) ? 'Toạ độ = VN-2000 chuẩn + (dE, dN) — lưới cục bộ' : 'VN-2000 chuẩn quốc gia' },
                counts: { objects: (scene.objects || []).length, cables: cabChildren.length }
            }
        },
        scene: 0,
        scenes: [{ name: meta.projectName || 'Hệ thống chiếu sáng', nodes: roots.length ? roots : [gTru] }],
        nodes, materials, meshes, accessors, bufferViews,
        buffers: [{ byteLength: bin.byteLength }]
    };
    if (!json.asset.copyright) delete json.asset.copyright;
    if (!meshes.length) { delete json.meshes; delete json.accessors; delete json.bufferViews; delete json.buffers; delete json.materials; }
    const jb = _twinUtf8(JSON.stringify(json));
    while (jb.length % 4) jb.push(0x20);
    const hasBin = !!json.buffers;
    const total = 12 + 8 + jb.length + (hasBin ? 8 + bin.byteLength : 0);
    const out = new Uint8Array(total), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, jb.length, true); dv.setUint32(16, 0x4E4F534A, true);
    out.set(jb, 20);
    if (hasBin) {
        const o2 = 20 + jb.length;
        dv.setUint32(o2, bin.byteLength, true); dv.setUint32(o2 + 4, 0x004E4942, true);
        out.set(new Uint8Array(bin), o2 + 8);
    }
    return out;
}
// Đọc lại GLB (kiểm tra / test): { json, bin }
function twinGlbParse(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('Không phải GLB');
    const jl = dv.getUint32(12, true);
    const json = JSON.parse(_twinUtf8Decode(u8.subarray(20, 20 + jl)).replace(/[\s\u0000]+$/, ''));
    const bin = 20 + jl < u8.length ? u8.subarray(28 + jl, 28 + jl + dv.getUint32(20 + jl, true)) : null;
    return { json, bin };
}

// ══════════════ IFC4 (ADD2 TC1) — STEP ISO 10303-21 ══════════════
// Chuỗi STEP: ' → '', \ → \\, ngoài ASCII → \X2\hhhh\X0\ (UTF-16, cặp thay thế giữ nguyên)
function _twinStr(s) {
    s = String(s == null ? '' : s);
    let out = '', run = '';
    const flush = () => { if (run) { out += '\\X2\\' + run + '\\X0\\'; run = ''; } };
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c >= 32 && c < 127) { flush(); out += s[i] === "'" ? "''" : s[i] === '\\' ? '\\\\' : s[i]; }
        else if (c < 32) { flush(); out += ' '; }
        else run += c.toString(16).toUpperCase().padStart(4, '0');
    }
    flush();
    return "'" + out + "'";
}
function _twinReal(v) {
    v = Number(v);
    if (!isFinite(v) || Math.abs(v) < 1e-12) return '0.';
    let s = String(Math.round(v * 1e6) / 1e6);
    if (/e/i.test(s)) { const [m, e] = s.split(/e/i); return (m.indexOf('.') < 0 ? m + '.' : m) + 'E' + e; }
    return s.indexOf('.') < 0 ? s + '.' : s;
}
// Góc độ thập phân → IfcCompoundPlaneAngleMeasure (độ, phút, giây, phần triệu giây — cùng dấu)
function _twinDms(deg) {
    const sg = deg < 0 ? -1 : 1;
    let us = Math.round(Math.abs(deg) * 3600e6);
    const d = Math.floor(us / 3600e6); us -= d * 3600e6;
    const m = Math.floor(us / 60e6); us -= m * 60e6;
    const s = Math.floor(us / 1e6); us -= s * 1e6;
    return '(' + [d, m, s, us].map(x => sg * x === 0 ? 0 : sg * x).join(',') + ')';
}
function _twinIfcValue(p) {
    const v = p.value;
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v))) return '$';
    if (p.kind === 'int') return 'IFCINTEGER(' + Math.round(v) + ')';
    if (p.kind === 'real') return 'IFCREAL(' + _twinReal(v) + ')';
    if (p.kind === 'length') return 'IFCLENGTHMEASURE(' + _twinReal(v) + ')';
    if (p.kind === 'text') return 'IFCTEXT(' + _twinStr(v) + ')';
    return 'IFCLABEL(' + _twinStr(String(v).slice(0, 255)) + ')';
}
const TWIN_PSET = 'LS_LightingSurvey';   // tiền tố Pset_ dành riêng cho buildingSMART → dùng tiền tố riêng

// meta như twinGlb + fileName, projectKey (khoá GlobalId của dự án/site — mặc định 'lighting-survey')
function twinIfc(scene, meta) {
    meta = meta || {};
    const org = meta.origin || Object.assign({ lat: 0, lon: 0 }, twinOrigin(scene));
    const crs = meta.crs || {};
    const pk = meta.projectKey || 'lighting-survey';
    const L = [];
    let n = 0;
    const add = s => { L.push('#' + (++n) + '=' + s + ';'); return '#' + n; };
    const pt3 = (x, y, z) => add('IFCCARTESIANPOINT((' + _twinReal(x) + ',' + _twinReal(y) + ',' + _twinReal(z) + '))');
    const pt2 = (x, y) => add('IFCCARTESIANPOINT((' + _twinReal(x) + ',' + _twinReal(y) + '))');
    const dir3 = (x, y, z) => add('IFCDIRECTION((' + _twinReal(x) + ',' + _twinReal(y) + ',' + _twinReal(z) + '))');
    const G = k => _twinStr(twinGuid(k));

    // Hình học dùng chung
    const O = pt3(0, 0, 0), DZ = dir3(0, 0, 1), DX = dir3(1, 0, 0);
    const AX0 = add(`IFCAXIS2PLACEMENT3D(${O},${DZ},${DX})`);
    const AX2 = add(`IFCAXIS2PLACEMENT2D(${pt2(0, 0)},$)`);
    const north = add('IFCDIRECTION((0.,1.))');
    const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${AX0},${north})`);
    const ctxBody = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
    const ctxAxis = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Axis','Model',*,*,*,*,${ctx},$,.GRAPH_VIEW.,$)`);
    // Đơn vị SI: mét, m², m³, radian
    const uLen = add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)');
    const uArea = add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)');
    const uVol = add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)');
    const uAng = add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)');
    const units = add(`IFCUNITASSIGNMENT((${uLen},${uArea},${uVol},${uAng}))`);
    // Định vị: IfcProjectedCRS (VN-2000, TM, kinh tuyến trục) + IfcMapConversion (gốc cục bộ → E/N)
    const cmTxt = isFinite(crs.cm) ? (() => { const d = Math.floor(crs.cm), m = Math.round((crs.cm - d) * 60); return d + '°' + String(m).padStart(2, '0') + "'"; })() : '';
    const local = !!(crs.dE || crs.dN);
    const crsName = 'VN-2000 / TM KTT ' + cmTxt + (local ? ' (lưới cục bộ)' : '');
    const crsDesc = 'VN-2000 (QĐ 83/2000/QĐ-TTg), Transverse Mercator, kinh tuyến trục ' + (crs.cm != null ? crs.cm : '?') + '°, k0 = ' + (crs.k0 != null ? crs.k0 : '?') +
        ', E0 = 500000 m' + (local ? '; toạ độ = VN-2000 chuẩn + (dE = ' + crs.dE + ' m, dN = ' + crs.dN + ' m)' : '');
    const pcrs = add(`IFCPROJECTEDCRS(${_twinStr(crsName)},${_twinStr(crsDesc)},'VN-2000',$,'Transverse Mercator',${_twinStr('KTT ' + cmTxt + ' k0=' + crs.k0)},${uLen})`);
    add(`IFCMAPCONVERSION(${ctx},${pcrs},${_twinReal(org.x)},${_twinReal(org.y)},0.,1.,0.,$)`);

    const projName = meta.projectName || 'Hệ thống chiếu sáng';
    const project = add(`IFCPROJECT(${G('project:' + pk)},$,${_twinStr(projName)},${_twinStr('Bản sao số xuất từ Lighting Survey')},$,$,$,(${ctx}),${units})`);
    const sitePl = add(`IFCLOCALPLACEMENT($,${AX0})`);
    const site = add(`IFCSITE(${G('site:' + pk)},$,${_twinStr('Khu vực khảo sát')},$,$,${sitePl},$,$,.ELEMENT.,` +
        `${org.lat != null ? _twinDms(org.lat) : '$'},${org.lon != null ? _twinDms(org.lon) : '$'},0.,$,$)`);
    add(`IFCRELAGGREGATES(${G('rel:proj-site:' + pk)},$,$,$,${project},(${site}))`);

    // Khoá tất định cho từng đối tượng: ID (trùng → #2, #3…); thiếu ID → tên@toạ độ
    const seen = new Map();
    const objKey = o => {
        let k = 'obj:' + (o.id ? o.id : (o.name + '@' + Number(o.lat).toFixed(7) + ',' + Number(o.lon).toFixed(7)));
        const c = (seen.get(k) || 0) + 1; seen.set(k, c);
        return c > 1 ? k + '#' + c : k;
    };
    const shape = (items, ctxR, ident, type) => add(`IFCSHAPEREPRESENTATION(${ctxR},'${ident}','${type}',(${items.join(',')}))`);
    const prodShape = reps => add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${reps.join(',')}))`);
    const placement = (rel, x, y, z, axis, ref) => {
        const a = add(`IFCAXIS2PLACEMENT3D(${pt3(x, y, z)},${axis || DZ},${ref || DX})`);
        return add(`IFCLOCALPLACEMENT(${rel},${a})`);
    };
    const extrudeRect = (xd, yd, depth, z0) => {
        const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${AX2},${_twinReal(xd)},${_twinReal(yd)})`);
        const pos = z0 ? add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z0)},$,$)`) : AX0;
        return add(`IFCEXTRUDEDAREASOLID(${prof},${pos},${DZ},${_twinReal(depth)})`);
    };
    const pset = (key, props, target) => {
        const ps = props.map(p => add(`IFCPROPERTYSINGLEVALUE(${_twinStr(p.key)},${_twinStr(p.label)},${_twinIfcValue(p)},$)`));
        const s = add(`IFCPROPERTYSET(${G(key + '/pset')},$,'${TWIN_PSET}',${_twinStr('Dữ liệu khảo sát chiếu sáng')},(${ps.join(',')}))`);
        add(`IFCRELDEFINESBYPROPERTIES(${G(key + '/pset-rel')},$,$,$,(${target}),${s})`);
    };

    const contained = [], byCabinet = new Map(), keyOf = new Map();
    const circuitOf = name => { const k = String(name || '').trim() || '(không tủ)'; if (!byCabinet.has(k)) byCabinet.set(k, []); return byCabinet.get(k); };
    for (const o of scene.objects || []) {
        const key = objKey(o); keyOf.set(o, key);
        const lx = o.base.x - org.x, ly = o.base.y - org.y;
        const nm = _twinStr(o.name || o.id || '');
        const tag = o.id ? _twinStr(o.id) : '$';
        let el;
        if (o.kind === 'cabinet') {
            // Hộp tủ: chiều rộng theo vector phải v (của pole3d), chiều sâu theo hướng trước u
            const r = o.heading * Math.PI / 180, ux = Math.sin(r), uy = Math.cos(r);
            const pl = placement(sitePl, lx, ly, 0, DZ, dir3(uy, -ux, 0));
            const body = shape([extrudeRect(o.box.width, o.box.depth, o.box.zMax - o.box.zMin, o.box.zMin)], ctxBody, 'Body', 'SweptSolid');
            el = add(`IFCELECTRICDISTRIBUTIONBOARD(${G(key + '/cabinet')},$,${nm},${_twinStr(TWIN_TYPE_LABEL[o.type] || 'Tủ')},$,${pl},${prodShape([body])},${tag},.DISTRIBUTIONBOARD.)`);
            circuitOf(o.cabinetName || o.name).push(el);   // tủ thuộc tủ tổng ([7]) nếu có, không thì mạch của chính nó
        } else {
            const pl = placement(sitePl, lx, ly, 0);
            const prof = add(`IFCCIRCLEPROFILEDEF(.AREA.,$,${AX2},${_twinReal(o.shaftWidth / 2)})`);
            const solid = add(`IFCEXTRUDEDAREASOLID(${prof},${AX0},${DZ},${_twinReal(o.height)})`);
            const body = shape([solid], ctxBody, 'Body', 'SweptSolid');
            el = add(`IFCMEMBER(${G(key + '/pole')},$,${nm},${_twinStr(TWIN_TYPE_LABEL[o.type] || 'Trụ')},$,${pl},${prodShape([body])},${tag},.POST.)`);
            const parts = [];
            o.arms.forEach((a, i) => {
                // Cần: khối vuông 0,06 m đùn dọc trục cần (Axis = hướng cần, RefDirection = ngang vuông góc)
                const d = [a.head.x - a.start.x, a.head.y - a.start.y, a.head.z - a.start.z];
                const len = _v.len(d), u = _v.norm(d);
                const ar = a.azimuth * Math.PI / 180;
                const apl = placement(pl, a.start.x - o.base.x, a.start.y - o.base.y, a.start.z, dir3(u[0], u[1], u[2]), dir3(Math.cos(ar), -Math.sin(ar), 0));
                const abody = shape([extrudeRect(TWIN_ARM_W, TWIN_ARM_W, len, 0)], ctxBody, 'Body', 'SweptSolid');
                parts.push(add(`IFCMEMBER(${G(key + '/arm/' + i)},$,${_twinStr((o.name || '') + ' — cần ' + (i + 1))},$,'CAN_DEN',${apl},${prodShape([abody])},$,.USERDEFINED.)`));
                // Bộ đèn: hộp 0,6 × 0,3 × 0,12, nóc tại đầu cần, trục dài theo hướng cần
                const lpl = placement(pl, a.head.x - o.base.x, a.head.y - o.base.y, a.head.z, DZ, dir3(Math.sin(ar), Math.cos(ar), 0));
                const lbody = shape([extrudeRect(TWIN_LAMP.len, TWIN_LAMP.wid, TWIN_LAMP.hgt, -TWIN_LAMP.hgt)], ctxBody, 'Body', 'SweptSolid');
                parts.push(add(`IFCLIGHTFIXTURE(${G(key + '/lamp/' + i)},$,${_twinStr((o.name || '') + ' — đèn ' + (i + 1))},${_twinStr([o.lampType, o.power].filter(Boolean).join(' '))},$,${lpl},${prodShape([lbody])},$,.DIRECTIONSOURCE.)`));
            });
            if (parts.length) add(`IFCRELAGGREGATES(${G(key + '/agg')},$,$,$,${el},(${parts.join(',')}))`);
            circuitOf(o.cabinetName).push(el);
        }
        contained.push(el);
        pset(key, twinProps(o), el);
    }
    for (const c of scene.cables || []) {
        const pts = _twinCablePts(c);
        if (pts.length < 2) continue;
        const key = 'cable:' + keyOf.get(c.child) + '>' + keyOf.get(c.parent);
        const poly = add(`IFCPOLYLINE((${pts.map(p => pt3(p[0] - org.x, p[1] - org.y, p[2])).join(',')}))`);
        const axis = shape([poly], ctxAxis, 'Axis', 'Curve3D');
        const body = shape([add(`IFCSWEPTDISKSOLID(${poly},${_twinReal(TWIN_CABLE_R)},$,$,$)`)], ctxBody, 'Body', 'AdvancedSweptSolid');
        const el = add(`IFCCABLESEGMENT(${G(key)},$,${_twinStr('Cáp ' + c.from + ' → ' + c.to)},${_twinStr(c.type === 'ngam' ? 'Cáp ngầm' : 'Cáp nổi')},$,${placement(sitePl, 0, 0, 0)},${prodShape([axis, body])},$,.CABLESEGMENT.)`);
        contained.push(el);
        circuitOf(c.child.cabinetName).push(el);
        pset(key, _twinCableProps(c), el);
    }
    if (contained.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${G('rel:site-contains:' + pk)},$,$,$,(${contained.join(',')}),${site})`);
    // Tủ → trụ: mỗi tủ điều khiển = 1 IfcDistributionCircuit (chiếu sáng), gom tủ + trụ + cáp của tủ
    for (const [name, members] of [...byCabinet.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) {
        const ck = 'circuit:' + pk + ':' + name;
        const circ = add(`IFCDISTRIBUTIONCIRCUIT(${G(ck)},$,${_twinStr(name)},${_twinStr('Mạch chiếu sáng của tủ ' + name)},$,$,.LIGHTING.)`);
        add(`IFCRELASSIGNSTOGROUP(${G(ck + '/assign')},$,$,$,(${members.join(',')}),$,${circ})`);
        add(`IFCRELSERVICESBUILDINGS(${G(ck + '/serves')},$,$,$,${circ},(${site}))`);
    }

    const H = [
        'ISO-10303-21;', 'HEADER;',
        "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1');",
        `FILE_NAME(${_twinStr(meta.fileName || 'lighting-survey.ifc')},${_twinStr(meta.timestamp || '')},(''),(''),'Lighting Survey twin3d','Lighting Survey','');`,
        "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;'
    ];
    return H.concat(L, ['ENDSEC;', 'END-ISO-10303-21;', '']).join('\r\n');
}
// @@TWIN3D_END

// ── Nối vào modal Xuất CAD (nhóm "🧊 Bản sao số") ──
// format 'glb' | 'ifc'; opts giống _generate3dDxf (filters, outputOffset, cm, osmOptions, orientByRoad, _osmPrefetch, signal)
async function _generateTwin(format, opts) {
    opts = opts || {};
    const { scene, cm, k0, dE, dN } = await _d3PrepareScene(opts);
    const org = twinOrigin(scene);
    // Gốc → lat/lon: bỏ offset trước khi đổi ngược (toạ độ lưu = VN-2000 chuẩn + offset)
    const ll = (typeof convertVn2000ToLatLon === 'function') ? convertVn2000ToLatLon(org.x - dE, org.y - dN, cm, k0) : { lat: null, lon: null };
    const sheet = (typeof currentSheet !== 'undefined' && currentSheet) ? currentSheet : 'DanhSachTru';
    const stamp = (typeof _dateStamp === 'function') ? _dateStamp() : String(Date.now());
    const base = 'ban-sao-so-' + sheet + '-' + stamp;
    const meta = {
        origin: { x: org.x, y: org.y, lat: ll.lat, lon: ll.lon }, crs: { cm, k0, dE, dN },
        projectName: 'Hệ thống chiếu sáng — ' + sheet, projectKey: 'lighting-survey:' + sheet,
        timestamp: new Date().toISOString().replace(/\.\d+Z$/, ''), fileName: base + '.' + format
    };
    if (format === 'ifc') return { data: twinIfc(scene, meta), filename: base + '.ifc', mime: 'application/x-step', stats: scene.stats };
    return { data: twinGlb(scene, meta), filename: base + '.glb', mime: 'model/gltf-binary', stats: scene.stats };
}

// Tuỳ chọn lấy từ modal Xuất CAD (bộ lọc, kinh tuyến, offset, OSM để định hướng cần)
function _cgTwinOpts() {
    const val = id => (document.getElementById(id) || {}).value;
    return {
        filters: (typeof _cgCurrentFilters !== 'undefined') ? _cgCurrentFilters : { tus: [], basenames: [], nguoiKS: [], phuongXa: [] },
        outputOffset: { dE: parseFloat(val('cgOffsetE')) || 0, dN: parseFloat(val('cgOffsetN')) || 0 },
        cm: parseFloat(val('cgMeridian')) || 105.75,
        scale: parseInt(val('cgScale')) || 1000,
        osmOptions: (typeof _cgCollectOsmOpts === 'function') ? _cgCollectOsmOpts() : null,
        orientByRoad: !!(document.getElementById('cgOrientByRoad') || {}).checked
    };
}

let _twinBusy = false;
async function _cgExportTwin(format) {
    if (_twinBusy) return;
    format = format === 'ifc' ? 'ifc' : 'glb';
    const opts = _cgTwinOpts();
    if (typeof _authExportGate === 'function' && !_authExportGate('twin_' + format, _filterRowsForCadExport(opts.filters).length)) return;
    _twinBusy = true;
    const btn = document.getElementById(format === 'ifc' ? 'cgTwinIfcBtn' : 'cgTwinGlbBtn');
    const orig = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '⏳ Đang tạo…'; }
    try {
        if (typeof displayInfo === 'function') displayInfo('🧊 Đang tạo bản sao số ' + format.toUpperCase() + '...');
        // Hướng cần theo đường cần OSM: tải 1 lần (có cache) — lỗi thì xuất không có đường
        opts._osmPrefetch = (typeof _cgPrefetchOsm === 'function') ? await _cgPrefetchOsm(opts) : null;
        const r = await _generateTwin(format, opts);
        _saveBlob(new Blob([r.data], { type: r.mime }), r.filename);
        const s = r.stats || {};
        if (typeof displayInfo === 'function') displayInfo(`✅ Đã xuất ${r.filename}: ${s.poles || 0} trụ, ${s.cabinets || 0} tủ, ${s.cables || 0} cáp` +
            (typeof _cgNoGpsNote === 'function' ? _cgNoGpsNote(opts.filters) : ''));
    } catch (err) {
        console.error('[Twin3D] Export error:', err);
        if (typeof displayError === 'function') displayError('Lỗi xuất bản sao số: ' + err.message);
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = orig; }
        _twinBusy = false;
    }
}
