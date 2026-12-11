// Lighting Survey — lõi số hóa 3D trụ/tủ/cáp chiếu sáng (v222). Thiết kế: docs/design-3d.md
// Classic script, HÀM THUẦN: không DOM, không Leaflet, không biến toàn cục của app (chỉ hằng số trong file).
// Dùng chung cho: mức 1 (xuất DXF 3D — src/features/dxf3d.js), mức 2 (xem 3D trong app), mức 3 (glTF/IFC).
//
// Hệ trục: mét cục bộ — x = Đông, y = Bắc, z = lên (mặt đất z = 0). Phép chiếu do người gọi truyền vào
// (opts.project(lat, lon) → {x, y}): DXF dùng VN-2000 + offset; 3D trong app có thể dùng p3dLocalProjector.
// Hướng (azimuth): độ, 0 = Bắc, 90 = Đông, tăng THEO CHIỀU KIM ĐỒNG HỒ nhìn từ trên xuống. Vector = (sin az, cos az).
// Globals: P3D_DEFAULTS, p3dNum, p3dPoleHeight, p3dLocalProjector, p3dPoleModel, p3dArmAzimuths, p3dIsDrivable,
//          p3dRoadSegments, p3dBuildRoadIndex, p3dNearestRoad, p3dHeadingFromRoad, p3dCableModel, p3dBuildScene
// Test: tests/pole3d.test.mjs (trích khối @@POLE3D bằng tools/app-source.cjs)

// @@POLE3D_START
// ── Hằng số GIẢ ĐỊNH (chỉnh 1 chỗ). Chỉ dùng khi dữ liệu khảo sát không có giá trị tương ứng. ──
const P3D_DEFAULTS = {
    // Chiều cao trụ (m) theo loại marker [6] khi cột [27] trống — giả định phổ biến ở TP.HCM
    poleHeight: { 1: 8, 2: 4, 3: 8.5, 4: 12 },          // 1 STK · 2 trang trí · 3 HTLT · 4 TTLT
    poleHeightMin: 2, poleHeightMax: 40,                // cột [27] ngoài khoảng này → coi như trống
    // Cần đèn: độ vươn ngang (m) + góc ngẩng (độ, so với phương ngang)
    armReach: { 1: 1.5, 2: 0.5, 3: 1.2, 4: 2.0 },
    armTilt:  { 1: 15, 2: 0, 3: 15, 4: 15 },
    armReachMin: 0.2, armReachMax: 5,                   // độ vươn đọc từ "Loại cần" [9] (vd "L=1,5m")
    // Thân trụ (cạnh hộp vuông, m) — chỉ để hiển thị
    shaftWidth: { 1: 0.2, 2: 0.15, 3: 0.3, 4: 0.35 },
    // Tủ: rộng × sâu × cao (m). Tủ nổi đặt trên mặt đất (z 0 → cao); tủ ngầm chôn (z −cao → 0)
    cabinet: { 5: { width: 0.8, depth: 0.5, height: 1.4 }, 6: { width: 1.0, depth: 0.8, height: 1.0 } },
    // Cáp: nổi treo thấp hơn đỉnh trụ; ngầm chôn ở độ sâu cố định
    cableAerialDrop: 0.5,                               // m dưới đỉnh trụ
    cableUndergroundZ: -0.7,                            // m
    // Hướng cần
    roadMaxDist: 30,                                    // trụ cách đường > 30 m → không dùng đường
    roadOnAxis: 0.3,                                    // trụ cách tim < 0,3 m → cần vuông góc trục đường
    defaultHeading: 0                                   // không có đường / trụ cha → quay về Bắc
};

// Số từ ô sheet: chấp nhận "10,75" (dấu phẩy thập phân VN) và số. Rỗng / không đọc được → NaN
function p3dNum(v) {
    if (typeof v === 'number') return v;
    if (v == null) return NaN;
    let s = String(v).trim();
    if (!s) return NaN;
    if (s.indexOf(',') >= 0 && s.indexOf('.') < 0) s = s.replace(',', '.');
    return parseFloat(s);
}

