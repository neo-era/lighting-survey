# Số hóa 3D hệ thống chiếu sáng (v222)

Ba mức:

| Mức | Nội dung | File | Trạng thái |
|---|---|---|---|
| Lõi | Hình học trụ/tủ/cần/cáp từ dữ liệu khảo sát — hàm thuần | `src/core/pole3d.js` | ✅ v222 |
| 1 | Xuất DXF 3D (AutoCAD 2021, DIALux evo) | `src/features/dxf3d.js` | ✅ v222 |
| 2 | Xem 3D trong app | — | chưa làm, dùng lõi |
| 3 | Bản sao số glTF (.glb) + IFC4 (.ifc) | `src/features/twin3d.js` | ✅ |

Test: `tests/pole3d.test.mjs` (lõi, trích khối `// @@POLE3D_START … // @@POLE3D_END` bằng `tools/app-source.cjs`),
`tests/dxf3d-export.test.mjs` (DXF 3D qua `loadAppSandbox()`), `tests/twin3d.test.mjs` (glTF/IFC: khối `@@TWIN3D` + sandbox).

## 1. Hệ trục, đơn vị, quy ước

- **Đơn vị**: mét.
- **Hệ trục**: x = Đông, y = Bắc, z = lên; mặt đất **z = 0**. Hệ tay phải.
- **Phép chiếu** do người gọi truyền vào: `project(lat, lon) → {x, y}`.
  - DXF 3D: VN-2000 theo kinh tuyến trục của modal (k0 = 0,9996 khi KTT 105°, còn lại 0,9999 — giống bản 2D) **cộng** offset đầu ra (dE, dN).
  - Mức 2/3 có thể dùng `p3dLocalProjector(lat0, lon0)` (mặt phẳng tiếp xúc, đủ chính xác vài km).
- **Hướng (azimuth)**: độ, **0 = Bắc, 90 = Đông, tăng theo chiều kim đồng hồ** nhìn từ trên xuống.
  Vector đơn vị của azimuth `a` = `(sin a, cos a)` trong (x, y).
  ⚠ Khác góc INSERT của CAD 2D (`_rlRotation`: độ, ngược chiều kim, 0 = Đông). Đổi: `rotCad = 90 − az`.
- **glTF (mức 3)** dùng Y lên: `(x, y, z)_lõi → (x, z, −y)_glTF`. Nên trừ một gốc (vd tâm cảnh) trước khi ghi float32.

## 2. API lõi (`src/core/pole3d.js`)

Classic script, mọi hàm là toàn cục. Không dùng DOM/Leaflet/biến của app.

### `P3D_DEFAULTS` — hằng số giả định (chỉnh 1 chỗ)

| Khoá | Giá trị | Ý nghĩa |
|---|---|---|
| `poleHeight` | `{1: 8, 2: 4, 3: 8.5, 4: 12}` | Chiều cao trụ (m) khi cột [27] trống: STK 8 · trang trí 4 · HTLT 8,5 · TTLT 12 |
| `poleHeightMin/Max` | 2 / 40 | Cột [27] ngoài khoảng → coi như trống |
| `armReach` | `{1: 1.5, 2: 0.5, 3: 1.2, 4: 2.0}` | Độ vươn ngang của cần (m) |
| `armTilt` | `{1: 15, 2: 0, 3: 15, 4: 15}` | Góc ngẩng cần (độ, so với phương ngang) |
| `armReachMin/Max` | 0,2 / 5 | Độ vươn đọc từ "Loại cần" [9] (vd `L=1,5m`) phải trong khoảng |
| `shaftWidth` | `{1: .2, 2: .15, 3: .3, 4: .35}` | Cạnh thân trụ hộp vuông (m), chỉ để hiển thị |
| `cabinet` | `5: 0,8×0,5×1,4` · `6: 1,0×0,8×1,0` | Tủ rộng × sâu × cao (m) |
| `cableAerialDrop` | 0,5 | Cáp nổi treo thấp hơn đỉnh trụ (m) |
| `cableUndergroundZ` | −0,7 | Cao độ cáp ngầm (m) |
| `roadMaxDist` | 30 | Trụ cách đường > 30 m → không dùng đường |
| `roadOnAxis` | 0,3 | Trụ cách tim < 0,3 m → cần vuông góc trục đường |
| `defaultHeading` | 0 | Không có đường / trụ cha → quay về Bắc |

