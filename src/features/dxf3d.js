// Lighting Survey — Mức 1 số hóa 3D: xuất DXF 3D (v222). Thiết kế: docs/design-3d.md
// Hình học lấy từ lõi src/core/pole3d.js (p3dBuildScene). File này chỉ: lọc dòng + chiếu VN-2000 + ghi DXF R12.
// DXF R12 (AC1009) giống file 2D: KHÔNG XDATA/APPID (CLAUDE.md v209). Entity 3D hợp lệ R12:
//   LINE (10/20/30 – 11/21/31) · 3DFACE (4 đỉnh 10..13/20..23/30..33) · POLYLINE 3D (70=8, VERTEX 70=32) · POINT · TEXT.
// Mở được AutoCAD 2021 và nhập DIALux evo (Import → DWG/DXF, đơn vị mét).
// Toạ độ = VN-2000 thật theo kinh tuyến trục + offset đầu ra của modal (không tự xoay).
// Globals: _d3SceneToDxf, _d3RemapOsmLayer, _d3PrepareScene, _generate3dDxf, _cgWant3d, _cgExport3dIfEnabled
// Test: tests/dxf3d-export.test.mjs

        // Layer cố định của file 3D: [tên, màu ACI, linetype]
        const D3_LAYERS = [
            ['0', 7, 'CONTINUOUS'],
            ['3D_TRU', 8, 'CONTINUOUS'],        // trục + thân trụ
            ['3D_CAN_DEN', 2, 'CONTINUOUS'],    // cần đèn + hộp đầu đèn
            ['3D_DEN', 2, 'CONTINUOUS'],        // POINT tại tâm đầu đèn (vị trí bộ đèn cho DIALux)
            ['3D_TU', 5, 'CONTINUOUS'],         // hộp tủ
            ['3D_CAP_NOI', 6, 'CONTINUOUS'],
            ['3D_CAP_NGAM', 1, 'CONTINUOUS'],
            ['3D_TEN_TRU', 3, 'CONTINUOUS'],
            ['3D_DUONG', 7, 'CONTINUOUS'],      // mép đường (z = 0)
            ['3D_DUONG_TIM', 1, 'CENTER'],      // tim đường
            ['3D_DUONG_TEN', 3, 'CONTINUOUS'],  // tên đường
            ['3D_DUONG_KHAC', 8, 'CONTINUOUS'], // lối đi bộ / bãi xe
            ['3D_NEN', 8, 'CONTINUOUS']         // nhà / sông / ranh hành chính
        ];
        const D3_TEXT_H = 0.5;          // chữ tên trụ (m)
        const D3_LAMP = { len: 0.6, wid: 0.3, hgt: 0.12 };   // hộp đầu đèn (m)

        // OSM_* (lớp nền 2D của _drawOsmBasemapInDxf) → lớp 3D
        function _d3RemapOsmLayer(l) {
            if (l === 'OSM_TIM_DUONG') return '3D_DUONG_TIM';
            if (l === 'OSM_TEN_DUONG') return '3D_DUONG_TEN';
            if (l === 'OSM_DUONG_KHAC') return '3D_DUONG_KHAC';
            if (l === 'OSM_MEP_DUONG') return '3D_DUONG';
            return '3D_NEN';
        }

        function _d3Esc(text) {
            let out = '';
            // Xuống dòng / ký tự điều khiển trong ô sheet → khoảng trắng (DXF là cặp dòng mã/giá trị: 1 \n làm vỡ cả file)
            const s = String(text == null ? '' : text).replace(/\s*[\r\n]+\s*/g, ' ').replace(/[\x00-\x1f\x7f]/g, ' ');
            for (let i = 0; i < s.length; i++) {
                const c = s.charCodeAt(i);
                out += c < 128 ? s[i] : '\\U+' + c.toString(16).toUpperCase().padStart(4, '0');
            }
            return out;
        }

        // Ghi DXF từ cảnh p3dBuildScene. opts: { extra: [cặp mã/giá trị đã có layer 3D] (nền đường), textHeight }
        function _d3SceneToDxf(scene, opts) {
            opts = opts || {};
            const F = v => Number(v).toFixed(4);
            const L = [];
            const push = (...a) => { for (const v of a) L.push(String(v)); };
            const ext = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
            const grow = (x, y, z) => {
                if (x < ext.minX) ext.minX = x; if (x > ext.maxX) ext.maxX = x;
                if (y < ext.minY) ext.minY = y; if (y > ext.maxY) ext.maxY = y;
                if (z < ext.minZ) ext.minZ = z; if (z > ext.maxZ) ext.maxZ = z;
            };
            const E = [];
            const e = (...a) => { for (const v of a) E.push(String(v)); };
            const line = (a, b, layer) => {
                grow(a[0], a[1], a[2]); grow(b[0], b[1], b[2]);
                e('0', 'LINE', '8', layer, '10', F(a[0]), '20', F(a[1]), '30', F(a[2]), '11', F(b[0]), '21', F(b[1]), '31', F(b[2]));
            };
            const face = (p, layer) => {
                p.forEach(q => grow(q[0], q[1], q[2]));
                e('0', '3DFACE', '8', layer);
                p.forEach((q, i) => e(String(10 + i), F(q[0]), String(20 + i), F(q[1]), String(30 + i), F(q[2])));
            };
            // Hộp 8 đỉnh: 0..3 đáy, 4..7 nóc (cùng thứ tự vòng) → 6 mặt 3DFACE
            const box = (c, layer) => {
                [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
                    .forEach(ix => face(ix.map(i => c[i]), layer));
            };
            // Hộp theo tâm đáy (cx,cy), trục dọc azimuth az: dài len (theo az) × rộng wid, z0 → z1
            const orientedBox = (cx, cy, az, len, wid, z0, z1) => {
                const r = az * Math.PI / 180, ux = Math.sin(r), uy = Math.cos(r), vx = uy, vy = -ux;
                const ft = [[-len / 2, -wid / 2], [len / 2, -wid / 2], [len / 2, wid / 2], [-len / 2, wid / 2]]
                    .map(([a, b]) => [cx + a * ux + b * vx, cy + a * uy + b * vy]);
                return ft.map(([x, y]) => [x, y, z0]).concat(ft.map(([x, y]) => [x, y, z1]));
            };
            const text = (x, y, z, h, s, layer) => {
                grow(x, y, z);
                e('0', 'TEXT', '8', layer, '10', F(x), '20', F(y), '30', F(z), '40', F(h), '1', _d3Esc(s));
            };
            const th = opts.textHeight || D3_TEXT_H;

            for (const o of scene.objects || []) {
                const b = o.base;
                if (o.kind === 'cabinet') {
                    box(o.box.corners, '3D_TU');
                    if (o.name) text(b.x + o.box.width / 2 + 0.2, b.y, Math.max(0, o.box.zMax) + 0.3, th, o.name, '3D_TEN_TRU');
                    continue;
                }
                // Trụ: trục + thân hộp vuông (4 mặt bên + nắp)
                line([b.x, b.y, 0], [b.x, b.y, o.height], '3D_TRU');
                const s = orientedBox(b.x, b.y, o.heading, o.shaftWidth, o.shaftWidth, 0, o.height);
                [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]].forEach(ix => face(ix.map(i => s[i]), '3D_TRU'));
                // Cần + đầu đèn
                for (const a of o.arms) {
                    line([a.start.x, a.start.y, a.start.z], [a.head.x, a.head.y, a.head.z], '3D_CAN_DEN');
                    box(orientedBox(a.head.x, a.head.y, a.azimuth, D3_LAMP.len, D3_LAMP.wid, a.head.z - D3_LAMP.hgt, a.head.z), '3D_CAN_DEN');
                    grow(a.head.x, a.head.y, a.head.z);
                    e('0', 'POINT', '8', '3D_DEN', '10', F(a.head.x), '20', F(a.head.y), '30', F(a.head.z));
                }
                if (o.name) text(b.x + 0.3, b.y + 0.3, o.height + 0.5, th, o.name, '3D_TEN_TRU');
            }
            for (const c of scene.cables || []) {
                const layer = c.type === 'ngam' ? '3D_CAP_NGAM' : '3D_CAP_NOI';
                e('0', 'POLYLINE', '8', layer, '66', '1', '10', '0.0', '20', '0.0', '30', '0.0', '70', '8');
                for (const p of c.points) {
                    grow(p[0], p[1], p[2]);
                    e('0', 'VERTEX', '8', layer, '10', F(p[0]), '20', F(p[1]), '30', F(p[2]), '70', '32');
                }
                e('0', 'SEQEND', '8', layer);
            }
            const extra = opts.extra || [];

            if (!isFinite(ext.minX)) { ext.minX = ext.minY = ext.minZ = 0; ext.maxX = ext.maxY = ext.maxZ = 0; }
            push('0', 'SECTION', '2', 'HEADER',
                 '9', '$ACADVER', '1', 'AC1009',
                 '9', '$INSBASE', '10', '0.0', '20', '0.0', '30', '0.0',
                 '9', '$EXTMIN', '10', F(ext.minX), '20', F(ext.minY), '30', F(ext.minZ),
                 '9', '$EXTMAX', '10', F(ext.maxX), '20', F(ext.maxY), '30', F(ext.maxZ),
                 '0', 'ENDSEC');
            push('0', 'SECTION', '2', 'TABLES');
            push('0', 'TABLE', '2', 'LTYPE', '70', '2');
            push('0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0');
            push('0', 'LTYPE', '2', 'CENTER', '70', '0', '3', 'Center ____ _ ____ _ ____', '72', '65', '73', '4', '40', '20.0',
                 '49', '12.5', '49', '-2.5', '49', '2.5', '49', '-2.5');
            push('0', 'ENDTAB');
            push('0', 'TABLE', '2', 'LAYER', '70', String(D3_LAYERS.length));
            for (const [nm, col, lt] of D3_LAYERS) push('0', 'LAYER', '2', nm, '70', '0', '62', String(col), '6', lt);
            push('0', 'ENDTAB');
            push('0', 'TABLE', '2', 'STYLE', '70', '1');
            push('0', 'STYLE', '2', 'STANDARD', '70', '0', '40', '0', '41', '1', '50', '0', '71', '0', '42', '2.5', '3', 'times.ttf', '4', '');
            push('0', 'ENDTAB');
            push('0', 'ENDSEC');
            push('0', 'SECTION', '2', 'ENTITIES');
            L.push(...E, ...extra.map(String));
            push('0', 'ENDSEC', '0', 'EOF');
            return L.join('\r\n');
        }

        // Sinh DXF 3D từ loadedData theo cùng opts của modal Xuất CAD (filters, outputOffset, cm, osmOptions,
        // orientByRoad, scale, signal). opts._osmPrefetch ({data, err} | null): dữ liệu OSM đã tải — có thì KHÔNG tải lại.
        // Lọc dòng + chiếu VN-2000 (+ offset) + OSM → cảnh lõi. Dùng chung cho DXF 3D (mức 1) và bản sao số (mức 3).
        // Trả { scene, osmData, cm, k0, dE, dN, project }.
        async function _d3PrepareScene(opts) {
            opts = opts || {};
            const filters = opts.filters || {};
            const rows = _filterRowsForCadExport(filters).filter(_cgHasCoord);
            if (rows.length === 0) throw new Error('Bộ lọc không có marker nào có toạ độ để xuất 3D');
            const cm = opts.cm || 105.75;
            const k0 = Math.abs(cm - 105.0) < 0.01 ? 0.9996 : 0.9999;   // khớp _generateCadDrawing
            const dE = (opts.outputOffset && opts.outputOffset.dE) || 0;
            const dN = (opts.outputOffset && opts.outputOffset.dN) || 0;
            const project = (lat, lon) => { const v = convertLatLonToVn2000(lat, lon, cm, k0); return { x: v.x + dE, y: v.y + dN }; };

            // Nền OSM: tái dùng dữ liệu đã tải (prefetch) → không thì tải 1 lần qua _cgFetchOsm (có cache bộ nhớ)
            let osmData = null;
            if (opts._osmPrefetch !== undefined) {
                osmData = opts._osmPrefetch && opts._osmPrefetch.data || null;
            } else if ((opts.osmOptions || opts.orientByRoad) && typeof _cgFetchOsm === 'function') {
                const bbox = _cgOsmBboxForFilters(filters);
                if (bbox) {
                    try { osmData = await _cgFetchOsm(bbox, _cgOsmFetchOpts(opts.osmOptions, opts.orientByRoad), opts.signal); }
                    catch (err) { console.warn('[3D] OSM lỗi — xuất không nền đường:', err && err.message); }
                }
            }

            const segs = osmData ? p3dRoadSegments(osmData.roads, project) : [];
            const roadIndex = segs.length ? p3dBuildRoadIndex(segs, 50) : null;
            const idx = (typeof _rowIndex === 'function') ? _rowIndex((loadedData || []).slice(1), rows) : null;
            const scene = p3dBuildScene(rows, {
                project, roadIndex,
                resolveParent: idx ? (r => _resolveParent(r, idx)) : undefined
            });
            return { scene, osmData, cm, k0, dE, dN, project };
        }

        async function _generate3dDxf(opts) {
            opts = opts || {};
            const { scene, osmData, cm, k0, dE, dN } = await _d3PrepareScene(opts);

            // Nền đường z = 0: vẽ bằng chính _drawOsmBasemapInDxf (tim/mép/bo góc/tên) rồi đổi lớp OSM_* → 3D_*
            const extra = [];
            const oo = opts.osmOptions;
            if (osmData && oo && typeof _drawOsmBasemapInDxf === 'function') {
                let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                for (const o of scene.objects) {
                    minX = Math.min(minX, o.base.x); maxX = Math.max(maxX, o.base.x);
                    minY = Math.min(minY, o.base.y); maxY = Math.max(maxY, o.base.y);
                }
                const PAD = 100;
                const buf = [];
                try {
                    _drawOsmBasemapInDxf((...a) => { for (const v of a) buf.push(String(v)); }, osmData, cm, dE, dN,
                        { minX: minX - PAD, minY: minY - PAD, maxX: maxX + PAD, maxY: maxY + PAD }, k0,
                        { center: oo.roadCenter !== false, edge: !!oo.roadEdge, name: !!oo.roadName, other: !!oo.roadOther,
                          widths: oo.roadWidths, radii: oo.cornerRadii, textHeight: 3 * (opts.scale || 1000) / 1000 });
                    for (let i = 0; i + 1 < buf.length; i += 2) if (buf[i] === '8') buf[i + 1] = _d3RemapOsmLayer(buf[i + 1]);
                    extra.push(...buf);
                } catch (err) { console.warn('[3D] Vẽ nền OSM lỗi:', err && err.message); }
            }
            return _d3SceneToDxf(scene, { extra });
        }

        // ── Nối vào modal Xuất CAD ──
        function _cgWant3d() {
            const cb = typeof document !== 'undefined' && document.getElementById('cgExport3d');
            return !!(cb && cb.checked === true);
        }
        // Gọi sau khi xuất DXF 2D thành công. Lỗi 3D không làm hỏng file 2D đã tải xuống.
        async function _cgExport3dIfEnabled(opts, baseName, osmPrefetch) {
            if (!_cgWant3d()) return;
            try {
                if (typeof displayInfo === 'function') displayInfo('🧊 Đang tạo DXF 3D...');
                const o = Object.assign({}, opts);
                o._osmPrefetch = osmPrefetch !== undefined ? osmPrefetch
                    : (typeof _cgPrefetchOsm === 'function' ? await _cgPrefetchOsm(opts) : null);
                const dxf = await _generate3dDxf(o);
                _saveBlob(new Blob([dxf], { type: 'application/dxf' }), baseName + '-3D.dxf');
                if (typeof displayInfo === 'function') displayInfo('✅ Đã xuất thêm DXF 3D: ' + baseName + '-3D.dxf');
            } catch (err) {
                console.error('[3D] Export error:', err);
                if (typeof displayError === 'function') displayError('Lỗi xuất DXF 3D: ' + err.message);
            }
        }
