// Lighting Survey — Mức 2 số hóa 3D: "🧊 Xem 3D" trong app. Thiết kế: docs/design-3d.md (mục Mức 2)
// Classic script (không import/export cấp cao nhất). Hình học trụ/cần/tủ/cáp lấy từ lõi src/core/pole3d.js.
//
// Hai phần:
//   1. Khối THUẦN @@VIEW3D (mốc START/END bên dưới) — rows → dữ liệu cảnh (instance, màu, chú giải). Không DOM,
//      không three.js, không biến của app → test bằng Node (tests/view3d.test.mjs).
//   2. Giao diện — lớp phủ toàn màn hình, three.js nạp LƯỜI (dynamic import ESM, phiên bản ghim) chỉ khi bấm nút.
//      Bản đồ 2D (Leaflet) không bị đụng tới: đóng lớp phủ là quay lại nguyên trạng.
//
// Thư viện: three@0.160.1 (MIT, không token) — build/three.module.min.js qua import() từ jsdelivr (dự phòng unpkg).
//   SW đã cache-first host CDN (cdn-libs) → lần sau mở được khi offline.
// Globals: V3D_MAX_OBJECTS, V3D_STATE_STYLES, _v3dStateKey, _v3dStateStyle, _v3dHasCoord, _v3dFilterRows, _v3dLimitRows,
//          _v3dCabinetColors, _v3dRoadWidth, _v3dBuildSceneData, _v3dInfo,
//          openView3D, closeView3D, _v3dLoadThree, _v3dNorth, _v3dSetColorMode, _v3dToggleCones, _v3dHideInfo

// @@VIEW3D_START
// Giới hạn số đối tượng dựng 3D một lần (đo: 3000 trụ ~ vài chục ms dựng dữ liệu, 1 draw call / loại nhờ InstancedMesh)
const V3D_MAX_OBJECTS = 3000;

// Bảng màu theo trạng thái cải tạo row[29]. Khoá gộp: thu_can/thu_udc/thu_can_udc → thu_kem; moi_stk_*… → moi_khac
const V3D_STATE_STYLES = [
    { key: 'chua',         label: 'Chưa phân loại',              color: '#94a3b8' },
    { key: 'giu',          label: 'Giữ nguyên (hiện hữu)',       color: '#3b82f6' },
    { key: 'thu',          label: 'Thu hồi',                     color: '#ef4444' },
    { key: 'thu_kem',      label: 'Thu hồi + cần đèn / UDC',     color: '#f97316' },
    { key: 'moi_led',      label: 'Lắp mới LED',                 color: '#22c55e' },
    { key: 'moi_led_thay', label: 'LED thay HPS (trụ cũ)',       color: '#14b8a6' },
    { key: 'moi_khac',     label: 'Lắp mới (chi tiết TCVN)',     color: '#84cc16' },
    { key: 'thao_lap',     label: 'Tháo gỡ, lắp đặt lại',        color: '#a855f7' },
    { key: 'khac',         label: 'Trạng thái khác',             color: '#eab308' }
];
const _V3D_NO_CAB_COLOR = '#94a3b8';

function _v3dStateKey(state) {
    const s = String(state == null ? '' : state).trim();
    if (!s) return 'chua';
    if (['giu', 'thu', 'moi_led', 'moi_led_thay', 'thao_lap'].indexOf(s) >= 0) return s;
    if (s === 'thu_can' || s === 'thu_udc' || s === 'thu_can_udc') return 'thu_kem';
    if (s.indexOf('moi_') === 0) return 'moi_khac';
    return 'khac';
}
function _v3dStateStyle(state) {
    const k = _v3dStateKey(state);
    for (const s of V3D_STATE_STYLES) if (s.key === k) return s;
    return V3D_STATE_STYLES[V3D_STATE_STYLES.length - 1];
}

function _v3dHasCoord(r) {
    if (!Array.isArray(r)) return false;
    const la = p3dNum(r[2]), lo = p3dNum(r[3]);
    return isFinite(la) && isFinite(lo) && !(la === 0 && lo === 0);
}

// Cùng tiêu chí bộ lọc bản đồ (_activeFilters: types, nguoiKS, phuongXa, duong, tuDieuKhien)
function _v3dFilterRows(rows, f) {
    f = f || {};
    const types = (f.types || []).map(Number);
    const tus = f.tuDieuKhien || [];
    const s = v => String(v == null ? '' : v).trim();
    return (rows || []).filter(r => {
        if (!Array.isArray(r)) return false;
        if (types.length && types.indexOf(Number(r[6])) < 0) return false;
        if (f.nguoiKS && s(r[5]) !== f.nguoiKS) return false;
        if (f.phuongXa && s(r[18]) !== f.phuongXa) return false;
        if (f.duong && s(r[17]) !== f.duong) return false;
        if (tus.length && tus.indexOf(s(r[7])) < 0) return false;
        return true;
    });
}

// Giới hạn số đối tượng: ≤ max → lấy hết ('all'); quá → chỉ lấy trong khung nhìn ('viewport');
// khung nhìn vẫn quá (hoặc trống) → max điểm gần tâm khung nhìn ('viewport-nearest'); không có khung → cắt ('cap').
// opts: { max, bounds: {minLat,maxLat,minLon,maxLon} }
function _v3dLimitRows(rows, opts) {
    opts = opts || {};
    const max = opts.max || V3D_MAX_OBJECTS;
    const list = (rows || []).filter(Array.isArray);
    const withC = list.filter(_v3dHasCoord);
    const out = { rows: withC, total: withC.length, noCoord: list.length - withC.length, mode: 'all', max };
    if (withC.length <= max) return out;
    const b = opts.bounds;
    if (!b || !isFinite(b.minLat)) { out.rows = withC.slice(0, max); out.mode = 'cap'; return out; }
    const inView = withC.filter(r => {
        const la = p3dNum(r[2]), lo = p3dNum(r[3]);
        return la >= b.minLat && la <= b.maxLat && lo >= b.minLon && lo <= b.maxLon;
    });
    if (inView.length && inView.length <= max) { out.rows = inView; out.mode = 'viewport'; return out; }
    const cLa = (b.minLat + b.maxLat) / 2, cLo = (b.minLon + b.maxLon) / 2, k = Math.cos(cLa * Math.PI / 180);
    const pool = inView.length ? inView : withC;
    out.rows = pool.map(r => {
        const dy = p3dNum(r[2]) - cLa, dx = (p3dNum(r[3]) - cLo) * k;
        return { r, d: dx * dx + dy * dy };
    }).sort((a, c) => a.d - c.d).slice(0, max).map(o => o.r);
    out.mode = 'viewport-nearest';
    return out;
}