function _p3dOpt(opts, key) {
    return (opts && opts[key] !== undefined) ? opts[key] : P3D_DEFAULTS[key];
}
function _p3dPick(table, defTable, type) {
    if (table && table[type] !== undefined) return table[type];
    return defTable[type] !== undefined ? defTable[type] : defTable[1];
}
function _p3dNormAz(a) { return ((a % 360) + 360) % 360; }
function _p3dAz(dx, dy) { return _p3dNormAz(Math.atan2(dx, dy) * 180 / Math.PI); }

// Chiều cao trụ: cột [27] nếu hợp lệ (nguồn 'data'), ngược lại mặc định theo loại (nguồn 'default').
// defaults: ghi đè một phần P3D_DEFAULTS (vd { poleHeight: { 1: 9 } }).
function p3dPoleHeight(row, defaults) {
    const type = parseInt(row && row[6]) || 1;
    const h = p3dNum(row && row[27]);
    const lo = _p3dOpt(defaults, 'poleHeightMin'), hi = _p3dOpt(defaults, 'poleHeightMax');
    if (isFinite(h) && h >= lo && h <= hi) return { height: h, heightSource: 'data' };
    return { height: _p3dPick(defaults && defaults.poleHeight, P3D_DEFAULTS.poleHeight, type), heightSource: 'default' };
}

// Phép chiếu phẳng cục bộ quanh (lat0, lon0) — đủ chính xác cho vài km (mức 2 dùng khi không cần VN-2000)
function p3dLocalProjector(lat0, lon0) {
    const R = 6371008.8, k = Math.PI / 180, c = Math.cos(lat0 * k);
    return (lat, lon) => ({ x: (lon - lon0) * k * R * c, y: (lat - lat0) * k * R });
}

// Hướng các cần theo số bóng, so với heading (giống icon app + block CAD _rlLampDirs):
// 1 → [h] · 2 → [h, h+180] · 3 → + h+90 · 4 → + h+270
function p3dArmAzimuths(n, heading) {
    const k = Math.min(4, Math.max(1, parseInt(n) || 1));
    const h = isFinite(heading) ? heading : 0;
    return [0, 180, 90, 270].slice(0, k).map(o => _p3dNormAz(h + o));
}

// Độ vươn đọc từ "Loại cần" [9]: "L=1,5m", "cần đơn 2m"… → số mét trong khoảng hợp lệ, ngược lại null
function _p3dReachFromText(s, defaults) {
    const m = String(s || '').match(/(\d+(?:[.,]\d+)?)\s*m(?![a-z])/i);
    if (!m) return null;
    const v = p3dNum(m[1]);
    return (v >= _p3dOpt(defaults, 'armReachMin') && v <= _p3dOpt(defaults, 'armReachMax')) ? v : null;
}