Mọi hàm nhận `defaults` (một phần của bảng trên) để ghi đè từng giá trị mà không sửa hằng số.

### Hàm

```js
p3dNum(v) → number|NaN                       // "10,75" → 10.75; rỗng → NaN
p3dPoleHeight(row, defaults?) → { height, heightSource: 'data'|'default' }
p3dLocalProjector(lat0, lon0) → (lat, lon) => {x, y}
p3dArmAzimuths(n, heading) → number[]        // 1:[h] 2:[h,h+180] 3:+h+90 4:+h+270 (giống icon app / block CAD)
p3dPoleModel(row, { project, heading?, headingSource?, defaults? }) → Model | null   // null = thiếu toạ độ
p3dIsDrivable(tags) → bool                   // cùng quy tắc _rlIsDrivable
p3dRoadSegments(roads, project) → [{x1,y1,x2,y2}]   // roads = osmData.roads ({tags, coords:[[lon,lat]…]})
p3dBuildRoadIndex(segs, cell = 50) → index
p3dNearestRoad(x, y, index, maxDist) → { dist, qx, qy, axisAz } | null
p3dHeadingFromRoad(x, y, index|null, { parent?: {x,y}, maxDist?, defaults? })
    → { heading, source: 'road'|'parent'|'default', dist, roadAxis }
p3dCableModel(child, parent, type 'noi'|'ngam', defaults?) → { type, from, to, points:[[x,y,z]…], length } | null
p3dBuildScene(rows, { project, roadIndex?, resolveParent?(row)→row|null, defaults?, maxRoadDist? })
    → { objects: Model[], cables: Cable[], stats }
```

**Hướng cần** (`p3dHeadingFromRoad`):
1. `road` — có đoạn đường xe chạy trong `roadMaxDist`: cần quay về chân vuông góc trên đường; trụ nằm trên tim (< 0,3 m, dải phân cách) → vuông góc trục đường.
2. `parent` — không có đường nhưng có trụ cha: vuông góc tuyến cáp (tuyến cáp xem như song song đường).
3. `default` — 0° (Bắc).

**Model trụ** (`kind: 'pole'`), ví dụ STK 8 m, 1 bóng, quay Đông (heading 90):

```js
{ kind: 'pole', type: 1, id: 'P1', name: 'DB-1', cabinetName: 'TỦ-ĐỨC-BÀ',
  base: { x: 603981.9, y: 1192036.5, z: 0 }, top: { x: …, y: …, z: 8 }, lat, lon,
  height: 8, heightSource: 'default', heading: 90, headingSource: 'road',
  shaftWidth: 0.2, lampCount: 1,
  arms: [{ azimuth: 90, reach: 1.5, reachSource: 'default', tilt: 15,
           start: { x, y, z: 8 }, head: { x: x + 1.5, y, z: 8.402 } }],
  lampType: 'LED', power: '100W', armType: '', state: 'moi_led', cableType: 'noi', accuracy: 0.018, row }
```
Đầu đèn: `head = đỉnh + reach·(sin az, cos az, tan tilt)` — cần gắn ở đỉnh trụ, nên cao độ đèn = chiều cao trụ + reach·tan(tilt).

**Model tủ** (`kind: 'cabinet'`, loại 5/6): `arms: []`, `box: { cx, cy, width, depth, zMin, zMax, azimuth, corners: [8 × [x,y,z]] }`
(corners 0..3 đáy, 4..7 nóc, cùng thứ tự vòng; mặt rộng quay theo heading). Tủ nổi `zMin = 0`; tủ ngầm `zMax = 0`.

**Cáp** (con → cha, theo [14] của con; loại theo [22] của con, trống = nổi):
- nổi: 2 điểm, z = chiều cao trụ − 0,5 (tủ nổi: nóc tủ; tủ ngầm: 0);
- ngầm: 4 điểm `[chân con z0] → [con −0,7] → [cha −0,7] → [chân cha z0]` (ống lên tại 2 chân).
- `length` = khoảng cách ngang chân–chân.

**stats** của cảnh: `objects, poles, cabinets, cables, skippedNoCoord, heightData, heightDefault, headingRoad, headingParent, headingDefault, cableNoParent`.

## 3. Mức 1 — DXF 3D (`src/features/dxf3d.js`)