function _v3dHex(h, s, l) {
    s /= 100; l /= 100;
    const a = s * Math.min(l, 1 - l);
    const f = n => { const k = (n + h / 30) % 12; const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(c * 255).toString(16).padStart(2, '0'); };
    return '#' + f(0) + f(8) + f(4);
}
// Màu theo tủ: sắp xếp tên → góc vàng (137,5°) → ổn định giữa các lần mở với cùng tập tủ
function _v3dCabinetColors(names) {
    const uniq = [...new Set((names || []).map(n => String(n == null ? '' : n).trim()).filter(Boolean))].sort();
    const m = new Map();
    uniq.forEach((n, i) => m.set(n, _v3dHex((i * 137.508) % 360, 68, i % 2 ? 42 : 52)));
    return m;
}

// Bề rộng mặt đường (m): dùng _osmRoadWidth của app nếu có (cùng quy tắc bản vẽ 2D), ngược lại bảng gọn
function _v3dRoadWidth(tags) {
    if (typeof _osmRoadWidth === 'function') { const w = _osmRoadWidth(tags); if (w > 0) return w; }
    const w = p3dNum(tags && tags.width);
    if (isFinite(w) && w > 0 && w < 100) return w;
    const lanes = parseInt(tags && tags.lanes);
    if (lanes >= 1 && lanes <= 12) return lanes * 3.5;
    const hw = String((tags && tags.highway) || '');
    if (['motorway', 'trunk', 'primary'].indexOf(hw) >= 0) return 14;
    if (hw === 'secondary' || hw === 'tertiary') return 10;
    if (hw === 'service') return 4;
    return 7;
}

const _V3D_LEVEL_H = 3.2, _V3D_DEFAULT_LEVELS = 2;
function _v3dBuildingHeight(tags) {
    const h = p3dNum(tags && tags.height);
    if (isFinite(h) && h > 0 && h < 400) return h;
    const lv = p3dNum(tags && tags['building:levels']);
    return (isFinite(lv) && lv > 0 && lv < 120 ? lv : _V3D_DEFAULT_LEVELS) * _V3D_LEVEL_H;
}

// rows → dữ liệu cảnh (mét cục bộ quanh tâm cảnh: x Đông, y Bắc, z lên).
// opts: { colorMode: 'state'|'cabinet', osmData: {roads, buildings} | null, resolveParent(row) → row|null }
function _v3dBuildSceneData(rows, opts) {
    opts = opts || {};
    const list = (rows || []).filter(_v3dHasCoord);
    let la0 = 0, lo0 = 0;
    list.forEach(r => { la0 += p3dNum(r[2]); lo0 += p3dNum(r[3]); });
    if (list.length) { la0 /= list.length; lo0 /= list.length; }
    const project = p3dLocalProjector(la0, lo0);

    // Khung cảnh (để cắt nền OSM ở xa)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    list.forEach(r => {
        const p = project(p3dNum(r[2]), p3dNum(r[3]));
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    });
    if (!list.length) minX = minY = maxX = maxY = 0;
    const PAD = 250;
    const near = pts => pts.some(p => p.x >= minX - PAD && p.x <= maxX + PAD && p.y >= minY - PAD && p.y <= maxY + PAD);

    const osm = opts.osmData || null;
    const roads = [], buildings = [];
    let roadIndex = null;
    if (osm && Array.isArray(osm.roads)) {
        const segs = [];
        for (const rd of osm.roads) {
            if (!rd || !p3dIsDrivable(rd.tags) || !rd.coords || rd.coords.length < 2) continue;
            const pts = rd.coords.map(([lon, lat]) => project(lat, lon));
            if (!near(pts)) continue;
            roads.push({ pts: pts.map(p => [p.x, p.y]), width: _v3dRoadWidth(rd.tags), name: String((rd.tags && rd.tags.name) || '') });
            for (let i = 1; i < pts.length; i++) segs.push({ x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y });
        }
        if (segs.length) roadIndex = p3dBuildRoadIndex(segs, 50);
    }
    if (osm && Array.isArray(osm.buildings)) {
        for (const b of osm.buildings) {
            if (!b || !b.coords || b.coords.length < 3) continue;
            const pts = b.coords.map(([lon, lat]) => project(lat, lon));
            if (!near(pts)) continue;
            const ring = pts.map(p => [p.x, p.y]);
            const a = ring[0], z = ring[ring.length - 1];
            if (Math.abs(a[0] - z[0]) < 1e-6 && Math.abs(a[1] - z[1]) < 1e-6) ring.pop();
            if (ring.length < 3) continue;
            buildings.push({ ring, height: _v3dBuildingHeight(b.tags) });
        }
    }

    const scene = p3dBuildScene(list, { project, roadIndex, resolveParent: opts.resolveParent });
    const mode = opts.colorMode === 'cabinet' ? 'cabinet' : 'state';
    const cabColors = _v3dCabinetColors(list.map(r => r[7]));
    const colorOf = o => mode === 'cabinet' ? (cabColors.get(o.cabinetName.trim()) || _V3D_NO_CAB_COLOR) : _v3dStateStyle(o.state).color;

    const poles = [], arms = [], heads = [], cabinets = [];
    const counts = new Map();
    let heightData = 0, heightDefault = 0;
    for (const o of scene.objects) {
        const st = _v3dStateStyle(o.state);
        const color = colorOf(o);
        const info = { kind: o.kind, id: o.id, name: o.name, cabinet: o.cabinetName, type: o.type, lampType: o.lampType,
            power: o.power, lampCount: o.lampCount, height: o.height, heightSource: o.heightSource, headingSource: o.headingSource,
            stateKey: st.key, stateLabel: st.label, state: o.state };
        const ck = mode === 'cabinet' ? (o.cabinetName.trim() || '') : st.key;
        counts.set(ck, (counts.get(ck) || 0) + 1);
        if (o.kind === 'cabinet') {
            const under = o.box.zMax <= 0;
            cabinets.push({ cx: o.base.x, cy: o.base.y, w: o.box.width, d: o.box.depth, az: o.box.azimuth,
                zMin: under ? 0 : o.box.zMin, zMax: under ? 0.12 : o.box.zMax, underground: under, color, info });
            continue;
        }
        if (o.heightSource === 'data') heightData++; else heightDefault++;
        poles.push({ x: o.base.x, y: o.base.y, h: o.height, w: o.shaftWidth, heading: o.heading, color,
            faded: o.heightSource !== 'data', heightSource: o.heightSource, info });
        for (const a of o.arms) {
            arms.push({ x1: a.start.x, y1: a.start.y, z1: a.start.z, x2: a.head.x, y2: a.head.y, z2: a.head.z });
            heads.push({ x: a.head.x, y: a.head.y, z: a.head.z, az: a.azimuth });
        }
    }
    const cables = { aerial: [], underground: [] };
    for (const c of scene.cables) (c.type === 'ngam' ? cables.underground : cables.aerial).push(c.points);

    let items;
    if (mode === 'cabinet') {
        items = [...counts.keys()].sort().map(k => ({ key: k, label: k || '(chưa gán tủ)', color: k ? cabColors.get(k) : _V3D_NO_CAB_COLOR, count: counts.get(k) }));
    } else {
        items = V3D_STATE_STYLES.filter(s => counts.has(s.key)).map(s => ({ key: s.key, label: s.label, color: s.color, count: counts.get(s.key) }));
    }
    return {
        origin: { lat0: la0, lon0: lo0 }, bounds: { minX, minY, maxX, maxY },
        poles, arms, heads, cabinets, cables, roads, buildings,
        legend: { mode, items, heightData, heightDefault },
        stats: Object.assign({}, scene.stats, { roads: roads.length, buildings: buildings.length })
    };
}