// Mô hình 1 trụ / tủ. opts:
//   project(lat, lon) → {x, y}  (bắt buộc — hệ mét x Đông / y Bắc)
//   heading (azimuth °), headingSource ('road' | 'parent' | 'data' | …) — thiếu → defaultHeading + 'default'
//   defaults: ghi đè một phần P3D_DEFAULTS
// Trả null nếu dòng thiếu toạ độ.
function p3dPoleModel(row, opts) {
    opts = opts || {};
    const D = opts.defaults || null;
    const lat = p3dNum(row && row[2]), lon = p3dNum(row && row[3]);
    if (!isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0) || typeof opts.project !== 'function') return null;
    const p = opts.project(lat, lon);
    const type = parseInt(row[6]) || 1;
    const hasHeading = typeof opts.heading === 'number' && isFinite(opts.heading);
    const heading = hasHeading ? _p3dNormAz(opts.heading) : _p3dOpt(D, 'defaultHeading');
    const common = {
        type, id: String(row[0] || ''), name: String(row[1] || ''), cabinetName: String(row[7] || ''),
        base: { x: p.x, y: p.y, z: 0 }, lat, lon,
        heading, headingSource: hasHeading ? (opts.headingSource || 'data') : 'default',
        lampType: String(row[10] || ''), power: String(row[11] || ''), armType: String(row[9] || ''),
        state: String(row[29] || ''), cableType: String(row[22] || '') === 'ngam' ? 'ngam' : 'noi',
        accuracy: p3dNum(row[23]), row
    };
    if (type === 5 || type === 6) {
        const cfg = (D && D.cabinet && D.cabinet[type]) || P3D_DEFAULTS.cabinet[type];
        const zMin = type === 5 ? 0 : -cfg.height, zMax = type === 5 ? cfg.height : 0;
        // Hộp xoay theo heading: mặt trước (chiều rộng) quay về hướng heading
        const ux = Math.sin(heading * Math.PI / 180), uy = Math.cos(heading * Math.PI / 180);   // trước
        const vx = uy, vy = -ux;                                                                   // phải
        const hw = cfg.width / 2, hd = cfg.depth / 2;
        const foot = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([a, b]) => [p.x + a * vx + b * ux, p.y + a * vy + b * uy]);
        const corners = foot.map(([x, y]) => [x, y, zMin]).concat(foot.map(([x, y]) => [x, y, zMax]));
        return Object.assign(common, {
            kind: 'cabinet', height: zMax - zMin, heightSource: 'default',
            top: { x: p.x, y: p.y, z: zMax },
            box: { cx: p.x, cy: p.y, width: cfg.width, depth: cfg.depth, zMin, zMax, azimuth: heading, corners },
            arms: [], lampCount: 0
        });
    }
    const { height, heightSource } = p3dPoleHeight(row, D);
    const textReach = _p3dReachFromText(row[9], D);
    const reach = textReach != null ? textReach : _p3dPick(D && D.armReach, P3D_DEFAULTS.armReach, type);
    const tilt = _p3dPick(D && D.armTilt, P3D_DEFAULTS.armTilt, type);
    const rise = reach * Math.tan(tilt * Math.PI / 180);
    const arms = p3dArmAzimuths(row[21], heading).map(az => {
        const r = az * Math.PI / 180;
        return {
            azimuth: az, reach, reachSource: textReach != null ? 'data' : 'default', tilt,
            start: { x: p.x, y: p.y, z: height },
            head: { x: p.x + reach * Math.sin(r), y: p.y + reach * Math.cos(r), z: height + rise }
        };
    });
    return Object.assign(common, {
        kind: 'pole', height, heightSource, top: { x: p.x, y: p.y, z: height },
        shaftWidth: _p3dPick(D && D.shaftWidth, P3D_DEFAULTS.shaftWidth, type),
        arms, lampCount: arms.length
    });
}

// ── Đường (OSM) → chỉ mục đoạn thẳng → hướng cần ──
// Cùng quy tắc với _rlIsDrivable (cad-export.js) nhưng độc lập để mức 2/3 dùng không cần cad-export
const P3D_NON_DRIVABLE = new Set(['footway', 'path', 'steps', 'pedestrian', 'cycleway',
    'track', 'bridleway', 'corridor', 'proposed', 'elevator', 'platform']);