UI: modal Xuất CAD → ô **🧊 Xuất 3D** (`#cgExport3d`, mặc định tắt, nhớ `localStorage.cg_export_3d`).
Khi bật, mỗi lần xuất DXF (1 tờ / nhiều tờ / "cả 2") tải thêm `<tên>-3D.dxf` (`_cgExport3dIfEnabled`).
Lỗi 3D chỉ báo lỗi, không ảnh hưởng file 2D. Chỉ áp cho bản vẽ mặt bằng (không cho sơ đồ nguyên lý / bình đồ tổng thể).

`_generate3dDxf(opts)` — opts giống `_generateCadDrawing` (filters, outputOffset, cm, osmOptions, orientByRoad, scale, signal)
+ `_osmPrefetch` ({data, err} | null): có thì **không tải lại**. Đường xuất 1 tờ khi bật 3D tải OSM 1 lần (`_cgPrefetchOsm`) dùng chung cho 2D và 3D.

| Layer | Entity | Nội dung |
|---|---|---|
| `3D_TRU` | LINE (trục 0 → cao) + 5 × 3DFACE | thân trụ hộp vuông |
| `3D_CAN_DEN` | LINE + 6 × 3DFACE / cần | cần + hộp đầu đèn 0,6 × 0,3 × 0,12 |
| `3D_DEN` | POINT | tâm đầu đèn (vị trí bộ đèn — dùng đặt đèn trong DIALux) |
| `3D_TU` | 6 × 3DFACE | hộp tủ |
| `3D_CAP_NOI` / `3D_CAP_NGAM` | POLYLINE 3D (70=8, VERTEX 70=32) | cáp |
| `3D_TEN_TRU` | TEXT (cao 0,5 m, trên đỉnh trụ) | tên trụ/tủ |
| `3D_DUONG` / `_TIM` / `_TEN` / `_KHAC` | POLYLINE 2D, ARC, TEXT ở z = 0 | nền đường OSM (vẽ bằng `_drawOsmBasemapInDxf` rồi đổi lớp `OSM_*` → `3D_*`) |
| `3D_NEN` | LINE z = 0 | nhà / sông / ranh hành chính nếu bật |

Định dạng: R12 (AC1009), HEADER có `$ACADVER`, `$INSBASE`, `$EXTMIN/$EXTMAX` (gồm z). STYLE STANDARD = times.ttf,
tiếng Việt mã hoá `\U+XXXX`. **Không** XDATA/APPID (xem CLAUDE.md v209). Đã soát `ezdxf.recover` + `audit`: 0 lỗi.

## 4. Mức 3 — Bản sao số glTF / IFC (`src/features/twin3d.js`)

UI: modal Xuất CAD, ngay dưới ô 🧊 Xuất 3D → **🧊 Bản sao số: [GLB] [IFC]** (`_cgExportTwin('glb'|'ifc')`).
Đặt ở modal CAD (không ở ☰ panel) vì dùng chung bộ lọc 4 chiều, kinh tuyến trục, offset đầu ra và tuỳ chọn OSM
(hướng cần theo đường) — y như DXF 3D. Cổng quyền `_authExportGate('twin_glb'|'twin_ifc', n)`.
Luồng: `_cgTwinOpts()` → `_cgPrefetchOsm` (1 lần, có cache) → `_generateTwin(fmt, opts)` → `_d3PrepareScene` (dxf3d.js) → `twinGlb` / `twinIfc` → `_saveBlob`.
Tên file `ban-sao-so-<sheet>-<stamp>.glb|.ifc`. Không thư viện, không dịch vụ ngoài.

### Gốc toạ độ & định vị
- `twinOrigin(scene)` = tâm khung bao chân trụ/tủ, **làm tròn mét** (hệ VN-2000 + offset đầu ra). Toạ độ trong file = toạ độ − gốc
  (float32 glTF giữ được ~mm trong vài km).
- Lat/lon của gốc = `convertVn2000ToLatLon(gốc − (dE, dN), KTT, k0)`.

### Thuộc tính chung — `twinProps(o)` (36 trường)
`idTru, tenTru, loai, loaiTen, tuDieuKhien, loaiTru, loaiCan, loaiDen, congSuat, soLuongDen (dữ liệu), soBong (mô hình), maPE, duong,
phuongXa, soNha, phase, chieuCao, heightSource, loaiCap, cableSpec, trangThai, trangThaiTen, markerGoc, khoangCach, lat, lon, vn2000X, vn2000Y,
accuracy, gpsMode, capNhat, hinhAnh (row[12]), ghiChu, nguoiKS, huong, huongNguon`. Mỗi trường có `kind` (label/text/real/int/length) để ra kiểu IFC.
Cáp: `tu, den, loaiCap, cableSpec, chieuDaiNgang, khoangCach, tuDieuKhien`.