// Thẻ thông tin khi chạm trụ/tủ → { title, lines: [{k, v}] } (chưa escape HTML)
function _v3dInfo(item) {
    const i = (item && item.info) || item || {};
    const TYPE = { 1: 'Trụ STK', 2: 'Trụ trang trí', 3: 'Trụ HTLT', 4: 'Trụ TTLT', 5: 'Tủ chiếu sáng nổi', 6: 'Tủ chiếu sáng ngầm' };
    const fmt = v => (Math.round(v * 10) / 10).toString().replace('.', ',');
    const lines = [{ k: 'Loại', v: TYPE[i.type] || ('Loại ' + (i.type || '?')) }];
    lines.push({ k: 'Tủ điều khiển', v: i.cabinet || '—' });
    if (i.kind !== 'cabinet') {
        lines.push({ k: 'Đèn', v: (i.lampType || '—') + (i.lampCount > 1 ? ' × ' + i.lampCount + ' bóng' : '') });
        lines.push({ k: 'Công suất', v: i.power || '—' });
        lines.push({ k: 'Chiều cao', v: fmt(i.height) + ' m (' + (i.heightSource === 'data' ? 'số liệu khảo sát' : 'giả định theo loại trụ') + ')' });
        const HS = { road: 'quay về đường gần nhất', parent: 'vuông góc tuyến cáp', default: 'mặc định (Bắc)' };
        lines.push({ k: 'Hướng cần', v: HS[i.headingSource] || '—' });
    }
    lines.push({ k: 'Trạng thái', v: i.stateLabel || '—' });
    return { title: i.name || i.id || '(không tên)', lines };
}
// @@VIEW3D_END

// ═════════════════════════════ Giao diện (trình duyệt) ═════════════════════════════
let _v3dThree = null;          // module three.js khi đã nạp (null = chưa nạp — nạp lười)
let _v3dState = null;          // phiên xem 3D đang mở
const V3D_THREE_URLS = [
    'https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.min.js',
    'https://unpkg.com/three@0.160.1/build/three.module.min.js'
];

async function _v3dLoadThree() {
    if (_v3dThree) return _v3dThree;
    let lastErr = null;
    for (const url of V3D_THREE_URLS) {
        try {
            const mod = await import(url);
            if (mod && mod.WebGLRenderer) { _v3dThree = mod; return mod; }
        } catch (e) { lastErr = e; }
    }
    throw new Error('Không tải được thư viện 3D (three.js) — cần mạng lần đầu. ' + (lastErr && lastErr.message || ''));
}

function _v3dEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function _v3dEnsureCss() {
    if (document.getElementById('v3dStyle')) return;
    const st = document.createElement('style');
    st.id = 'v3dStyle';
    // Màu cảnh đọc từ biến CSS (--v3d-*) → theo chế độ sáng/tối của app. Chữ trắng chỉ đặt trên --inverse-bg.
    st.textContent = `
:root { --v3d-sky:#dfe9ef; --v3d-ground:#dfe6df; --v3d-road:#8a949c; --v3d-road-line:#f8fafc; --v3d-bldg:#e7e2d9; --v3d-cable:#1d4ed8; --v3d-cable-ngam:#dc2626; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --v3d-sky:#0b1a20; --v3d-ground:#18282c; --v3d-road:#3b4a51; --v3d-road-line:#94a3b8; --v3d-bldg:#4b5a60; --v3d-cable:#60a5fa; --v3d-cable-ngam:#f87171; } }
:root[data-theme="dark"] { --v3d-sky:#0b1a20; --v3d-ground:#18282c; --v3d-road:#3b4a51; --v3d-road-line:#94a3b8; --v3d-bldg:#4b5a60; --v3d-cable:#60a5fa; --v3d-cable-ngam:#f87171; }
#view3dOverlay { position:fixed; inset:0; z-index:9000; background:var(--v3d-sky); color:var(--text); font-family:var(--font); overscroll-behavior:none; }
#view3dOverlay .v3d-canvas { position:absolute; inset:0; touch-action:none; }
#view3dOverlay .v3d-canvas canvas { display:block; width:100%; height:100%; outline:none; }
#view3dOverlay .v3d-panel { position:absolute; background:var(--surface-solid); color:var(--text); border:1px solid var(--border);
  border-radius:var(--radius-sm); box-shadow:var(--shadow); font-size:13px; }
#view3dOverlay .v3d-top { top:calc(var(--safe-top) + 10px); left:10px; right:10px; display:flex; align-items:center; gap:8px; padding:6px 8px; flex-wrap:wrap; }
#view3dOverlay .v3d-title { font-weight:700; flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
#view3dOverlay .v3d-sub { font-weight:400; color:var(--text-muted); font-size:12px; }
#view3dOverlay .v3d-btn { border:1px solid var(--border); background:var(--surface-2); color:var(--text); border-radius:8px; padding:6px 10px; font-size:13px; cursor:pointer; min-height:34px; }
#view3dOverlay .v3d-btn.close { background:var(--inverse-bg); color:var(--inverse-fg); border-color:transparent; font-weight:600; }
#view3dOverlay select.v3d-btn { padding:4px 6px; }
#view3dOverlay label.v3d-chk { display:inline-flex; align-items:center; gap:4px; font-size:12px; white-space:nowrap; cursor:pointer; }
#view3dOverlay .v3d-compass { position:absolute; right:12px; top:calc(var(--safe-top) + 74px); width:46px; height:46px; border-radius:50%;
  border:1px solid var(--border); background:var(--surface-solid); color:var(--text); box-shadow:var(--shadow); cursor:pointer; padding:0; font:700 11px var(--font); }
#view3dOverlay .v3d-needle { display:block; width:100%; height:100%; position:relative; }
#view3dOverlay .v3d-needle b { position:absolute; left:50%; top:4px; transform:translateX(-50%); color:#ef4444; font-size:11px; }
#view3dOverlay .v3d-needle i { position:absolute; left:50%; top:17px; width:0; height:0; transform:translateX(-50%);
  border-left:6px solid transparent; border-right:6px solid transparent; border-bottom:20px solid #ef4444; }
#view3dOverlay .v3d-legend { left:10px; bottom:calc(var(--safe-bottom) + 10px); max-width:min(300px, calc(100vw - 20px)); max-height:45vh; overflow:auto; padding:6px 10px; }
#view3dOverlay .v3d-legend summary { cursor:pointer; font-weight:700; }
#view3dOverlay .v3d-legend ul { list-style:none; margin:6px 0 0; padding:0; }
#view3dOverlay .v3d-legend li { display:flex; align-items:center; gap:6px; padding:2px 0; }
#view3dOverlay .v3d-sw { width:12px; height:12px; border-radius:3px; flex:0 0 12px; border:1px solid rgba(0,0,0,.2); }
#view3dOverlay .v3d-sw.ghost { opacity:.5; }
#view3dOverlay .v3d-ln { width:18px; height:0; border-top:3px solid var(--v3d-cable); flex:0 0 18px; }
#view3dOverlay .v3d-ln.ngam { border-top:3px dashed var(--v3d-cable-ngam); }
#view3dOverlay .v3d-cnt { margin-left:auto; color:var(--text-muted); font-variant-numeric:tabular-nums; }
#view3dOverlay .v3d-note { color:var(--text-muted); font-size:11px; margin-top:4px; line-height:1.35; }
#view3dOverlay .v3d-info { right:10px; bottom:calc(var(--safe-bottom) + 10px); width:min(290px, calc(100vw - 20px)); padding:10px 12px; }
#view3dOverlay .v3d-info h4 { margin:0 26px 6px 0; font-size:15px; word-break:break-word; }
#view3dOverlay .v3d-info table { width:100%; border-collapse:collapse; font-size:12.5px; }
#view3dOverlay .v3d-info td { padding:2px 0; vertical-align:top; }
#view3dOverlay .v3d-info td:first-child { color:var(--text-muted); padding-right:8px; white-space:nowrap; }
#view3dOverlay .v3d-info .x { position:absolute; top:6px; right:6px; border:0; background:transparent; color:var(--text); font-size:18px; cursor:pointer; line-height:1; padding:2px 6px; }
#view3dOverlay .v3d-status { position:absolute; left:50%; transform:translateX(-50%); top:calc(var(--safe-top) + 70px); background:var(--inverse-bg); color:var(--inverse-fg);
  padding:5px 12px; border-radius:var(--radius-full); font-size:12px; max-width:calc(100vw - 120px); text-align:center; pointer-events:none; }
#view3dOverlay .v3d-status:empty { display:none; }
@media (max-width: 560px) { #view3dOverlay .v3d-info { bottom:auto; } }
`;
    document.head.appendChild(st);
}