function p3dIsDrivable(tags) {
    const h = tags && tags.highway;
    if (!h || P3D_NON_DRIVABLE.has(h)) return false;
    if (h === 'service' && ['parking_aisle', 'driveway', 'drive-through'].includes(tags.service)) return false;
    return true;
}
// roads: [{ tags, coords: [[lon, lat], …] }] (định dạng _fetchOsmBasemap) → đoạn {x1,y1,x2,y2} (đã chiếu)
function p3dRoadSegments(roads, project) {
    const segs = [];
    (roads || []).forEach(rd => {
        if (!rd || !p3dIsDrivable(rd.tags) || !rd.coords || rd.coords.length < 2) return;
        const pts = rd.coords.map(([lon, lat]) => project(lat, lon));
        for (let i = 1; i < pts.length; i++) segs.push({ x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y });
    });
    return segs;
}
// Lưới chỉ mục (ô cell mét) để tìm đoạn gần nhất nhanh với hàng nghìn trụ
function p3dBuildRoadIndex(segs, cell) {
    cell = cell || 50;
    const grid = new Map();
    (segs || []).forEach((s, i) => {
        const i0 = Math.floor(Math.min(s.x1, s.x2) / cell), i1 = Math.floor(Math.max(s.x1, s.x2) / cell);
        const j0 = Math.floor(Math.min(s.y1, s.y2) / cell), j1 = Math.floor(Math.max(s.y1, s.y2) / cell);
        for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
            const k = a + ',' + b;
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(i);
        }
    });
    return { segs: segs || [], grid, cell };
}
// Đoạn gần nhất trong maxDist → { dist, qx, qy (chân vuông góc), axisAz (azimuth trục đoạn, 0–180) } hoặc null
function p3dNearestRoad(px, py, index, maxDist) {
    if (!index || !index.segs || !index.segs.length) return null;
    const { segs, grid, cell } = index;
    const r = Math.ceil(maxDist / cell);
    const ci = Math.floor(px / cell), cj = Math.floor(py / cell);
    const seen = new Set();
    let best = null;
    for (let a = ci - r; a <= ci + r; a++) for (let b = cj - r; b <= cj + r; b++) {
        const list = grid.get(a + ',' + b);
        if (!list) continue;
        for (const i of list) {
            if (seen.has(i)) continue;
            seen.add(i);
            const s = segs[i];
            const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
            const len2 = dx * dx + dy * dy;
            if (len2 < 1e-9) continue;
            const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2));
            const qx = s.x1 + t * dx, qy = s.y1 + t * dy;
            const d = Math.hypot(px - qx, py - qy);
            if (d <= maxDist && (!best || d < best.dist)) best = { dist: d, qx, qy, axisAz: _p3dAz(dx, dy) % 180 };
        }
    }
    return best;
}
// Hướng cần (azimuth) cho trụ tại (x, y):
//   'road'   — quay về chân vuông góc trên đường gần nhất; trụ nằm trên tim (< roadOnAxis) → vuông góc trục đường
//   'parent' — không có đường: vuông góc tuyến cáp tới trụ cha (tuyến cáp ~ song song đường)
//   'default'— không có gì: defaultHeading (Bắc)
// opts: { maxDist, parent: {x, y}, defaults }
function p3dHeadingFromRoad(x, y, index, opts) {
    opts = opts || {};
    const D = opts.defaults || null;
    const maxDist = opts.maxDist || _p3dOpt(D, 'roadMaxDist');
    const near = index ? p3dNearestRoad(x, y, index, maxDist) : null;
    if (near) {
        const heading = near.dist >= _p3dOpt(D, 'roadOnAxis') ? _p3dAz(near.qx - x, near.qy - y) : _p3dNormAz(near.axisAz + 90);
        return { heading, source: 'road', dist: near.dist, roadAxis: near.axisAz };
    }
    const par = opts.parent;
    if (par && isFinite(par.x) && isFinite(par.y) && Math.hypot(par.x - x, par.y - y) > 1e-6) {
        return { heading: _p3dNormAz(_p3dAz(par.x - x, par.y - y) + 90), source: 'parent', dist: null, roadAxis: null };
    }
    return { heading: _p3dOpt(D, 'defaultHeading'), source: 'default', dist: null, roadAxis: null };
}

// Điểm treo/đấu cáp trên 1 đối tượng
function _p3dCableEnd(obj, type, D) {
    const b = obj.base;
    if (type === 'ngam') return [b.x, b.y, _p3dOpt(D, 'cableUndergroundZ')];
    if (obj.kind === 'cabinet') return [b.x, b.y, obj.box.zMax];          // tủ nổi: nóc tủ · tủ ngầm: mặt đất
    return [b.x, b.y, Math.max(0, obj.height - _p3dOpt(D, 'cableAerialDrop'))];
}
// Cáp từ trụ con → trụ cha (hướng như dữ liệu: [14] của con trỏ cha). type 'noi' (mặc định) | 'ngam'.
// Nổi: 2 điểm treo gần đỉnh. Ngầm: 4 điểm — ống lên tại chân con (z 0 → −0,7), đi ngầm, ống lên tại chân cha.
function p3dCableModel(child, parent, type, defaults) {
    if (!child || !parent) return null;
    const t = type === 'ngam' ? 'ngam' : 'noi';
    const a = _p3dCableEnd(child, t, defaults), b = _p3dCableEnd(parent, t, defaults);
    const points = t === 'ngam'
        ? [[child.base.x, child.base.y, 0], a, b, [parent.base.x, parent.base.y, 0]]
        : [a, b];
    return { type: t, from: child.name, to: parent.name, points,
             length: Math.hypot(child.base.x - parent.base.x, child.base.y - parent.base.y) };
}