### glTF 2.0 (.glb) — `twinGlb(scene, meta)` → `Uint8Array`
- Header 12 byte + chunk JSON (đệm space) + chunk BIN (đệm 0), mọi khúc căn 4 byte. UTF-8 tự mã hoá (không cần TextEncoder).
- Hệ trục: lõi `(x, y, z)` → glTF `(x, z, −y)` (X Đông, Y lên, Z Nam) — phép quay thật (det = +1) nên chiều tam giác giữ nguyên.
- Cây node: `Trụ và tủ` (mỗi trụ/tủ 1 node: `name` = tên trụ, `translation` = chân − gốc, `extras` = `{doiTuong:'tru'|'tu', …twinProps}`)
  + `Cáp` (mỗi cáp 1 node, `extras.doiTuong = 'cap'`).
- Lưới: thân trụ trụ tròn 12 cạnh (đường kính `shaftWidth`), cần = dầm vuông 0,06 m, đầu đèn hộp 0,6 × 0,3 × 0,12 (vật liệu "Bộ đèn" phát sáng),
  tủ = hộp `box.corners`, cáp = dầm vuông 0,04 m theo polyline lõi. Pháp tuyến phẳng theo mặt, chỉ số uint32.
- Vật liệu theo trạng thái `twinStateClass(row[29])`: Hiện hữu (xám) · Thu hồi (đỏ) · Thu hồi cần/UDC (lam) · Lắp mới (xanh lá) · Thay đèn (xanh dương) · Tháo lắp lại (cam).
- `asset.extras`: `origin {vn2000X, vn2000Y, lat, lon, elevation}`, `crs {name, projection, cm, k0, dE, dN, note}`, `axes`, `units`, `counts`.
- 3 bufferView (position/normal có `byteStride` 12 vì nhiều accessor dùng chung; index không stride).

### IFC4 ADD2 TC1 (.ifc) — `twinIfc(scene, meta)` → chuỗi STEP

| Đối tượng | Lớp IFC4 | Hình học | Lý do |
|---|---|---|---|
| Dự án | `IfcProject` | — | đơn vị SI: m, m², m³, rad |
| Khu vực | `IfcSite` (RefLatitude/RefLongitude = gốc, RefElevation 0) | — | IFC4 chưa có `IfcRoad`/`IfcFacility` (IFC4.3) → Site chứa thẳng phần tử, không cần IfcBuilding |
| Trụ | `IfcMember` `.POST.` | `IfcExtrudedAreaSolid` + `IfcCircleProfileDef` | trụ đèn là cột đứng tự do, không phải cột chịu lực công trình (`IfcColumn`); `POST` là kiểu "cột đứng" chuẩn của IfcMember |
| Cần đèn | `IfcMember` `.USERDEFINED.` ObjectType `CAN_DEN` | rectangle 0,06 đùn theo trục cần | đặt trong trụ bằng `IfcRelAggregates` |
| Bộ đèn | `IfcLightFixture` `.DIRECTIONSOURCE.` | rectangle 0,6 × 0,3, dày 0,12, nóc ở đầu cần | đèn đường chiếu có hướng |
| Tủ | `IfcElectricDistributionBoard` `.DISTRIBUTIONBOARD.` | rectangle rộng × sâu đùn theo cao (tủ ngầm z âm) | lớp tủ điện của IFC4 |
| Cáp | `IfcCableSegment` `.CABLESEGMENT.` | Axis `IfcPolyline` 3D (`Curve3D`) + Body `IfcSweptDiskSolid` r = 0,02 (`AdvancedSweptSolid`) | cáp ngầm đi z −0,7 có 2 ống lên |
| Mạch theo tủ | `IfcDistributionCircuit` `.LIGHTING.` | — | `IfcRelAssignsToGroup` gom tủ + trụ + cáp có [7] = tên tủ; `IfcRelServicesBuildings` → Site |

- Định vị: `IfcProjectedCRS` (Name `VN-2000 / TM KTT 105°45'`, Description ghi KTT/k0/E0 và offset dE/dN nếu có, GeodeticDatum `VN-2000`,
  MapProjection `Transverse Mercator`, MapUnit mét) + `IfcMapConversion` (Eastings/Northings = gốc, OrthogonalHeight 0, trục X không xoay, Scale bỏ trống = 1).