function _v3dCss(name, fallback) {
    try { const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fallback; }
    catch (e) { return fallback; }
}

// Tập dòng giống bản đồ đang hiện: áp bộ lọc hiện hành (_activeFilters), bỏ tầng zoom "chỉ tủ"
function _v3dCurrentRows() {
    const all = (typeof loadedData !== 'undefined' && Array.isArray(loadedData)) ? loadedData.slice(1) : [];
    const f = (typeof _activeFilters !== 'undefined') ? _activeFilters : null;
    return f ? _v3dFilterRows(all, f) : all;
}
function _v3dMapBounds() {
    try {
        if (typeof map === 'undefined' || !map || typeof map.getBounds !== 'function') return null;
        const b = map.getBounds();
        return { minLat: b.getSouth(), maxLat: b.getNorth(), minLon: b.getWest(), maxLon: b.getEast() };
    } catch (e) { return null; }
}

async function openView3D() {
    if (typeof closeControlsModal === 'function') { try { closeControlsModal(); } catch (e) { /* bỏ qua */ } }
    if (_v3dState) closeView3D();
    const lim = _v3dLimitRows(_v3dCurrentRows(), { max: V3D_MAX_OBJECTS, bounds: _v3dMapBounds() });
    if (!lim.rows.length) {
        if (typeof displayError === 'function') displayError('Không có trụ/tủ nào có toạ độ trong bộ lọc hiện tại để xem 3D');
        return;
    }
    _v3dEnsureCss();
    const ov = document.createElement('div');
    ov.id = 'view3dOverlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Xem 3D hệ thống chiếu sáng');
    let colorMode = 'state';
    try { colorMode = localStorage.getItem('v3d_color') === 'cabinet' ? 'cabinet' : 'state'; } catch (e) { /* private mode */ }
    ov.innerHTML = `
<div class="v3d-canvas" id="v3dCanvasWrap"></div>
<div class="v3d-panel v3d-top">
  <div class="v3d-title">🧊 Xem 3D <span class="v3d-sub" id="v3dCount"></span></div>
  <select class="v3d-btn" id="v3dColorMode" onchange="_v3dSetColorMode(this.value)" aria-label="Cách tô màu">
    <option value="state"${colorMode === 'state' ? ' selected' : ''}>Tô theo trạng thái</option>
    <option value="cabinet"${colorMode === 'cabinet' ? ' selected' : ''}>Tô theo tủ</option>
  </select>
  <label class="v3d-chk"><input type="checkbox" id="v3dCones" onchange="_v3dToggleCones(this.checked)"> Nón sáng</label>
  <button class="v3d-btn close" onclick="closeView3D()">✕ Đóng</button>
</div>
<button class="v3d-compass" onclick="_v3dNorth()" title="Về hướng Bắc" aria-label="Về hướng Bắc"><span class="v3d-needle" id="v3dNeedle"><b>B</b><i></i></span></button>
<details class="v3d-panel v3d-legend" id="v3dLegend" open><summary>Chú giải</summary><div id="v3dLegendBody"></div></details>
<div class="v3d-panel v3d-info" id="v3dInfo" hidden></div>
<div class="v3d-status" id="v3dStatus">Đang tải thư viện 3D…</div>`;
    document.body.appendChild(ov);
    if (window.innerWidth <= 560) { const lg = ov.querySelector('#v3dLegend'); if (lg) lg.open = false; }   // điện thoại: chú giải thu gọn
    const st = _v3dState = { ov, lim, colorMode, cones: false, osmData: null, session: Date.now(), disposed: false };
    st.onKey = e => { if (e.key === 'Escape') closeView3D(); };
    document.addEventListener('keydown', st.onKey);
    _v3dLayout();

    let T;
    try { T = await _v3dLoadThree(); }
    catch (err) { if (_v3dState === st) _v3dStatus(err.message); return; }
    if (_v3dState !== st) return;          // đã đóng trong lúc tải
    try {
        _v3dInitThree(T, st);
        _v3dRebuild(true);
    } catch (err) {
        console.error('[3D]', err);
        _v3dStatus('Lỗi dựng cảnh 3D: ' + err.message);
        return;
    }
    _v3dLoadOsmAsync(st);
}

// Đặt la bàn / thanh trạng thái / thẻ thông tin ngay dưới thanh trên (thanh trên xuống dòng trên điện thoại)
function _v3dLayout() {
    const st = _v3dState;
    if (!st || !st.ov) return;
    const top = st.ov.querySelector('.v3d-top');
    const y = top ? top.getBoundingClientRect().bottom + 8 : 70;
    const set = (sel, dy) => { const el = st.ov.querySelector(sel); if (el) el.style.top = (y + dy) + 'px'; };
    set('.v3d-compass', 0); set('.v3d-status', 0);
    if (window.innerWidth <= 560) set('.v3d-info', 54); else { const el = st.ov.querySelector('.v3d-info'); if (el) el.style.top = ''; }
}