// Dựng cả cảnh từ các dòng dữ liệu. opts:
//   project (bắt buộc), roadIndex (p3dBuildRoadIndex | null), defaults,
//   resolveParent(row) → dòng cha | null  (mặc định: tra [14] theo ID rồi theo tên trong chính rows)
// Trả { objects, cables, stats }. objects[i].row trỏ về dòng gốc.
function p3dBuildScene(rows, opts) {
    opts = opts || {};
    const D = opts.defaults || null;
    const list = (rows || []).filter(r => Array.isArray(r));
    let resolve = opts.resolveParent;
    if (typeof resolve !== 'function') {
        const byId = new Map(), byName = new Map();
        list.forEach(r => {
            const id = String(r[0] || '').trim(), nm = String(r[1] || '').trim();
            if (id && !byId.has(id)) byId.set(id, r);
            if (nm && !byName.has(nm)) byName.set(nm, r);
        });
        resolve = r => {
            const k = String(r[14] || '').trim();
            if (!k) return null;
            const p = byId.get(k) || byName.get(k) || null;
            return p === r ? null : p;
        };
    }
    const stats = { objects: 0, poles: 0, cabinets: 0, cables: 0, skippedNoCoord: 0, heightData: 0, heightDefault: 0,
                    headingRoad: 0, headingParent: 0, headingDefault: 0, cableNoParent: 0 };
    const pos = new Map();
    list.forEach(r => {
        const la = p3dNum(r[2]), lo = p3dNum(r[3]);
        if (isFinite(la) && isFinite(lo) && !(la === 0 && lo === 0) && typeof opts.project === 'function') pos.set(r, opts.project(la, lo));
    });
    const objects = [], byRow = new Map();
    list.forEach(r => {
        const p = pos.get(r);
        if (!p) { stats.skippedNoCoord++; return; }
        const par = resolve(r);
        // Cha có thể nằm ngoài tập dòng (bộ lọc / giới hạn khung nhìn) — vẫn dùng vị trí của nó để định hướng cần (như bản 2D)
        let parPos = par ? pos.get(par) : null;
        if (par && !parPos) {
            const pla = p3dNum(par[2]), plo = p3dNum(par[3]);
            if (isFinite(pla) && isFinite(plo) && !(pla === 0 && plo === 0)) parPos = opts.project(pla, plo);
        }
        const hd = p3dHeadingFromRoad(p.x, p.y, opts.roadIndex || null, { parent: parPos, defaults: D, maxDist: opts.maxRoadDist });
        const o = p3dPoleModel(r, { project: () => p, heading: hd.source === 'default' ? undefined : hd.heading, headingSource: hd.source, defaults: D });
        if (!o) { stats.skippedNoCoord++; return; }
        objects.push(o); byRow.set(r, o);
        stats.objects++;
        if (o.kind === 'pole') {
            stats.poles++;
            if (o.heightSource === 'data') stats.heightData++; else stats.heightDefault++;
            if (o.headingSource === 'road') stats.headingRoad++;
            else if (o.headingSource === 'parent') stats.headingParent++;
            else stats.headingDefault++;
        } else stats.cabinets++;
    });
    const cables = [];
    objects.forEach(o => {
        if (!String(o.row[14] || '').trim()) return;
        const par = resolve(o.row);
        const po = par ? byRow.get(par) : null;
        if (!po) { stats.cableNoParent++; return; }
        const c = p3dCableModel(o, po, o.cableType, D);
        if (c) { c.child = o; c.parent = po; cables.push(c); }
    });
    stats.cables = cables.length;
    return { objects, cables, stats };
}
// @@POLE3D_END