- Thuộc tính: `IfcPropertySet` **`LS_LightingSurvey`** (tiền tố `Pset_` dành cho bộ thuộc tính chuẩn buildingSMART) qua `IfcRelDefinesByProperties`;
  ô trống → `NominalValue = $`; chuỗi dài (ảnh, ghi chú) `IfcText`, còn lại `IfcLabel` (≤ 255 ký tự), số `IfcReal`/`IfcInteger`/`IfcLengthMeasure`.
- Chuỗi STEP: `'` → `''`, `\` → `\\`, ngoài ASCII → `\X2\hhhh\X0\` — file thuần ASCII.
- **GlobalId tất định**: `twinGuid(khoá)` = băm 128 bit (cyrb128, gắn bit version 8/variant RFC 4122) → nén 22 ký tự như `ifcopenshell.guid.compress`.
  Khoá: `obj:<ID>/pole|cabinet|arm/i|lamp/i|pset|agg`, cáp `cable:<khoá con>><khoá cha>`, dự án/site/mạch theo `projectKey = lighting-survey:<sheet>`.
  Thiếu ID → `obj:<tên>@<lat,lon>`; ID trùng → `#2`, `#3` theo thứ tự gặp. Xuất lại (đổi thứ tự dòng, giờ) → GUID không đổi.
- Header: `FILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1')`, `FILE_SCHEMA(('IFC4'))`. Không có OwnerHistory (tuỳ chọn ở IFC4).

### Kiểm chứng (12/2026, dữ liệu giả lập 6 trụ + 2 tủ + 6 cáp)
- `gltf-validator` 2.0.0-dev.3.10: 0 lỗi / 0 cảnh báo / 0 info / 0 hint.
- `ifcopenshell` 0.9.0: `validate(express_rules=True)` không có lỗi; đọc lại Pset của trụ đủ 36 trường; `ifcopenshell.geom` dựng được 28/28 sản phẩm có hình học.

### Giới hạn mức 3
- Hình học giản lược (cùng giả định của lõi); chưa có nền đường/địa hình trong glTF/IFC (OSM chỉ dùng để xoay cần).
- Chưa thử mở bằng Revit/Navisworks/BIMcollab/QGIS trên máy người dùng; GLB chỉ kiểm bằng validator (chưa xem trực quan trong trình xem).
- Không có `IfcLightFixtureType`/phân bố quang (IES/LDT) — cần thêm nếu dùng tính toán chiếu sáng.
- IFC4 không có cấu trúc không gian hạ tầng (IfcRoad/IfcFacility của IFC4.3); quan hệ điện chỉ ở mức nhóm (mạch theo tủ), chưa có `IfcDistributionPort`/`IfcRelConnectsPorts`.
- Bảng trạng thái `TWIN_STATE_LABEL` chép từ ô chọn trong index.html — thêm trạng thái mới phải thêm ở đây (thiếu thì hiện mã thô).

## 5. Giới hạn đã biết (mức 1)

- Chiều cao, độ vươn, góc ngẩng, kích thước tủ phần lớn là **giả định** (cột [27] thường trống) — `heightSource`/`reachSource` cho biết nguồn.
- Cáp chỉ vẽ khi **cả cha lẫn con** nằm trong bộ lọc và có toạ độ; cha ngoài bộ lọc → bỏ (đếm `cableNoParent`).
- Cáp nổi là đoạn thẳng (không mô phỏng độ võng); cáp ngầm không đi theo hành lang đường.
- Trụ chung 1 kiểu hình học theo loại; chưa phân biệt cần đơn/kép/cần cong, đèn treo tường, trụ có tủ.
- Địa hình phẳng (z = 0 mọi nơi) — không có cao độ mặt đất thật.
- DXF 3D không tự xoay (toạ độ VN-2000 thật), không chia tờ, không khung tên; batch "📦 N tủ" chưa xuất 3D.
- Toạ độ VN-2000 lớn (~600 000 / 1 190 000 m): DIALux evo có thể cảnh báo xa gốc — khi nhập nên chọn "dời về gốc"
  (hoặc đặt offset đầu ra trong modal). Khi nhập DIALux chọn đơn vị **mét**.
- `3D_DEN` là điểm, không phải bộ đèn photometric: trong DIALux phải đặt bộ đèn (IES/LDT) tại các điểm này.