function _v3dStatus(msg, autoHideMs) {
    const el = document.getElementById('v3dStatus');
    if (!el) return;
    el.textContent = msg || '';
    if (el._t) clearTimeout(el._t);
    if (msg && autoHideMs) el._t = setTimeout(() => { el.textContent = ''; }, autoHideMs);
}

function _v3dInitThree(T, st) {
    const wrap = document.getElementById('v3dCanvasWrap');
    const lowEnd = (navigator.hardwareConcurrency || 4) <= 4 || /Mobi/i.test(navigator.userAgent || '');
    const renderer = new T.WebGLRenderer({ antialias: !lowEnd, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowEnd ? 1.5 : 2));
    renderer.setSize(wrap.clientWidth, wrap.clientHeight, false);
    wrap.appendChild(renderer.domElement);
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(50, wrap.clientWidth / Math.max(1, wrap.clientHeight), 0.5, 60000);
    camera.up.set(0, 0, 1);
    scene.add(new T.HemisphereLight(0xffffff, 0x6b7280, 1.1));
    const sun = new T.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-0.5, -0.8, 1.2);
    scene.add(sun);
    Object.assign(st, { T, renderer, scene, camera, wrap, content: null, cones: false,
        cam: { tx: 0, ty: 0, tz: 0, dist: 300, az: 0, tilt: 52 }, dirty: true, raf: 0 });
    _v3dAttachControls(st);
    st.onResize = () => {
        const w = wrap.clientWidth, h = wrap.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        _v3dLayout();
        _v3dRequestRender();
    };
    window.addEventListener('resize', st.onResize);
}

function _v3dResolveParentFn() {
    if (typeof _rowIndex !== 'function' || typeof _resolveParent !== 'function' || typeof loadedData === 'undefined') return undefined;
    const idx = _rowIndex((loadedData || []).slice(1));
    return r => _resolveParent(r, idx);
}

// Dựng (lại) toàn bộ nội dung cảnh. fitCamera = true ở lần đầu.
function _v3dRebuild(fitCamera) {
    const st = _v3dState;
    if (!st || !st.T) return;
    const t0 = performance.now();
    const data = _v3dBuildSceneData(st.lim.rows, { colorMode: st.colorMode, osmData: st.osmData, resolveParent: _v3dResolveParentFn() });
    const t1 = performance.now();
    if (st.content) { st.scene.remove(st.content); _v3dDispose(st.content); }
    st.data = data;
    st.content = _v3dBuildGroup(st.T, data, st);
    st.scene.add(st.content);
    st.scene.background = new st.T.Color(_v3dCss('--v3d-sky', '#dfe9ef'));
    const t2 = performance.now();
    st.buildMs = { data: Math.round(t1 - t0), gpu: Math.round(t2 - t1) };
    if (fitCamera) {
        const b = data.bounds;
        st.cam.tx = (b.minX + b.maxX) / 2; st.cam.ty = (b.minY + b.maxY) / 2;
        st.cam.dist = Math.min(20000, Math.max(40, Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1.15 + 40));
    }
    _v3dRenderLegend(data);
    const n = data.poles.length + data.cabinets.length;
    const lim = st.lim;
    let cnt = `${data.poles.length} trụ · ${data.cabinets.length} tủ · ${data.cables.aerial.length + data.cables.underground.length} cáp`;
    if (lim.mode !== 'all') cnt += ` (giới hạn ${n}/${lim.total} — ${lim.mode === 'cap' ? 'cắt bớt' : 'theo khung nhìn bản đồ'})`;
    if (lim.noCoord) cnt += ` · ${lim.noCoord} dòng không toạ độ`;
    const ce = document.getElementById('v3dCount'); if (ce) ce.textContent = cnt;
    _v3dStatus(`Dựng ${n} đối tượng trong ${st.buildMs.data + st.buildMs.gpu} ms`, 3500);
    if (st.selected) {           // giữ đối tượng đang chọn qua lần dựng lại (đổi màu / nón sáng / nền OSM về)
        const old = st.selected.info, arr = old.kind === 'cabinet' ? data.cabinets : data.poles;
        const it = arr.find(o => o.info.id === old.id && o.info.name === old.name);
        if (it) _v3dShowInfo(st, it); else _v3dHideInfo();
    }
    _v3dLayout();
    _v3dRequestRender();
    return st.buildMs;
}

function _v3dDispose(obj) {
    obj.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
    });
}

function _v3dBuildGroup(T, d, st) {
    const g = new T.Group();
    const col = new T.Color();
    const m4 = new T.Matrix4(), q = new T.Quaternion(), v = new T.Vector3(), s = new T.Vector3();
    const zAxis = new T.Vector3(0, 0, 1), xAxis = new T.Vector3(1, 0, 0);
    const b = d.bounds;
    const ext = Math.max(b.maxX - b.minX, b.maxY - b.minY, 100);

    // Mặt đất
    const ground = new T.Mesh(new T.PlaneGeometry(ext * 4 + 800, ext * 4 + 800),
        new T.MeshLambertMaterial({ color: _v3dCss('--v3d-ground', '#c9d3cc') }));
    ground.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, -0.03);
    g.add(ground);

    // Đường: dải mặt đường (quad mỗi đoạn + đĩa nối tại đỉnh) gộp 1 geometry, tim đường 1 LineSegments
    if (d.roads.length) {
        const pos = [], line = [];
        for (const r of d.roads) {
            const hw = r.width / 2, p = r.pts;
            for (let i = 1; i < p.length; i++) {
                const [x1, y1] = p[i - 1], [x2, y2] = p[i];
                const L = Math.hypot(x2 - x1, y2 - y1); if (L < 1e-6) continue;
                const nx = -(y2 - y1) / L * hw, ny = (x2 - x1) / L * hw;
                pos.push(x1 + nx, y1 + ny, 0, x1 - nx, y1 - ny, 0, x2 + nx, y2 + ny, 0,
                         x2 + nx, y2 + ny, 0, x1 - nx, y1 - ny, 0, x2 - nx, y2 - ny, 0);
                line.push(x1, y1, 0.03, x2, y2, 0.03);
            }
            for (const [x, y] of p) {           // đĩa 8 cạnh tại đỉnh → nối góc/giao lộ không hở
                for (let k = 0; k < 8; k++) {
                    const a1 = k * Math.PI / 4, a2 = (k + 1) * Math.PI / 4;
                    pos.push(x, y, 0.001, x + hw * Math.cos(a1), y + hw * Math.sin(a1), 0.001, x + hw * Math.cos(a2), y + hw * Math.sin(a2), 0.001);
                }
            }
        }
        const rg = new T.BufferGeometry();
        rg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
        rg.computeVertexNormals();
        const rm = new T.Mesh(rg, new T.MeshLambertMaterial({ color: _v3dCss('--v3d-road', '#8a949c'), side: T.DoubleSide,
            polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
        g.add(rm);
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.Float32BufferAttribute(line, 3));
        const ld = new T.LineSegments(lg, new T.LineDashedMaterial({ color: _v3dCss('--v3d-road-line', '#f8fafc'), dashSize: 3, gapSize: 3 }));
        ld.computeLineDistances();
        g.add(ld);
    }

    // Nhà: khối đùn (tường + mái) gộp 1 geometry
    if (d.buildings.length) {
        const pos = [];
        for (const bd of d.buildings) {
            const h = bd.height, r = bd.ring, n = r.length;
            for (let i = 0; i < n; i++) {
                const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % n];
                pos.push(x1, y1, 0, x2, y2, 0, x2, y2, h, x1, y1, 0, x2, y2, h, x1, y1, h);
            }
            let tris = [];
            try { tris = T.ShapeUtils.triangulateShape(r.map(([x, y]) => new T.Vector2(x, y)), []); } catch (e) { tris = []; }
            for (const t of tris) for (const k of t) pos.push(r[k][0], r[k][1], h);
        }
        const bg = new T.BufferGeometry();
        bg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
        bg.computeVertexNormals();
        g.add(new T.Mesh(bg, new T.MeshLambertMaterial({ color: _v3dCss('--v3d-bldg', '#e7e2d9'), side: T.DoubleSide,
            transparent: true, opacity: 0.88 })));
    }

    // Trụ: cột thon (InstancedMesh). 2 mesh: chiều cao số liệu (đặc) / giả định (mờ)
    const shaftGeo = new T.CylinderGeometry(0.36, 0.5, 1, 8, 1);
    shaftGeo.rotateX(Math.PI / 2); shaftGeo.translate(0, 0, 0.5);
    const mkPoles = (list, faded) => {
        if (!list.length) return null;
        const mat = new T.MeshLambertMaterial(faded ? { transparent: true, opacity: 0.5, depthWrite: false } : {});
        const im = new T.InstancedMesh(shaftGeo, mat, list.length);
        list.forEach((p, i) => {
            const dia = Math.max(0.28, p.w * 1.6);        // phóng nhẹ để nhìn thấy từ xa
            m4.compose(v.set(p.x, p.y, 0), q.identity(), s.set(dia, dia, p.h));
            im.setMatrixAt(i, m4);
            im.setColorAt(i, col.set(p.color));
        });
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.renderOrder = faded ? 2 : 0;
        g.add(im);
        return im;
    };
    const solid = d.poles.filter(p => !p.faded), ghost = d.poles.filter(p => p.faded);
    mkPoles(solid, false); mkPoles(ghost, true);
    st.pickPoles = d.poles;

    // Dấu cỡ cố định trên màn hình — nhìn thấy cả khi lùi xa (trụ thật chỉ 0,2–0,35 m):
    // vạch đứng tô màu chân→đỉnh + chấm tại đỉnh (chấm ĐẶC = chiều cao số liệu, chấm RỖNG = giả định)
    const pr = st.renderer.getPixelRatio ? st.renderer.getPixelRatio() : 1;
    const lp = [], lc = [];
    const dots = { solid: { p: [], c: [] }, ghost: { p: [], c: [] } };
    for (const p of d.poles) {
        col.set(p.color);
        lp.push(p.x, p.y, 0, p.x, p.y, p.h); lc.push(col.r, col.g, col.b, col.r, col.g, col.b);
        const bk = p.faded ? dots.ghost : dots.solid;
        bk.p.push(p.x, p.y, p.h + 0.4); bk.c.push(col.r, col.g, col.b);
    }
    for (const c of d.cabinets) { col.set(c.color); dots.solid.p.push(c.cx, c.cy, c.zMax + 0.3); dots.solid.c.push(col.r, col.g, col.b); }
    if (lp.length) {
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.Float32BufferAttribute(lp, 3));
        lg.setAttribute('color', new T.Float32BufferAttribute(lc, 3));
        g.add(new T.LineSegments(lg, new T.LineBasicMaterial({ vertexColors: true })));
    }
    for (const [k, bk] of Object.entries(dots)) {
        if (!bk.p.length) continue;
        const pg = new T.BufferGeometry();
        pg.setAttribute('position', new T.Float32BufferAttribute(bk.p, 3));
        pg.setAttribute('color', new T.Float32BufferAttribute(bk.c, 3));
        const pts = new T.Points(pg, new T.PointsMaterial({ size: 9 * pr, sizeAttenuation: false, vertexColors: true,
            map: _v3dDotTexture(T, k === 'ghost'), transparent: true, alphaTest: 0.3, depthWrite: false }));
        pts.renderOrder = 8;
        g.add(pts);
    }

    // Cần đèn
    if (d.arms.length) {
        const ag = new T.BoxGeometry(1, 0.1, 0.1); ag.translate(0.5, 0, 0);
        const im = new T.InstancedMesh(ag, new T.MeshLambertMaterial({ color: 0x64748b }), d.arms.length);
        const dir = new T.Vector3();
        d.arms.forEach((a, i) => {
            dir.set(a.x2 - a.x1, a.y2 - a.y1, a.z2 - a.z1);
            const L = dir.length() || 0.01;
            q.setFromUnitVectors(xAxis, dir.normalize());
            m4.compose(v.set(a.x1, a.y1, a.z1), q, s.set(L, 1, 1));
            im.setMatrixAt(i, m4);
        });
        g.add(im);
    }
    // Đầu đèn (phát sáng nhẹ)
    if (d.heads.length) {
        const hg = new T.BoxGeometry(0.7, 0.32, 0.14);
        const im = new T.InstancedMesh(hg, new T.MeshLambertMaterial({ color: 0xfef3c7, emissive: 0xfbbf24, emissiveIntensity: 0.55 }), d.heads.length);
        d.heads.forEach((h, i) => {
            q.setFromAxisAngle(zAxis, (90 - h.az) * Math.PI / 180);
            m4.compose(v.set(h.x, h.y, h.z - 0.07), q, s.set(1, 1, 1));
            im.setMatrixAt(i, m4);
        });
        g.add(im);
    }
    // Tủ (ngầm: nắp mỏng trên mặt đất)
    if (d.cabinets.length) {
        const cg = new T.BoxGeometry(1, 1, 1); cg.translate(0, 0, 0.5);
        const im = new T.InstancedMesh(cg, new T.MeshLambertMaterial(), d.cabinets.length);
        d.cabinets.forEach((c, i) => {
            q.setFromAxisAngle(zAxis, -c.az * Math.PI / 180);
            m4.compose(v.set(c.cx, c.cy, c.zMin), q, s.set(c.w, c.d, Math.max(0.05, c.zMax - c.zMin)));
            im.setMatrixAt(i, m4);
            im.setColorAt(i, col.set(c.color));
        });
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        g.add(im);
    }
    st.pickCabinets = d.cabinets;

    // Cáp: nổi = nét liền trên cao; ngầm = nét đứt mờ dưới đất, vẽ xuyên mặt đất (depthTest tắt)
    const segs = list => { const a = []; for (const pts of list) for (let i = 1; i < pts.length; i++) a.push(...pts[i - 1], ...pts[i]); return a; };
    if (d.cables.aerial.length) {
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.Float32BufferAttribute(segs(d.cables.aerial), 3));
        g.add(new T.LineSegments(lg, new T.LineBasicMaterial({ color: _v3dCss('--v3d-cable', '#1d4ed8') })));
    }
    if (d.cables.underground.length) {
        const lg = new T.BufferGeometry();
        lg.setAttribute('position', new T.Float32BufferAttribute(segs(d.cables.underground), 3));
        const ln = new T.LineSegments(lg, new T.LineDashedMaterial({ color: _v3dCss('--v3d-cable-ngam', '#dc2626'), dashSize: 1.2, gapSize: 0.9,
            transparent: true, opacity: 0.7, depthTest: false }));
        ln.computeLineDistances();
        ln.renderOrder = 5;
        g.add(ln);
    }

    // Nón sáng giả lập (tuỳ chọn): đỉnh tại đầu đèn, đáy trên mặt đất, cộng màu
    if (st.cones && d.heads.length) {
        const cg = new T.ConeGeometry(1, 1, 18, 1, true);
        cg.rotateX(Math.PI / 2); cg.translate(0, 0, 0.5);           // trục +Y → +Z: đáy z = 0, đỉnh z = 1
        const im = new T.InstancedMesh(cg, new T.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.13,
            depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending }), d.heads.length);
        d.heads.forEach((h, i) => {
            const r = Math.max(2, h.z * 0.75);
            m4.compose(v.set(h.x, h.y, 0), q.identity(), s.set(r, r, h.z));
            im.setMatrixAt(i, m4);
        });
        im.renderOrder = 6;
        g.add(im);
    }

    // Vòng đánh dấu đối tượng đang chọn
    const sel = new T.Mesh(new T.RingGeometry(0.9, 1.3, 32), new T.MeshBasicMaterial({ color: 0xfacc15, side: T.DoubleSide, depthTest: false }));
    sel.visible = false; sel.renderOrder = 10;
    g.add(sel);
    st.selMesh = sel;
    return g;
}

// Hoạ tiết chấm tròn (đặc / rỗng) cho THREE.Points — viền tối để nổi trên mọi nền
const _v3dDotTex = {};
function _v3dDotTexture(T, hollow) {
    const k = hollow ? 'h' : 's';
    if (_v3dDotTex[k]) return _v3dDotTex[k];
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const c = cv.getContext('2d');
    c.beginPath(); c.arc(32, 32, 28, 0, Math.PI * 2);
    c.fillStyle = '#ffffff'; c.fill();
    c.lineWidth = 6; c.strokeStyle = '#1f2937'; c.stroke();
    if (hollow) { c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(32, 32, 13, 0, Math.PI * 2); c.fill(); }
    const t = new T.CanvasTexture(cv);
    _v3dDotTex[k] = t;
    return t;
}

function _v3dRenderLegend(d) {
    const el = document.getElementById('v3dLegendBody');
    if (!el) return;
    const lg = d.legend;
    let h = '<ul>';
    for (const it of lg.items) h += `<li><span class="v3d-sw" style="background:${_v3dEsc(it.color)}"></span>${_v3dEsc(it.label)}<span class="v3d-cnt">${it.count}</span></li>`;
    if (d.cables.aerial.length) h += `<li><span class="v3d-ln"></span>Cáp nổi<span class="v3d-cnt">${d.cables.aerial.length}</span></li>`;
    if (d.cables.underground.length) h += `<li><span class="v3d-ln ngam"></span>Cáp ngầm (dưới đất)<span class="v3d-cnt">${d.cables.underground.length}</span></li>`;
    h += '</ul>';
    if (lg.heightDefault) h += `<div class="v3d-note"><span class="v3d-sw ghost" style="display:inline-block;vertical-align:-2px;background:#94a3b8"></span> Trụ mờ, chấm rỗng = chiều cao <b>giả định</b> theo loại (cột Chiều cao trống): ${lg.heightDefault}/${lg.heightDefault + lg.heightData} trụ.</div>`;
    if (d.stats.buildings || d.stats.roads) h += `<div class="v3d-note">Nền OSM: ${d.stats.roads} đoạn đường · ${d.stats.buildings} nhà (cao = số tầng × 3,2 m; thiếu thì 2 tầng).</div>`;
    el.innerHTML = h;
}

// ── Điều khiển camera: 1 ngón/chuột trái xoay-nghiêng, 2 ngón zoom + kéo, chuột phải/Shift kéo, lăn zoom ──
function _v3dApplyCamera(st) {
    const c = st.cam, a = c.az * Math.PI / 180, t = c.tilt * Math.PI / 180;
    const hd = c.dist * Math.sin(t);
    st.camera.position.set(c.tx - hd * Math.sin(a), c.ty - hd * Math.cos(a), c.tz + c.dist * Math.cos(t));
    st.camera.lookAt(c.tx, c.ty, c.tz);
    const nd = document.getElementById('v3dNeedle');
    if (nd) nd.style.transform = `rotate(${-c.az}deg)`;
}
function _v3dRequestRender() {
    const st = _v3dState;
    if (!st || !st.renderer || st.raf) return;
    st.raf = requestAnimationFrame(() => {
        st.raf = 0;
        if (_v3dState !== st) return;
        if (st.anim) { const more = st.anim(); if (!more) st.anim = null; else _v3dRequestRender(); }
        _v3dApplyCamera(st);
        st.renderer.render(st.scene, st.camera);
    });
}
function _v3dPan(st, dxPx, dyPx) {
    const c = st.cam, h = st.wrap.clientHeight || 1;
    const mpp = 2 * c.dist * Math.tan(st.camera.fov * Math.PI / 360) / h;
    const a = c.az * Math.PI / 180;
    const fx = Math.sin(a), fy = Math.cos(a), rx = Math.cos(a), ry = -Math.sin(a);
    const kf = mpp / Math.max(0.35, Math.cos(c.tilt * Math.PI / 180));
    c.tx += -dxPx * mpp * rx + dyPx * kf * fx;
    c.ty += -dxPx * mpp * ry + dyPx * kf * fy;
}
function _v3dAttachControls(st) {
    const el = st.renderer.domElement;
    const pts = new Map();
    let mode = null, last = null, down = null, pinch = null;
    const clampTilt = v => Math.max(3, Math.min(85, v));
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => {
        el.setPointerCapture && el.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        st.anim = null;
        if (pts.size === 1) {
            mode = (e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey) ? 'pan' : 'rotate';
            last = { x: e.clientX, y: e.clientY };
            down = { x: e.clientX, y: e.clientY, t: Date.now() };
        } else if (pts.size === 2) {
            const [a, b] = [...pts.values()];
            pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, ang: Math.atan2(b.y - a.y, b.x - a.x) };
            mode = 'pinch'; down = null;
        }
    });
    el.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const c = st.cam;
        if (mode === 'pinch' && pts.size >= 2) {
            const [a, b] = [...pts.values()];
            const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, ang = Math.atan2(b.y - a.y, b.x - a.x);
            if (pinch.d > 0 && d > 0) c.dist = Math.max(5, Math.min(20000, c.dist * pinch.d / d));
            _v3dPan(st, mx - pinch.mx, my - pinch.my);
            c.az = (c.az - (ang - pinch.ang) * 180 / Math.PI + 360) % 360;   // xoay 2 ngón
            pinch = { d, mx, my, ang };
        } else if (last) {
            const dx = e.clientX - last.x, dy = e.clientY - last.y;
            if (mode === 'pan') _v3dPan(st, dx, dy);
            else { c.az = (c.az - dx * 0.3 + 360) % 360; c.tilt = clampTilt(c.tilt - dy * 0.25); }
            last = { x: e.clientX, y: e.clientY };
        }
        _v3dRequestRender();
    });
    const up = e => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        if (down && pts.size === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 7 && Date.now() - down.t < 450) _v3dPick(st, e.clientX, e.clientY);
        if (pts.size === 1) { const p = [...pts.values()][0]; mode = 'rotate'; last = { x: p.x, y: p.y }; down = null; }
        if (pts.size === 0) { mode = null; last = null; pinch = null; }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => {
        e.preventDefault();
        st.cam.dist = Math.max(5, Math.min(20000, st.cam.dist * Math.exp(e.deltaY * 0.0012)));
        _v3dRequestRender();
    }, { passive: false });
}

// Chọn đối tượng theo khoảng cách màn hình tới đoạn chân→đỉnh (trụ mảnh, raycast khó trúng bằng ngón tay)
function _v3dPick(st, cx, cy) {
    const T = st.T, rect = st.wrap.getBoundingClientRect();
    const px = cx - rect.left, py = cy - rect.top, W = rect.width, H = rect.height;
    const v = new T.Vector3();
    const toScr = (x, y, z) => { v.set(x, y, z).project(st.camera); return v.z < 1 ? { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H } : null; };
    const segD = (a, b) => {
        if (!a || !b) return Infinity;
        const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L)) : 0;
        return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
    };
    let best = null, bd = 22;
    for (const p of st.pickPoles || []) {
        const d = segD(toScr(p.x, p.y, 0), toScr(p.x, p.y, p.h));
        if (d < bd) { bd = d; best = { item: p, x: p.x, y: p.y }; }
    }
    for (const c of st.pickCabinets || []) {
        const d = segD(toScr(c.cx, c.cy, c.zMin), toScr(c.cx, c.cy, c.zMax));
        if (d < bd) { bd = d; best = { item: c, x: c.cx, y: c.cy }; }
    }
    if (!best) { _v3dHideInfo(); return; }
    _v3dShowInfo(st, best.item);
}
function _v3dShowInfo(st, item) {
    st.selected = item;
    const x = item.cx != null ? item.cx : item.x, y = item.cy != null ? item.cy : item.y;
    if (st.selMesh) { st.selMesh.position.set(x, y, 0.05); st.selMesh.visible = true; }
    const info = _v3dInfo(item);
    const box = document.getElementById('v3dInfo');
    if (box) {
        box.innerHTML = `<button class="x" onclick="_v3dHideInfo()" aria-label="Đóng thẻ">×</button><h4>${_v3dEsc(info.title)}</h4><table>` +
            info.lines.map(l => `<tr><td>${_v3dEsc(l.k)}</td><td>${_v3dEsc(l.v)}</td></tr>`).join('') + '</table>';
        box.hidden = false;
    }
    _v3dRequestRender();
}
function _v3dHideInfo() {
    const st = _v3dState;
    const box = document.getElementById('v3dInfo');
    if (box) box.hidden = true;
    if (st) { st.selected = null; if (st.selMesh) st.selMesh.visible = false; _v3dRequestRender(); }
}

function _v3dNorth() {
    const st = _v3dState;
    if (!st || !st.cam) return;
    const from = st.cam.az, delta = ((0 - from + 540) % 360) - 180, t0 = performance.now();
    st.anim = () => {
        const k = Math.min(1, (performance.now() - t0) / 350);
        st.cam.az = (from + delta * (1 - Math.pow(1 - k, 3)) + 360) % 360;
        return k < 1;
    };
    _v3dRequestRender();
}
function _v3dSetColorMode(mode) {
    const st = _v3dState;
    if (!st) return;
    st.colorMode = mode === 'cabinet' ? 'cabinet' : 'state';
    try { localStorage.setItem('v3d_color', st.colorMode); } catch (e) { /* private mode */ }
    _v3dRebuild(false);
}
function _v3dToggleCones(on) {
    const st = _v3dState;
    if (!st) return;
    st.cones = !!on;
    _v3dRebuild(false);
}

// Nền OSM (đường + nhà) tải SAU khi cảnh đã hiện — lỗi mạng chỉ báo nhẹ, không chặn
async function _v3dLoadOsmAsync(st) {
    const fetcher = typeof _cgFetchOsm === 'function' ? _cgFetchOsm : (typeof _fetchOsmBasemap === 'function' ? _fetchOsmBasemap : null);
    if (!fetcher) return;
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const r of st.lim.rows) {
        const la = p3dNum(r[2]), lo = p3dNum(r[3]);
        if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
        if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
    }
    if (!isFinite(minLat)) return;
    const bbox = { minLat: minLat - 0.001, maxLat: maxLat + 0.001, minLon: minLon - 0.001, maxLon: maxLon + 0.001 };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    st.osmAbort = ctl;
    const timer = setTimeout(() => ctl && ctl.abort(), 30000);
    try {
        _v3dStatus('Đang tải nền đường / nhà OSM…');
        const data = await fetcher(bbox, { roads: true, buildings: true, water: false, admin: false }, ctl ? ctl.signal : undefined, { quiet: true });
        if (_v3dState !== st || !data) return;
        st.osmData = data;
        _v3dRebuild(false);
    } catch (err) {
        if (_v3dState === st) _v3dStatus('Không tải được nền OSM — hiển thị không có đường/nhà', 4000);
        console.warn('[3D] OSM:', err && err.message);
    } finally { clearTimeout(timer); }
}

function closeView3D() {
    const st = _v3dState;
    _v3dState = null;
    if (!st) return;
    st.disposed = true;
    try { st.osmAbort && st.osmAbort.abort(); } catch (e) { /* bỏ qua */ }
    if (st.raf) cancelAnimationFrame(st.raf);
    if (st.onKey) document.removeEventListener('keydown', st.onKey);
    if (st.onResize) window.removeEventListener('resize', st.onResize);
    try {
        if (st.content) _v3dDispose(st.content);
        if (st.renderer) { st.renderer.dispose(); st.renderer.forceContextLoss && st.renderer.forceContextLoss(); }
    } catch (e) { console.warn('[3D] dispose:', e && e.message); }
    if (st.ov && st.ov.parentNode) st.ov.parentNode.removeChild(st.ov);
}
