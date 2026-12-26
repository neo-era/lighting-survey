# Lighting Survey — CLAUDE.md

## Tổng quan dự án
PWA khảo sát hệ thống chiếu sáng công cộng. Single-page app + GAS backend.
- Repo: `neo-era/lighting-survey` — deploy tại `https://neo-era.github.io/lighting-survey/`
- Tác giả: Mai Vũ Lâm — maivulam2020@gmail.com

## Cấu trúc file

```
index.html          ← app chính (HTML + CSS + phần lớn JS)
src/core/*.js       ← hàm thuần dùng chung (text, utils, vn2000, dxf-utils, cad-drawing, mst, pole3d)
src/features/*.js   ← tính năng tách khỏi index.html:
                      đợt 1 (v173, nạp trước script chính): cable-check.js (Kiểm tra sơ đồ cáp), align-route.js (Căn thẳng tuyến UI)
                      đợt 2 (v174, ngắt script tại chỗ): cad-export.js (Xuất CAD — gồm @@ROADLAMP, @@ROADALIGN), osm.js (Overpass + @@OSMROAD)
tools/app-source.cjs ← index.html + src/*.js theo thứ tự nạp — test trích hàm/mốc @@ dùng hàm này
gas-khaosat.js      ← dán vào Google Apps Script, deploy Web App
manifest.json       ← PWA manifest (start_url, icons, theme_color)
sw.js               ← Service Worker (cache offline, map tiles)
huongdan.html       ← trang hướng dẫn sử dụng (tiếng Việt)
images/             ← icon PWA + ảnh khảo sát upload từ GAS
data/               ← file Excel backup (khaosat.xlsx)
```

## Kiến trúc & luồng dữ liệu

```
[Người dùng nhập marker]
        ↓
[index.html — saveMarkerPopup()]
        ↓ POST action=full_update
[GAS Web App — doPost()]
        ↓
[Google Sheet: DanhSachTru]
        ↓ (publish CSV)
[KHAOSAT_CSV_URL] ← loadFromCSV() đọc khi load app

[Nút GitHub] → tải CSV → tạo Excel → POST action=upload_to_github → GAS → GitHub API
[Ảnh]        → POST action=upload_image → GAS → GitHub API → images/<name>.jpg
```

## Cấu hình trong index.html

```javascript
const KHAOSAT_GAS_URL = '...';   // URL Web App đã deploy (doPost endpoint)
const KHAOSAT_CSV_URL = '...';   // URL publish CSV của Google Sheet (DanhSachTru)
```

## Cấu trúc cột Google Sheet (DanhSachTru) — 25 cột

| Index | Tên cột            | Key payload JS  | Ghi chú                        |
|-------|--------------------|-----------------|--------------------------------|
| [0]   | ID                 | id              |                                |
| [1]   | Tên trụ            | tenTru          |                                |
| [2]   | Lat                | lat             |                                |
| [3]   | Lon                | lon             |                                |
| [4]   | Ghi chú            | ghiChu          |                                |
| [5]   | Người KS           | nguoiKS         |                                |
| [6]   | Loại               | loai            |                                |
| [7]   | Tủ điều khiển      | tuDieuKhien     |                                |
| [8]   | Loại trụ           | loaiTru         |                                |
| [9]   | Loại cần           | loaiCan         |                                |
| [10]  | Loại đèn           | loaiDen         |                                |
| [11]  | Công suất          | congSuat        |                                |
| [12]  | Ảnh                | hinhAnh         |                                |
| [13]  | Thời gian cập nhật | capNhat         |                                |
| [14]  | Marker gốc         | markerGoc       |                                |
| [15]  | Khoảng cách (m)    | khoangCach      |                                |
| [16]  | Mã PE              | maPE            |                                |
| [17]  | Đường              | duong           |                                |
| [18]  | Phường/ Xã         | phuongXa        |                                |
| [19]  | VN2000-X           | vn2000x         | Tự tính từ Lat/Lon (integer m) |
| [20]  | VN2000-Y           | vn2000y         | Tự tính từ Lat/Lon (integer m) |
| [21]  | Số lượng đèn       | soLuongDen      | Số bóng đèn trên 1 trụ (integer) |
| [22]  | Loại cáp           | loaiCap         | `'noi'` (default) hoặc `'ngam'` |
| [23]  | Độ chính xác (m)   | accuracy        | Raw `pos.coords.accuracy` (vd `0.018`) |
| [24]  | Chế độ GPS         | gpsMode         | `'phone'` hoặc `'rtk'` |
| [25]  | Label offset       | labelOffset     | `"dlat,dlon"` — offset nhãn tên trụ so với vị trí trụ (drag label mode) |
| [26]  | Phase electric     | phase           | **P57** `'A'` / `'B'` / `'C'` — cân bằng 3 pha cho sơ đồ nguyên lý |
| [27]  | Chiều cao trụ (m)  | heightM         | **P57** integer 6/8/12 — dùng cho BOM + spec bản vẽ |
| [28]  | Cáp specification  | cableSpec       | **P57** `'CXV/DSTA 4X25MM²-0,6/1kV'` (preset hoặc custom) |
| [29]  | Trạng thái cải tạo | trangThai       | **P59+** `''`/`'giu'`/`'thu'`/`'thu_can'`/`'thu_udc'`/`'thu_can_udc'`/`'moi_led'`/`'moi_led_thay'`/`'thao_lap'` |
| [30]  | Số nhà             | soNha           | **v203** chỉ nhập cho tủ (loại 5/6) — ghép địa chỉ tủ trong khung tên QBT |

**VN2000**: Tọa độ phẳng Gauss-Krüger, múi 6°, ellipsoid GRS80 (hàm `convertLatLonToVn2000(lat,lon)` → `{x, y, zone}`).
Tự động cập nhật tại 2 điểm: `saveMarkerPopup()` (thêm/sửa marker) và `updateMarkerCoordinatesInData()` (kéo marker).

## 6 loại marker (TYPE_CONFIG)

| Loại | Label               | Shape   | Màu     | Icon function      |
|------|---------------------|---------|---------|--------------------|
| 1    | Trụ STK             | pole    | #0ea5e9 | makeLampIcon()     |
| 2    | Trụ trang trí       | pole    | #ec4899 | makeLampIcon()     |
| 3    | Trụ HTLT            | pole    | #10b981 | makeLampIcon()     |
| 4    | Trụ TTLT            | pole    | #f97316 | makeLampIcon()     |
| 5    | Tủ chiếu sáng nổi  | cabinet | #2563eb | makeCabinetIcon()  |
| 6    | Tủ chiếu sáng ngầm | cabinet | #334155 | makeCabinetIcon()  |

### Hiển thị marker
- `L.markerClusterGroup({ disableClusteringAtZoom: 15, maxClusterRadius: isMobile ? 80 : 60 })`
- Zoom < 12 → chỉ render tủ (`ZOOM_TIER_THRESHOLD`, xem 9.5)
- Zoom < 15 → cluster; zoom ≥ 15 → icon riêng lẻ
- Zoom ≥ 15 → `_refreshNearbyMarkers()` chỉ giữ marker trong/gần khung nhìn
- Zoom ≥ 17 (mobile 18) → hiện nhãn tên (`labelLayerGroup`, iconAnchor `[40, -20]`)
- Zoom ≥ 19 → đổi từ canvas `circleMarker` sang SVG divIcon chi tiết (`SVG_ZOOM_THRESHOLD`)

**Lọc theo khung nhìn — `_refreshNearbyMarkers()`**

Từ zoom 15 chỉ giữ marker trong `map.getBounds()` mở rộng, có dải trễ chống nhấp nháy:

| Hằng | Giá trị | Ý nghĩa |
|---|---|---|
| `NEARBY_MIN_ZOOM` | 15 | Dưới ngưỡng này không lọc (restore hết) |
| `NEARBY_PAD_SHOW` | 0.15 | Vào khung nhìn + 15% → hiện lại |
| `NEARBY_PAD_HIDE` | 0.60 | Ra khỏi khung nhìn + 60% → mới ẩn |

⚠ **Không dùng bán kính tròn.** Màn hình là chữ nhật 3:2 — hình tròn nội tiếp chỉ phủ
**58% diện tích**, khiến 4 góc luôn trống marker dù người dùng đang nhìn thấy vùng đó.
`markercluster` cũng tự cull ngoài viewport (`removeOutsideVisibleBounds: true` mặc định);
hàm này là lớp thứ hai để group không phải ôm cả nghìn marker ngoài màn hình.

`_refreshLabelViewport()` lọc nhãn cùng cách nhưng pad chặt hơn (0.1) vì nhãn là DOM divIcon.

⚠ Thứ tự trong `addMarkersToMap` phải giữ: `clearLayers` → `_nearbyHidden.clear()` →
thêm marker → `fitBounds(markersCluster.getBounds())` → `_refreshNearbyMarkers()`.
Nếu lọc chạy trước `fitBounds` thì `getBounds()` sẽ thiếu marker đã bị ẩn.

### Icon SVG (L.divIcon, className: '')
- `makeLampIcon(color, loaiDen, congSuat, soLuong)` — icon **động** theo số bóng đèn:
  - `soLuong=1` → 1 cần phải, 26×42px, iconAnchor [12, 42]
  - `soLuong=2` → 2 cần đối xứng, 32×42px, iconAnchor [15, 42]
  - `soLuong=3` → 3 cần (trái+thẳng+phải), 40×42px, iconAnchor [19, 42]
  - `soLuong=4` → 4 cần, 46×42px, iconAnchor [22, 42]
  - Badge compact bên dưới icon: `2L100` = 2 bóng LED 100W
- `makeCabinetIcon(color)` — hình chữ nhật tủ điện, 24×28px, iconAnchor [12, 28]
- Anchor đặt ở đáy icon → tọa độ địa lý = chân cột/tủ
- `addMarkerRowToMap(row)` tạo icon **per-marker** với loaiDen/congSuat/soLuong từ `row[10]/[11]/[21]`

## GAS — Script Properties

| Key          | Value                           |
|--------------|---------------------------------|
| GITHUB_TOKEN | ghp_xxx (scope: contents:write) |

## GAS actions (doPost)

| action           | Mô tả                                                         |
|------------------|---------------------------------------------------------------|
| login            | Xác thực từ sheet `TaiKhoan` (cột A=user, B=pass, C=tên, D=role, E=vung) |
| full_update      | Upsert 1 hàng vào `DanhSachTru` (tìm theo ID rồi Tên trụ)   |
| delete_row       | Xóa 1 hàng khỏi `DanhSachTru` (tìm theo ID hoặc Tên trụ)    |
| upload_image     | Upload ảnh base64 → `images/<name>.<ext>` trên GitHub        |
| upload_to_github | Nhận Excel base64 từ client → upload file lên GitHub repo    |
| backup_now / list_backups / restore_preview / restore_backup_sheet | **v210** sao lưu (admin) — xem `docs/design-backup.md` |
| backup_pre_import / backup_health | **v210** sao lưu trước thao tác hàng loạt / tình trạng sao lưu tự động |
| whoami / lock_user / unlock_user / revoke_sessions / list_roles / save_role / delete_role / list_groups / save_group / delete_group / set_auth_mode / auth_status / log_export | **v211** phân quyền — xem `docs/design-user-groups-roles.md` |

**Sao lưu (v210)**: bản sao nguyên file Google Sheet trong thư mục Drive `LightingSurvey_Backup` (trigger `dailyBackup` 01h + nút tay + tự động trước thao tác hàng loạt qua `_bkPreBatch`). Khôi phục 1 tab → GAS đặt mốc `BK_EPOCH_<tab>`; trong 30 ngày mọi lệnh ghi tab đó phải kèm `clientEpochSeen` (bọc `fetch` trong `src/features/backup.js` tự gắn) nếu không trả `status:'stale'`. ⚠ Lệnh ghi hàng loạt mới phải gọi `_bkPreBatch` trước và có trong `_bkWriteActions` (GAS + app — test đối chiếu).

### Lưu ý GAS
- Mỗi lần sửa `gas-khaosat.js` phải **redeploy New version** (không tạo deployment mới — sẽ đổi URL)
- `norm()` chuẩn hóa tên cột: lowercase + NFC → khớp header dù có/không dấu
- `findRowNum()` tìm hàng theo ID trước, fallback `oldTenTru` (tên cũ trước khi edit), fallback `tenTru` — đảm bảo sửa tên trụ không tạo row mới
- `buildFieldValues()` **cho phép empty string** (`''`) — để clear cell khi xóa cáp (`row[14]=''`, `row[15]=''`); skip `oldTenTru` (không ghi vào sheet)
- `updateRowFields()` dùng `setValue('')` khi value là `null` hoặc `''` → xóa nội dung cell
- **Cột chữ = văn bản thuần (v212)**: địa bàn tạo động đọc qua link CSV **gviz** — gviz đoán kiểu cả cột theo số đông, nên tên trụ `1`,`2`… bị Sheets đổi thành số làm mọi tên chữ (`H535/59-3`) trả về **rỗng** → bản đồ hiện ID. `_TEXT_COLS` (Tên trụ, Marker gốc, Mã PE, Tủ…) luôn ghi định dạng `@` + chuỗi (`updateRowFields`, `appendRow`, `_applyTextCols` sau ghi hàng loạt). Dữ liệu cũ: chạy tay `suaCotChuGviz()` 1 lần. Test `tests/text-cols-gas.test.mjs`

## Quy trình deploy GAS

1. Mở Google Sheet → Extensions → Apps Script
2. Dán toàn bộ `gas-khaosat.js`
3. Deploy → Manage deployments → chọn deployment → ✏️ Edit → Version: **New version** → Deploy
4. Copy URL → dán vào `KHAOSAT_GAS_URL` trong `index.html`

## PWA

| File          | Vai trò                                                   |
|---------------|-----------------------------------------------------------|
| manifest.json | Metadata app: tên, icon, theme_color, start_url, scope   |
| sw.js         | Service Worker: cache offline, map tile cache (≤300 tile) |

### Cấu hình manifest
```json
{
  "start_url": "/lighting-survey/",
  "scope":     "/lighting-survey/",
  "display":   "standalone",
  "theme_color": "#2563eb"
}
```

### Service Worker (sw.js) — hiện tại v6

| Cache name      | Chiến lược   | Nội dung                                          |
|-----------------|--------------|---------------------------------------------------|
| `lighting-survey-v8` | Network-first | `index.html`, `.html` (luôn lấy code mới)   |
| `lighting-survey-v8` | Cache-first  | Icon/ảnh tĩnh (pre-cache khi install)             |
| `map-tiles-v1`  | Cache-first  | Tile bản đồ OSM/Google/CartoDB (tối đa 300 tile)  |
| `cdn-libs-v1`   | Cache-first  | Toàn bộ CDN JS/CSS/fonts (jQuery, Leaflet, v.v.)  |

- Google Sheets CSV + GAS URL: **luôn fetch mới**, không cache
- **Bump cache name** (`v6` → `v7` → `v8`, v.v.) mỗi khi cần xóa cache cũ hoàn toàn
- Đăng ký trong `index.html` (cuối body):
```javascript
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
}
```

## Thư viện client

| Thư viện                  | Phiên bản | Tải khi nào         | Dùng cho                        |
|---------------------------|-----------|---------------------|---------------------------------|
| Leaflet                   | 1.9.4     | Luôn (cuối body)    | Bản đồ                          |
| leaflet.markercluster     | 1.5.3     | Luôn (cuối body)    | Gộp marker theo zoom            |
| Bootstrap                 | 4.6.2     | Luôn (cuối body)    | Layout, modal                   |
| jQuery                    | 3.7.1     | Luôn (cuối body)    | Bootstrap dependency            |
| XLSX.js                   | 0.18.5    | Luôn (cuối body)    | Đọc/ghi Excel (fallback)        |
| ExcelJS                   | 4.3.1     | **Lazy** — khi cần  | Ghi Excel có hình ảnh (primary) |
| jsPDF                     | 2.5.1     | **Lazy** — khi in   | Tạo file PDF bản vẽ             |
| html2canvas               | 1.4.1     | **Lazy** — khi in   | Chụp map canvas → image         |
| Nominatim (OSM)           | —         | Fetch on-demand     | Reverse geocoding (tiếng Việt)  |
| OSRM                      | —         | Fetch on-demand     | Chỉ đường xe máy                |

> **Lưu ý tải thư viện:** jQuery + Bootstrap chuyển xuống cuối `<body>` (không còn ở `<head>`) để HTML render ngay. ExcelJS lazy-load qua `_loadExcelJS()` — chỉ tải khi user gọi `saveMarkerData()`, `updateGitHubExcel()`, hoặc `exportReport()`. jsPDF + html2canvas lazy-load qua `_loadPrintLibs()` — chỉ tải khi user bấm "Xuất PDF" trong modal In bản vẽ.

## Phân quyền người dùng

> **v211 — thay thế mô tả bên dưới.** Quyền theo **vai trò** (18 quyền, `src/core/perms.js` — khối `@@PERMS` chép sang GAS bằng `node tools/sync-perms.cjs`)
> + **nhóm** (đơn vị, mang địa bàn) — sheet `VaiTro`, `NhomNguoiDung`; `TaiKhoan` 12 cột (F nhóm, G trạng thái, H hết hạn, I đăng nhập cuối, J sv, K uid, L buộc đổi MK).
> Đăng nhập trả **token phiên** (HMAC, 30 ngày, bên ngoài 7 ngày; `whoami` gia hạn trượt); `src/features/auth.js` gắn token vào mọi `fetch` tới GAS,
> `hasPerm(k)`, `_authCanWriteSheet(tab)`. Địa bàn chỉ giới hạn **ghi** (xem là công khai). GAS `_authorize` đầu `doPost`; `AUTH_MODE`
> (`log` = ghi nhận, `on` = chặn; lệnh quản trị luôn chặn). Quản lý: `openUserAdmin()` (`src/features/user-admin.js`). Thiết kế: `docs/design-user-groups-roles.md`.
> ⚠ Không còn giữ mật khẩu admin trong bộ nhớ (`window._adminAuth` bỏ); `_getAdminAuth()` trả `{username}` khi có token.
> ⚠ Kiểm kết quả `_getAdminAuth()` bằng `_adminAuthReady(auth)` (auth.js), KHÔNG đòi `auth.password` — lỗi thật v211→v214: Thêm/Ẩn/Khôi phục/Xóa địa bàn báo "Cần xác nhận mật khẩu admin". Test `tests/admin-auth-token.test.mjs`.

Dữ liệu tài khoản đọc từ sheet `TaiKhoan` (cột A=tenDangNhap, B=matKhau, C=hoTen, D=vaiTro, **E=vung**).
Bảng phân quyền định nghĩa ở sheet `PhanQuyen`:

| Vai trò | Xem bản đồ | Thêm/Sửa | Xóa | Kéo marker | GitHub sync |
|---------|:---:|:---:|:---:|:---:|:---:|
| `admin` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `user`  | ✓ | ✓ | ✓ | ✓ | ✓ |
| `user1` | ✓ | ✓ | ✗ | ✓ | ✓ |
| `demo`  | ✓ | ✗ | ✗ | ✗ | ✗ |

**Cột E — `vung` (phân vùng địa bàn):**

Danh sách tên sheet được phép, phân tách bằng dấu phẩy. Trống = được phép tất cả.

```
| tenDangNhap | matKhau | hoTen | vaiTro | vung                    |
| lamvt       | ***     | Lâm   | user   | Quan1,Quan3             |
| hungnt      | ***     | Hùng  | user   | Quan5,Quan8,Quan10      |
| admin       | ***     | Admin | admin  |          ← trống = tất cả |
```

GAS trả về `vung: ['Quan1','Quan3']` trong login response. Client lưu vào `currentUser.vung`.

**Hàm kiểm tra (index.html):**
```javascript
canEdit()        // true nếu role = admin | user | user1
canDelete()      // true nếu role = admin | user
_allowedPages()  // admin luôn thấy tất cả; role khác lọc theo currentUser.vung ([] = tất cả)
```

**⚠ Admin bypass vung filter:** `_allowedPages()` check `role === 'admin'` trước `vung` — admin luôn thấy đủ 15 địa bàn dù cột `vung` trong sheet TaiKhoan có gõ gì. Điều này tránh việc admin bị mất access do gõ nhầm sheet trong `vung`.

**Enforcement:**
- `_applyRoleUI()` → `_buildDistrictOptions()` — chỉ render district options trong `_allowedPages()`
- `_showApp()` — sau login, tự động load địa bàn đầu tiên được phép (nếu default không nằm trong vùng)
- `switchDistrict()` — guard: từ chối nếu sheet không có trong `_allowedPages()`
- `createMarkerPopupContent()` — render 1/2/3 nút hành động tùy role
- `addMarkerRowToMap()` — `draggable: canEdit()`
- `startAddMarker()` — guard trả về sớm nếu `!canEdit()`

---

## Tính năng đang phát triển

### 1. Log lịch sử thao tác ✅ đã implement

**Mục tiêu:** Ghi lại mọi thao tác xóa và chỉnh sửa đối tượng để tra cứu lại sau.

**Nơi lưu:** Tab mới trong Google Sheet tên **`LichSu`**

**Cấu trúc cột sheet `LichSu`:**

| Cột | Tên            | Mô tả                              |
|-----|----------------|------------------------------------|
| A   | Thời gian      | ISO timestamp (UTC+7)              |
| B   | Người thực hiện| `currentUser.username`             |
| C   | Thao tác       | `delete` / `edit` / `move`         |
| D   | ID đối tượng   | `row[0]`                           |
| E   | Tên trụ        | `row[1]`                           |
| F   | Chi tiết       | JSON string — field nào thay đổi   |

**GAS action mới cần thêm:** `log_action`
```javascript
// Payload gửi từ client
{ action: 'log_action', loaiThaoTac, id, tenTru, nguoiThucHien, chiTiet }
// GAS append 1 hàng vào sheet LichSu
```

**Điểm gọi trong client:**
- `deleteMarker()` → sau khi GAS xác nhận xóa thành công
- `saveMarkerPopup()` → sau khi GAS xác nhận lưu thành công (diff field cũ/mới)
- `pushMovedMarkersToSheet()` → ghi loại `move` cho từng marker đã kéo

**Quyền xem log:** Chỉ `admin` — sau khi đăng nhập, nếu `currentUser.role === 'admin'` thì hiển thị mục **"Lịch sử thao tác"** trong dropdown "Chọn trang" của controls panel (`#pages` select trong `controlsModal`). Các role khác không thấy option này.

---

### 2. Version tự động tăng mỗi commit push ✅ đã implement

**Mục tiêu:** `data/version.json` tự bump `patch` mỗi khi có commit push lên `main` (kể cả push code thường lẫn upload từ app qua GAS) — không bump trong JS app nữa.

**Cơ chế:** GitHub Action `.github/workflows/bump-version.yml`
- Trigger: `on: push` to `main`, **`paths-ignore: data/version.json`** (tránh loop vô hạn)
- Đọc `data/version.json` → `patch + 1` → ghi lại với `updated` (UTC ISO) + `by` (github.actor)
- Commit message: `chore: bump version to vX.Y.Z [skip ci]`
- Dùng `GITHUB_TOKEN` mặc định, không cần PAT

**Thiết kế:**
- Hằng số trong `index.html`: `const DATA_VERSION = { major: 1, minor: 0, patch: 0 };`
- Title tab + pill (nếu có) hiển thị `Lighting System V<major>.<minor>.<patch>`
- App không tự tăng version. `updateGitHubExcel()` chỉ upload Excel — workflow lo phần version
- Sau khi user bấm "GitHub" trong app, `setTimeout(_loadDataVersion, 15000)` refresh version sau 15s để bắt kịp workflow

**File `data/version.json`:**
```json
{ "major": 1, "minor": 0, "patch": 42, "updated": "2026-06-11T08:30:00Z", "by": "lavipco" }
```

**Major/minor**: sửa tay file `data/version.json` rồi commit — workflow chỉ tự bump `patch`.

---

### 3. In bản vẽ sơ đồ tuyến trạm đèn ✅ đã implement

**Mục tiêu:** Xuất bản vẽ kỹ thuật PDF (A3/A4 ngang) từ dữ liệu khảo sát, mô phỏng mẫu bản vẽ KNỞ P12 Trần Thiện Chánh:
- Nền bản đồ thực (CartoDB Voyager — có CORS)
- Ký hiệu trụ/tủ SVG đúng chuẩn
- **Đường cáp nối giữa các trụ + nhãn khoảng cách (m)**
- Bảng ký hiệu (legend) bên trái
- **Khung bản vẽ (title block) phía dưới theo chuẩn bản vẽ kỹ thuật**

---

#### Đường cáp (cable lines) — `_buildCableLines(rows)`

**Nguồn dữ liệu:**
- `row[14]` = `Marker gốc` — tên trụ cha (điểm nguồn cáp)
- `row[15]` = `Khoảng cách (m)` — chiều dài đoạn cáp đến trụ cha

**Cách vẽ:**
```
Mỗi trụ có row[14] → tìm tọa độ trụ cha → vẽ polyline nét đứt
Nhãn khoảng cách đặt tại midpoint của đoạn cáp
```

**Thông số Leaflet:**
```javascript
L.polyline([from, to], {
    color: '#1e40af', weight: 2.5, dashArray: '7 5', opacity: 0.8
})
// Nhãn midpoint:
L.divIcon({ className:'cable-label', html:`<span>${dist}m</span>` })
// CSS: nền trắng semi-transparent, viền xanh #1e40af, font 11px bold
```

**Cách nhập dữ liệu cáp vào khảo sát:**
- Trụ đầu tuyến (gần tủ nhất): `Marker gốc` = tên tủ điều khiển, `Khoảng cách` = khoảng cách thực tế
- Trụ tiếp theo: `Marker gốc` = tên trụ trước, `Khoảng cách` = khoảng cách đến trụ trước
- → App tự vẽ chuỗi đoạn cáp liên tiếp tạo thành sơ đồ tuyến

**Ký hiệu trong legend:**
```
───── ─────   Cáp nguồn  (đường đứt nét xanh đậm)
```

---

#### Layout bản vẽ — `_showPrintOverlay()`

**Bố cục tổng thể** (inject HTML vào `#map`, `position:absolute; inset:0`):
```
┌──────────────────────── #printOverlay (inset:0) ───────────────────────┐
│  ╔══════════════════ print-frame (inset:14px) ═══════════════════════╗  │
│  ║  ┌──────── TIÊU ĐỀ (top:0, border-bottom) ────────────────────┐  ║  │
│  ║  │  BẢN VẼ SƠ ĐỒ TUYẾN TRẠM ĐÈN HỆ THỐNG CHIẾU SÁNG ĐÔ THỊ  │  ║  │
│  ║  │  TỦ ĐIỀU KHIỂN - [tenTu]          TL: 1 : [scale]          │  ║  │
│  ║  └────────────────────────────────────────────────────────────┘  ║  │
│  ║  ┌──────────────────────────────────────────────────────────┐    ║  │
│  ║  │ [BẢNG KÝ HIỆU]  BẢN ĐỒ CartoDB toàn màn hình           │    ║  │
│  ║  │ (float top-left) + marker SVG + đường cáp nét đứt        │    ║  │
│  ║  │ [THỐNG KÊ: N trụ / X m cáp] — góc dưới phải             │    ║  │
│  ║  └──────────────────────────────────────────────────────────┘    ║  │
│  ║  ┌──────────────────── title block (110px) ──────────────────┐   ║  │
│  ║  │ TT QLGT + CV PHỤ TRÁCH │ ⚙ │ CTCP + CS KV │ NGƯỜI LẬP │ BV │ SHBV│║  │
│  ║  │ (trống ký tên)          │   │ (trống ký tên)│ (trống)   │ tên│ SX: │║  │
│  ║  │ (trống)                 │   │ (trống)       │ (trống)   │ tỉlệ│ BVS:│║  │
│  ║  │ [cvPhuTrach]            │   │ [csKhuVuc]    │[nguoiLap] │    │Ngày:│║  │
│  ║  └──────────────────────────────────────────────────────────┘   ║  │
│  ╚═══════════════════════════════════════════════════════════════════╝  │
└────────────────────────────────────────────────────────────────────────┘
                    ↑ margin trắng 14px mỗi cạnh ↑
```

**Print frame:** `position:absolute; inset:14px; border:2px solid #1e293b` — tạo margin in + khung viền kỹ thuật

**Tiêu đề bản vẽ** (top header strip, `position:absolute; top:0`):
- Dòng 1 (12px, bold, uppercase): **BẢN VẼ SƠ ĐỒ TUYẾN TRẠM ĐÈN HỆ THỐNG CHIẾU SÁNG ĐÔ THỊ**
- Dòng 2 (9px): **TỦ ĐIỀU KHIỂN - [tenTu]** &emsp; **TL: 1 : [scale]**
- Nền `rgba(255,255,255,.96)`, border-bottom phân tách với bản đồ

**Footer bottom-left (gộp legend + stats)** — `position:absolute; left:0; bottom:0; width:37.5%; height:110px`:
- Đối xứng với title block (62.5%, bottom-right) tạo footer thống nhất dưới đáy bản vẽ
- `<table>` 3 cột: **Bảng ký hiệu** (60%) | **Số lượng** (22%) | **Đơn vị** (18%)
- Mỗi row có `border-bottom: 1px solid #94a3b8` (line gạch dưới phân tách)
- Header row nền `#f1f5f9`, border-bottom đậm `1.5px solid #1e293b`
- Icon size khớp map: lamp 24×38px, cabinet 22×26px (xem `_makeLampIconSvg` / `_makeCabinetIconSvg`)
- Mỗi loại marker → row với count tương ứng (`countByType[t]`), đơn vị `trụ`/`tủ`
- Row cáp nguồn ở cuối: tổng `m` cáp (logic Haversine fallback)

**Tổng cáp** (`totalCap`) — chỉ cộng rows có Marker gốc (`r[14]`):
- Nếu `r[15]` (Khoảng cách) hợp lệ → dùng
- Ngược lại → `haversineM(parent_lat, parent_lon, child_lat, child_lon)` từ `posIdx` build từ toàn bộ markers

**Khung tên (title block)** (cao **110px**, table 4 hàng × 5 cột):
```
Col:  18%               18%   18%        34%               12%
      ┌─────────────────┬────┬──────────────────┬──────────┬─────────────────┬──────────┐
R1:   │ TT QLGT...      │    │ CTCP CSCC...     │ NGƯỜI LẬP│ BẢN VẼ SƠ ĐỒ   │ SHBV:    │
      │ CHUYÊN VIÊN     │ ⚙  │ CHIẾU SÁNG KHU  │ (nhãn)   │ TUYẾN TRẠM ĐÈN  │          │
      │ PHỤ TRÁCH ĐB    │    │ VỰC TRUNG TÂM   │          │ (rowspan=2)     │          │
      ├─────────────────┤    ├──────────────────┼──────────┤                 ├──────────┤
R2:   │ (trống ký tên)  │    │ (trống ký tên)   │ (trống)  │                 │ Soát xét:│
      ├─────────────────┤    ├──────────────────┼──────────┼─────────────────┼──────────┤
R3:   │ (trống)         │    │ (trống)          │ (trống)  │ BẢN VẼ: [tenTu] │ Bản vẽ số│
      │                 │    │                  │          │ Tỉ lệ: 1:...    │(rowspan=2)│
      ├─────────────────┤    ├──────────────────┼──────────┤                 ├──────────┤
R4:   │ [cvPhuTrach]    │    │ [csKhuVuc]       │[nguoiLap]│                 │ Ngày:    │
      └─────────────────┴────┴──────────────────┴──────────┴─────────────────┴──────────┘
```
- **Hàng 1**: tên tổ chức + nhãn vai trò gộp 1 ô (2 dòng text stacked) + NGƯỜI LẬP label + BV title + SHBV
- **Hàng 2–3**: để trống cho ký tên (in ra rồi ký tay)
- **Hàng 4**: tên thực tế — `cvPhuTrach`, `csKhuVuc`, `nguoiLap` (bottom-align) + Ngày

**Modal fields** (`#printDrawingModal`):
- `pdTuSelect` — tủ điều khiển, `pdScale` — tỉ lệ, `pdPaper` — khổ giấy, `pdRotation` — xoay map
- `pdTenTu` — tên bản vẽ, `pdSoBanVe` — số bản vẽ
- `pdNguoiLap` — người lập, `pdNgay` — ngày (luôn lấy hôm nay, không persist)
- `pdCVPhuTrach` — chuyên viên phụ trách địa bàn, `pdCSKhuVuc` — chiếu sáng khu vực

**Persistence** (`_PD_FIELDS` + `_savePdFields()` / `_restorePdFields()`):
- Tất cả pd* field (trừ `pdNgay`) lưu vào localStorage key `pd_<id>`
- `_restorePdFields()` gọi trong `openPrintDrawingModal` (chỉ ghi nếu input đang trống)
- `_savePdFields()` gọi trong `_preparePrintLayout` (chạy mỗi lần preview hoặc export)
- `<select>` chỉ restore nếu option còn tồn tại (handle data đổi)

**Fallback tên bản vẽ** trong `exportDrawingPDF`:
- Ưu tiên `pdTenTu` → fallback `activeTu` (chỉ khi filter overlay đang lọc đúng 1 tủ) → default `'sodotuyen'`
- File PDF: `<safeName>-<ngay>.pdf`

**File `banve-mau.html`** — preview tĩnh layout bản vẽ (không cần đăng nhập):
- Cấu trúc: `.paper` (padding:14px) → `.print-frame` (border:2px) → `.map-wrap` + `.title-block`
- Legend `.legend-float` + cable SVG inline + title header strip

---

#### CORS tiles — giải pháp

- `html2canvas` không capture được tile OSM/Google (không có CORS header)
- **Giải pháp**: `_switchToPrintTile()` dùng `map.eachLayer()` lưu + xóa tất cả `L.TileLayer`, thêm CartoDB Voyager với `crossOrigin: 'anonymous'`
- `_restoreOriginalTiles()` restore lại sau khi capture
- **Wait**: `_waitForTileLoad(_printCartoLayer, 5000)` — chờ event `'load'` của layer (fallback 5s timeout)
- Tile URL CartoDB: `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png`

---

#### Tỷ lệ in PDF chính xác — `_zoomToScale()` + fractional zoom

**Math đúng** (sau fix 2026-06-16):

Pipeline: map screen → html2canvas (scale 2) → addImage stretch lên (paperMmW × paperMmH).
Image bị **stretch** lên kích thước giấy, KHÔNG phụ thuộc DPI screen.

```
ground_per_screen_px = (paperMmH × scale) / (1000 × H_screen) [m/px]
Leaflet: ground_per_px = earthCirc × cos(lat) / (256 × 2^Z)
→ 2^Z = earthCirc × cos(lat) × 1000 × H_screen / (256 × paperMmH × scale)
```

**Implementation `_zoomToScale(scale, paperMmW, paperMmH)`:**
- Dùng `H_screen` + `mmH` vì height không đổi qua resize aspect ratio
- Gọi `map.setZoom(zoomExact)` — **fractional zoom** (không round)
- Cần `map.options.zoomSnap = 0` để Leaflet chấp nhận fractional → set trong `_preparePrintLayout`, restore trong cleanup (3 path: helper cleanup, `closePrintPreview`, export `finally`)

**Bug cũ:** dùng `96 / 25.4` (DPI screen) — sai 2-3× zoom level vì image bị stretch lên paper, không in 1:1 từ pixel screen.

**Widget chọn tỷ lệ** (`_applyMapScale(scale)`) — dropdown **trong ☰ panel** (đã chuyển từ MapTools widget bên phải):
- Options 1:200, 500, 1000, 2000, 5000, 10000, 25000 với reference A3
- Section "Tỷ lệ bản đồ (A3)" với badge `Z <zoom>` (xanh) + dropdown + display badge "Đang áp dụng 1:N" (gradient xanh, chỉ hiện khi chọn)
- onChange → bật zoomSnap=0, gọi `_zoomToScale`, restore zoomSnap sau 200ms
- `_applyMapScale._inProgress` flag để zoomend listener không reset dropdown
- Zoomend listener sync `#panelZoomDisplay` + reset dropdown/display khi user zoom thủ công
- Modal open (controlsBtn click) sync `#panelZoomDisplay` với `map.getZoom()` hiện tại

---

#### PRINT_CONFIG — constants tập trung

`PRINT_CONFIG` object ở đầu print section ([index.html:~1867](index.html#L1867)):
```javascript
{
    paper: { a3: {mmW:420, mmH:297}, a4: {mmW:297, mmH:210} },
    aspectRatioThresholdPx: 5,       // ngưỡng resize map
    resyncDelayMs: { afterResize:600, normal:200 },
    rotationDelayMs: 150,
    svgCableDelayMs: 100,
    overlayDelayMs:  300,
    captureScale: 3,     // 2 làm chữ bể vì stretch 2×; 3 → stretch 1.38× cho A3 300 DPI
    jpegQuality:  0.95,  // không còn dùng cho PDF (đã đổi PNG), giữ cho code khác nếu có
    tileLoadTimeoutMs: 5000
}
```
Mọi magic number trong luồng in tham chiếu qua object này — dễ tune.

**Text sharpness fix (2026-07-11)**:
- `captureScale: 2 → 3` — tăng resolution capture (1200×800 × 3 = 3600×2400 px), stretch lên A3 300 DPI (4960×3508) chỉ còn 1.38× thay vì 2.07× → chữ sắc.
- Đổi `toDataURL('image/jpeg') → toDataURL('image/png')` + `doc.addImage(..., 'PNG', ...)` — JPEG chroma subsampling tạo halo mờ quanh text, PNG lossless giữ edge sắc.
- Overlay thêm CSS `text-rendering:geometricPrecision; -webkit-font-smoothing:antialiased; -moz-osx-font-smoothing:grayscale` — hint browser render glyph mượt.
- Trade-off: PDF nặng hơn ~2-3× (~3MB → ~8-10MB), export chậm hơn (~5s → ~10-15s), memory peak ~40MB → ~90MB (có thể fail trên mobile cũ — nếu cần detect `isMobile` để dùng scale 2).

---

#### `_preparePrintLayout(opts)` — helper chung preview + export

opts: `{ scale, paper='a3', displayMsg, skipTileSetup }` → returns `{ rows, cleanup }`

Gom 4 bước common:
1. `_savePdFields()` — persist form vào localStorage
2. `_getFilteredRows()`
3. (nếu `!skipTileSetup`) `_switchToPrintTile` + `_zoomToScale` + `_waitForTileLoad`
4. Set `zoomSnap = 0` cho fractional zoom

`cleanup` bao trong `_safe()` wrapper → invoke `_hidePrintOverlay`, `_removePrintCableSvg`, `_removeCableLines`, `_restoreOriginalTiles`, `_clearMapRotation`, restore zoomSnap.

`exportDrawingPDF` truyền `skipTileSetup: _previewMode` để không double-setup khi đến từ preview.

---

#### Luồng xuất PDF (`exportDrawingPDF()`) — phiên bản hiện tại

Biến `mapEl`, `origStyleW`, `origStyleH`, `resized` khai báo **ngoài** `try` để `finally` truy cập được.

1. Lazy-load jsPDF + html2canvas (`_loadPrintLibs()`)
2. `_filterRowsByTu(tuName)` lọc rows theo tủ điều khiển
3. `_switchToPrintTile()` + `_zoomToScale(scale)` + đợi 3s (bỏ qua khi `_previewMode`)
4. **Force aspect ratio**: `targetW = offsetHeight × (mmW/mmH)` — luôn áp dụng (`Math.abs(...) > 5`), không chỉ khi hẹp hơn
5. `map.invalidateSize` + `setView({reset:true})` sau resize → đợi 600ms
6. `_buildPrintCableSvg(rows)` — vẽ cáp bằng **SVG trực tiếp trong `#map`** (không qua Leaflet pane)
7. `_showPrintOverlay(opts)` inject tiêu đề + legend + stats + title block
8. `html2canvas(#map, { useCORS:true, scale:2, ignoreElements: controls/toast })`
9. `new jsPDF({ orientation:'landscape', format:'a3'/'a4' })` → `addImage` full trang
10. `doc.save('tên-ngày.pdf')`
11. `finally`: `_hidePrintOverlay()`, `_removePrintCableSvg()`, `_removeCableLines()`, `_restoreOriginalTiles()`, restore kích thước map

**Tại sao SVG inline thay cho L.polyline (bước 6):**
- `L.polyline` nằm trong `leaflet-overlay-pane` có CSS `transform: translate3d()` do Leaflet quản lý
- html2canvas áp dụng transform sai khi pane bị offset → đường cáp lệch vị trí trong PDF
- Giải pháp: tạo `<svg id="_printCableSvg">` gắn trực tiếp vào `#map`, dùng `map.latLngToContainerPoint()` → tọa độ pixel trong container space → html2canvas capture chính xác

---

#### Các hàm đã implement (index.html)

| Hàm | Mô tả |
|-----|-------|
| `openPrintDrawingModal()` | Mở modal, restore form từ localStorage qua `_restorePdFields()` |
| `_savePdFields()` / `_restorePdFields()` | Persist 9 field `pd*` (trừ `pdNgay`) qua localStorage |
| `_preparePrintLayout(opts)` | Helper chung preview + export: tile setup + zoom + cleanup |
| `_filterRowsByTu(tuName)` | Lọc loadedData theo row[7] (tủ điều khiển) |
| `_buildCableLines(rows)` | Vẽ L.polyline cáp nét đứt — dùng cho xem trước trên màn hình |
| `_buildPrintCableSvg(rows, rotation)` | Vẽ cáp bằng SVG inline trong `#map` — dùng cho PDF capture (không lệch) |
| `_removePrintCableSvg()` | Xóa `#_printCableSvg` khỏi DOM |
| `_removeCableLines()` | Xóa `_cableLayerGroup` khỏi map |
| `_switchToPrintTile()` | Lưu tiles gốc, bật CartoDB CORS |
| `_restoreOriginalTiles()` | Restore tiles gốc sau khi capture |
| `_waitForTileLoad(layer, maxMs)` | Đợi event `'load'` của tile layer, fallback timeout |
| `_zoomToScale(scale, mmW, mmH)` | Tính fractional zoom từ tỉ lệ + paper dim → `map.setZoom(zoomExact)` |
| `_applyMapScale(scaleStr)` | Widget dropdown bên phải: set zoom map theo tỉ lệ chọn (giả định A3) |
| `_makeLampIconSvg(color)` | SVG đèn đường 24×38px khớp marker thật |
| `_makeCabinetIconSvg(color)` | SVG tủ điện 22×26px khớp marker thật |
| `_showPrintOverlay(opts)` | Inject tiêu đề + footer (legend+stats) + title block vào #map |
| `_hidePrintOverlay()` | Xóa `#printOverlay` |
| `openPrintPreview()` | Preview overlay trên map — không export PDF |
| `closePrintPreview()` | Cleanup preview state, restore zoomSnap |
| `exportDrawingPDF()` | Hàm chính — orchestrate toàn bộ luồng, finally bao `_safe(fn, label)` 8 step |
| `_loadPrintLibs()` | Lazy-load jsPDF 2.5.1 + html2canvas 1.4.1 (timeout 15s, cleanup script tag khi fail) |

**`_showPrintOverlay(opts)` nhận:**
```javascript
{ rows, tenTu, scale, ngay, nguoiLap, soBanVe, cvPhuTrach, csKhuVuc }
```

**`_zoomToScale(scale, paperMmW, paperMmH)` — công thức đúng:**
```javascript
const H = document.getElementById('map').offsetHeight;
// 2^Z = earthCirc × cos(lat) × 1000 × H / (256 × paperMmH × scale)
const zoomExact = Math.log2(40075016.686 * Math.cos(latRad) * 1000 * H / (256 * paperMmH * scale));
map.setZoom(zoomExact); // fractional zoom — cần zoomSnap=0
```

#### Tất cả cải tiến đã hoàn thành ✅

- [x] Legend float inside map (không che map, semi-transparent)
- [x] Print frame `inset:14px` — margin trắng xung quanh
- [x] Title header strip ở đầu bản vẽ (tên BV + tủ + tỉ lệ)
- [x] Thống kê tổng trụ + tổng cáp (góc dưới phải)
- [x] Zoom tự động theo tỉ lệ (`_zoomToScale`)
- [x] Title block 110px, 4 hàng: hàng 1 = label, hàng 2–3 = trống ký tên, hàng 4 = tên người
- [x] Modal có đủ field: `pdCVPhuTrach` (chuyên viên), `pdCSKhuVuc` (khu vực)
- [x] **4.3 Aspect ratio**: force `targetW = height × ratio` luôn áp dụng (không chỉ khi hẹp)
- [x] **SVG cable fix**: `_buildPrintCableSvg` thay L.polyline cho PDF — không bị lệch pane transform

#### Tối ưu 8 prompt P1-P8 (2026-06-16) — đã apply ✅

- [x] **P1** Fix bug `tuName` undefined → fallback `activeTu` (filter overlay 1 tủ) → `'sodotuyen'`
- [x] **P2** Robust cleanup trong `finally` của `exportDrawingPDF` — `_safe(fn, label)` bao 8 step
- [x] **P3** `_loadPrintLibs` cleanup script tag khi fail/timeout 15s, check libs đã load chưa
- [x] **P4** Thay `setTimeout(3000)` bằng `_waitForTileLoad(layer, 5000)` đợi event `'load'`
- [x] **P5** Extract `_preparePrintLayout(opts)` chung cho preview + export
- [x] **P6** Persist toàn bộ pd* field qua localStorage (`_savePdFields`/`_restorePdFields`)
- [x] **P7** Tách `displayInfo()` toast xanh dương cho progress (vs `displayError` đỏ)
- [x] **P8** `PRINT_CONFIG` constants cho paper size + magic numbers (delays, scale, quality)

#### Fix tỷ lệ in chính xác (2026-06-16) ✅

- [x] `_zoomToScale` công thức mới — H_screen + mmH thay vì DPI 96 (sai 2-3× zoom)
- [x] Fractional zoom — `zoomSnap=0` set trong print mode, restore qua 3 cleanup paths
- [x] Footer bottom-left mới — `<table>` 3 cột (Bảng ký hiệu | Số lượng | Đơn vị), đối xứng title block
- [x] Icon legend khớp map: lamp 24×38, cabinet 22×26
- [x] Title block column widths: Người lập 18% (=Phó GĐ), SHBV 12% (was 20%)
- [x] Widget Tỷ lệ (A3) dropdown trong MapTools control — `_applyMapScale()`

---

### 4. Cải tiến bản vẽ — kế hoạch tiếp theo

#### 4.1 — Khung tên 62.5% chiều rộng

**Mục tiêu:** Thu hẹp title block xuống còn 62.5% chiều rộng, đặt góc dưới-phải, để lại phần bên trái cho bản đồ thở.

**Thiết kế:**
- Hiện tại (đã implement): `position:absolute; right:0; bottom:0; width:62.5%; height:110px`
- Stats div: `right:calc(62.5% + 12px); bottom:122px`
- Phần bên trái bên dưới bản đồ để trống (hoặc cho phép hiện thêm thông tin)

---

#### 4.2 — Xem trước khung in (Preview mode)

**Mục tiêu:** Nút "Xem trước" trong modal hiển thị overlay bản vẽ trực tiếp trên bản đồ (không capture/export) để người dùng kiểm tra trước khi xuất PDF.

**Thiết kế:**
- Thêm nút **"Xem trước"** vào modal footer (bên cạnh "Xuất PDF")
- Click → `$('#printDrawingModal').modal('hide')` + gọi `_switchToPrintTile()` + `_zoomToScale()` + `_buildCableLines()` + `_showPrintOverlay()`
- Hiển thị thanh nổi **"Đang xem trước bản vẽ — [Xuất PDF] [Đóng xem trước]"** ở trên map
- Nút "Xuất PDF" trong thanh nổi → capture + save + cleanup
- Nút "Đóng xem trước" → `_hidePrintOverlay()` + `_removeCableLines()` + `_restoreOriginalTiles()`
- State: `let _previewMode = false` — guard để không capture khi đang preview

---

#### ~~4.3 — Capture đúng tỉ lệ landscape~~ ✅ Đã implement

Xem mô tả trong phần "Luồng xuất PDF" ở trên (bước 4 — Force aspect ratio).

---

#### 4.4 — Sơ đồ cáp nâng cao: chọn tủ + chỉnh sửa trực tiếp ✅ toggle cơ bản đã implement

##### 4.4.1 — Lọc theo tủ khi bật sơ đồ cáp (multi-select)

**Vấn đề hiện tại:** Nút "Sơ đồ cáp" vẽ tất cả dữ liệu ngay lập tức, không cho phép chọn tủ.

**Thiết kế:**
- Khi click "Sơ đồ cáp" lần đầu → mở panel nhỏ ngay bên dưới nút (dropdown, không phải modal):
  ```
  ┌─────────────────────────────┐
  │ ☑ Tất cả tủ                 │
  │ ☑ VTS_H23VTS               │
  │ ☐ P12_TTC_01               │
  │ ☐ P12_TTC_02               │
  │ [Vẽ sơ đồ cáp]             │
  └─────────────────────────────┘
  ```
- Danh sách tủ = unique values của `row[7]` (Tủ điều khiển) trong `loadedData`
- Checkbox "Tất cả" toggle toàn bộ; uncheck 1 item thì uncheck "Tất cả"
- Nút "Vẽ" → gọi `_buildCableLines(rowsFiltered)` với rows lọc theo tủ đã chọn
- Click bên ngoài dropdown → đóng mà không vẽ

**State:**
```javascript
let _selectedTus = new Set(); // tên tủ đang chọn, null = tất cả
```

**Hàm lọc mở rộng:**
```javascript
function _filterRowsByTuSet(tuSet) {
    if (!Array.isArray(loadedData) || loadedData.length < 2) return [];
    const rows = loadedData.slice(1);
    if (!tuSet || tuSet.size === 0) return rows;
    return rows.filter(r => tuSet.has(String(r[7] || '').trim()));
}
```

---

##### 4.4.2 — Chỉnh sửa đường cáp trực tiếp trên bản đồ

**Mục tiêu:** Sau khi vẽ sơ đồ cáp, người dùng có thể:
1. **Xóa đoạn cáp** → đặt `row[14] = ''` (Marker gốc) + sync GAS
2. **Dịch chuyển điểm đầu** (từ trụ cha khác) → đổi `row[14]` sang tên trụ mới + sync GAS
3. **Dịch chuyển điểm cuối** (đổi trụ con nhận cáp) → không cần (cáp là 1-chiều từ cha → con)

**Chế độ chỉnh sửa cáp (`_cableEditMode`):**

Thêm nút toggle "Sửa cáp" (chỉ hiện khi `_cableVisible = true`):
```
[ Sơ đồ cáp ✓ ] [ ✏ Sửa cáp ]
```

Khi `_cableEditMode = true`:
- Mỗi polyline cáp có `cursor: pointer` + `on('click')` handler
- Click vào đoạn cáp → hiện context popup nhỏ trên map:
  ```
  ┌──────────────────────────────────────┐
  │  Cáp: VTS_H23_4 ← VTS_H23VTS (42m)  │
  │  [🗑 Xóa đoạn này]  [↩ Đổi điểm gốc]│
  └──────────────────────────────────────┘
  ```
- **Xóa:** `row[14] = ''`, `row[15] = ''` → `syncRowToGAS(row)` → redraw
- **Đổi điểm gốc:** vào mode "chọn điểm gốc mới" — cursor crosshair, click marker khác trên bản đồ → `row[14] = newParentName` → tính lại Haversine → `syncRowToGAS(row)` → redraw

**Data binding:**
Mỗi `L.polyline` trong `_buildCableLines` cần lưu reference đến `row`:
```javascript
const line = L.polyline([from, to], { ... });
line._cableRow = r;   // reference đến row gốc trong loadedData
line.addTo(_cableLayerGroup);
if (_cableEditMode) _attachCableEditHandler(line);
```

**`_attachCableEditHandler(line)`:**
```javascript
function _attachCableEditHandler(line) {
    line.setStyle({ cursor: 'pointer', weight: 4, opacity: 1 });
    line.on('click', e => {
        L.DomEvent.stopPropagation(e);
        _showCableContextMenu(e.latlng, line._cableRow);
    });
}
```

**`_showCableContextMenu(latlng, row)`:**
```javascript
// Dùng L.popup() có HTML 2 nút: Xóa + Đổi điểm gốc
// Xóa: row[14]=''; row[15]=''; syncRowToGAS(row,{silent:true}); _rebuildCables()
// Đổi điểm gốc: đóng popup, vào pickParentMode(row)
```

**`pickParentMode(row)` — chọn trụ cha mới:**
```javascript
// Hiện toast: "Click vào trụ/tủ để đặt làm điểm gốc cáp. [Hủy]"
// map.on('click') một lần → tìm marker gần nhất trong bán kính 30px
// Nếu tìm thấy: row[14] = markerName; row[15] = haversineM(...); syncRowToGAS; _rebuildCables()
```

**`_rebuildCables()`** — redraw cáp sau mỗi thao tác edit:
```javascript
function _rebuildCables() {
    _buildCableLines(_filterRowsByTuSet(_selectedTus));
    if (_cableEditMode) {
        _cableLayerGroup.eachLayer(l => { if (l._cableRow) _attachCableEditHandler(l); });
    }
}
```

---

#### 4.5 — Tính tự động khoảng cách cáp (Haversine)

**Mục tiêu:** Khi người dùng chọn `Marker gốc` trong popup chỉnh sửa marker, tự động tính khoảng cách Haversine từ trụ con → trụ cha và điền vào ô `Khoảng cách (m)`. Giảm nhập tay, tránh sai số đo thực địa.

**Công thức Haversine:**
```javascript
function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2)**2 +
              Math.cos(lat1 * Math.PI/180) * Math.cos(lat2 * Math.PI/180) * Math.sin(dLon/2)**2;
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
}
```

**Điểm gọi:** `onchange` của input `Marker gốc` trong popup → tìm lat/lon của trụ cha trong `loadedData` → tính haversine → điền vào input `Khoảng cách`.

---

#### 4.6 — Nhớ field modal bằng localStorage

**Mục tiêu:** `pdCVPhuTrach`, `pdCSKhuVuc`, `pdNguoiLap` không reset khi đóng/mở modal.

**Thiết kế:**
- `openPrintDrawingModal()`: sau khi điền defaults, đọc `localStorage.getItem('pd_cv')` v.v. nếu input còn trống
- `exportDrawingPDF()` / `openPrintPreview()`: lưu 3 field vào localStorage trước khi dùng
```javascript
localStorage.setItem('pd_cv', cvPhuTrach);
localStorage.setItem('pd_ks', csKhuVuc);
localStorage.setItem('pd_nl', nguoiLap);
```

---

#### 4.7 — Đồng bộ lại `banve-mau.html`

**Vấn đề:** `banve-mau.html` là bản preview tĩnh, hiện đã lệch so với `_showPrintOverlay()` thực tế:
- Thiếu dải tiêu đề top (BẢN VẼ SƠ ĐỒ TUYẾN...)
- Title block cũ (2 hàng) chưa phản ánh cấu trúc 4 hàng mới
- Thiếu stats div (tổng trụ/cáp)

**Cần làm:** Rewrite `banve-mau.html` để khớp với HTML được `_showPrintOverlay()` tạo ra.

---

#### 4.8 — Validate vòng lặp cáp (cycle detection)

**Vấn đề:** Nếu trụ A có `Marker gốc` = B và B có `Marker gốc` = A → `_buildCableLines()` vẽ 2 đoạn nhưng không lỗi, sơ đồ sai.

**Giải pháp:** Trước vòng lặp vẽ cáp, chạy DFS detect cycle:
```javascript
function _hasCycle(rows) {
    const parent = {};
    rows.forEach(r => { if (r[14]) parent[String(r[1])] = String(r[14]); });
    for (const start of Object.keys(parent)) {
        const visited = new Set();
        let cur = start;
        while (cur && parent[cur]) {
            if (visited.has(cur)) return true; // cycle
            visited.add(cur);
            cur = parent[cur];
        }
    }
    return false;
}
```
Nếu phát hiện cycle → `displayError('Phát hiện vòng lặp cáp — kiểm tra lại Marker gốc')` + không vẽ.

---

#### 4.9 — Tách footer và title block (khung chú thích & khung tên) hở ra ✅ đã implement (2026-06-17)

**Vấn đề hiện tại:** Footer (`left:0; width:37.5%`) và title block (`right:0; width:62.5%`) **chạm sát vào nhau** tại biên 37.5%/62.5% — trông như một khối liền, không có khoảng nghỉ thị giác. Bản vẽ kỹ thuật chuẩn thường tách 2 khung này bằng khoảng trắng.

**Thiết kế:**

```
┌──────────────── Print frame (inset:14px) ─────────────────────┐
│                                                                 │
│              BẢN ĐỒ + cáp + marker                             │
│                                                                 │
│ ┌── Footer ──┐                  ┌──── Title block ──────────┐ │
│ │ Bảng ký hiệu│       ← gap →    │ TT QLGT │ Phó GĐ │ ...   │ │
│ │ 💡 Trụ STK 5│      (~16-20px)  │                          │ │
│ │ ─── Cáp  60m│                  │                          │ │
│ └────────────┘                  └──────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

**Implement:**
```javascript
// Hiện tại:
// footer:  left:0; bottom:0; width:37.5%
// title:   right:0; bottom:0; width:62.5%

// Sau khi tách (giả định gap 16px + margin frame 8px):
// footer:  left:8px;  bottom:8px; width:calc(37.5% - 16px);  // 8px gap left + 8px gap mid
// title:   right:8px; bottom:8px; width:calc(62.5% - 16px);  // 8px gap mid + 8px gap right
// → gap giữa 2 khung = 16px (background xám/trắng lộ ra)
```

**Lưu ý:**
- 2 khối vẫn giữ `border: 2px solid #1e293b` (không còn `border-left:none` / `border-right:none` cho cạnh trong vì giờ tách rời)
- Background giữa 2 khung = background của print frame (trắng) → thấy rõ vùng tách
- Có thể bo góc nhẹ `border-radius: 3px` cho mỗi khối thay vì khung hộp vuông

---

#### 4.10 — Hiển thị tất cả đối tượng trong bảng ký hiệu (auto-fit hoặc multi-column) ✅ đã implement (2026-06-17)

**Vấn đề hiện tại:** Footer fixed height 110px. Với 6 loại marker + 1 cáp = 7 hàng × ~26px (icon 38px tall) → **overflow:hidden** ẩn 5 hàng cuối. User chỉ thấy 2-3 loại đầu, không thấy đủ.

**3 hướng giải quyết** — chọn 1 hoặc kết hợp:

##### A. Auto-fit height (động theo số loại)

Tính số rows cần thiết → set `min-height: 110px`, cho phép cao hơn nếu cần:

```javascript
const N = usedTypes.length + 1; // +1 cho cáp
const headerH = 22, rowH = 26, paddingV = 8;
const neededH = headerH + N * rowH + paddingV;
const footerH = Math.max(110, Math.min(neededH, 220)); // clamp 110-220px
```

**Sync với title block:** title block cũng đổi `height` theo footer (đối xứng visual). Hoặc title block giữ 110px, footer mở rộng lên trên (thay vì xuống dưới).

##### B. 2-column layout khi >5 loại

Nếu N > 5 → tự động chia legend thành 2 cột bên trong cùng vùng 37.5% × 110px:

```
┌── BẢNG KÝ HIỆU ──────────────────────────────┐
│ Ký hiệu | SL | ĐV │ Ký hiệu  | SL | ĐV       │
├─────────┼────┼────┼──────────┼────┼──────────┤
│ 💡 STK  │ 5  │ trụ│ 🗄 Tủ nổi│ 1  │ tủ       │
│ 🎆 TT   │ 3  │ trụ│ 🗄 Tủ ngầm│ 2 │ tủ       │
│ 💡 HTLT │ 2  │ trụ│ ─── Cáp  │ 60 │ m        │
│ 💡 TTLT │ 4  │ trụ│           │    │          │
└────────────────────────────────────────────────┘
```

CSS: `column-count: 2` hoặc table với colspan/rowspan logic.

##### C. Compact rows (icon nhỏ hơn)

Giảm icon size còn 14×20 (gần kích thước cũ trước khi sửa) → mỗi row chỉ ~16px → 7 rows × 16 = 112px, sát fit 110px.

Trade-off: icon kém nhận diện hơn icon trên map.

**Khuyến nghị:** Kết hợp **A** (chính) + fallback **C** (nếu N > 8):
- N ≤ 5: 110px fixed, icon đầy đủ
- N 6-8: auto-fit lên 160-180px
- N > 8: ép về 180px + compact icons

---

#### 4.11 — Phân loại cáp (cáp ngầm vs cáp nổi) ✅ đã implement (2026-06-17)

**Vấn đề hiện tại:** Tất cả cáp vẽ chung 1 kiểu nét đứt xanh (`dashArray: '7 5'`). Không phân biệt cáp ngầm/nổi như bản vẽ kỹ thuật chuẩn.

**Quy ước ký hiệu (gợi ý theo TCXDVN/IEC):**

| Loại | Ký hiệu trên bản vẽ | dashArray (Leaflet) | Màu |
|---|---|---|---|
| **Cáp nổi** | Nét liền hoặc dash dài | `'10 4'` hoặc `null` (liền) | `#1e40af` xanh đậm |
| **Cáp ngầm** | Nét đứt khoảng + chấm | `'2 3 8 3'` (dash-dot) | `#dc2626` đỏ nhạt |

**Thay đổi data model:**

Thêm cột **23** vào sheet `DanhSachTru`: `Loại cáp` — value `'ngam'` / `'noi'` / `''` (default).

Update CLAUDE.md "Cấu trúc cột" thành **23 cột** + thêm vào `FIELD_MAP` của GAS:
```javascript
'loaiCap': 'Loại cáp',  // key payload JS
```

Mỗi marker khi có `row[14]` (Marker gốc) cũng có `row[22]` (Loại cáp) tương ứng — đoạn cáp NỐI giữa parent → child sẽ dùng style của child's `loaiCap`.

**UI nhập liệu:**

Trong popup marker, nhóm "Cáp Trụ/tủ gốc + Cách (m) + Loại cáp":
```html
<select id="markerLoaiCapSelect">
    <option value="">— Chọn loại cáp —</option>
    <option value="noi">Cáp nổi</option>
    <option value="ngam">Cáp ngầm</option>
</select>
```
Đặt cùng hàng với input "Khoảng cách" để compact.

**Update `_buildCableLines(rows)` và `_buildPrintCableSvg(rows)`:**

```javascript
const CABLE_STYLE = {
    noi:  { color: '#1e40af', dashArray: '10 4',    label: 'Cáp nổi'  },
    ngam: { color: '#dc2626', dashArray: '2 3 8 3', label: 'Cáp ngầm' }
};
const style = CABLE_STYLE[String(r[22] || 'noi')] || CABLE_STYLE.noi;
L.polyline([from, to], {
    color: style.color, weight: 2.5,
    dashArray: style.dashArray, opacity: 0.8
});
```

Cùng logic apply cho SVG inline (`stroke` + `stroke-dasharray`).

**Update legend:**

Tính riêng `cableCountNoi`, `cableCountNgam`, `totalCapNoi`, `totalCapNgam`:
```javascript
rows.forEach(r => {
    if (!r[14]) return;
    const type = String(r[22] || 'noi');
    const len = distance(r);  // logic Haversine fallback như cũ
    if (type === 'ngam') { cableCountNgam++; totalCapNgam += len; }
    else                 { cableCountNoi++;  totalCapNoi  += len; }
});
```

Thêm 2 hàng vào bảng ký hiệu (thay vì 1 hàng "Cáp nguồn"):
```
─── Cáp nổi    1234 m
─── Cáp ngầm    567 m   (đỏ + dash-dot)
```

**Migration:** Marker hiện có `row[14]` nhưng không có `row[22]` (cũ) → default `'noi'`. App vẽ như cũ (không break).

**Liên quan các tính năng khác:**
- **DXF export** (`createDxfForMarkers`): có thể dùng layer/linetype riêng cho mỗi loại cáp
- **Excel báo cáo**: thêm cột "Loại cáp" trong sheet Chi tiết

---

#### Lưu ý vận hành quan trọng

| Việc cần làm | Lý do | Ưu tiên |
|---|---|---|
| ~~Bump sw.js v5 → v6~~ | ✅ Đã bump lên v6 | — |
| **Redeploy GAS New version** | Fix `findRowNum` dùng `oldTenTru` + `buildFieldValues` skip `oldTenTru` — bắt buộc để sửa tên trụ không tạo row mới | 🔴 Cao |
| ~~Sync banve-mau.html~~ | ✅ Đã rewrite đồng bộ với `_showPrintOverlay()` | — |
| ~~Implement 4.4.1 + 4.4.2~~ | ✅ Đã implement | — |
| ~~Fix edit marker mode~~ | ✅ `_editingRow` state, double-listener, geocode cancel | — |
| ~~Fix SVG cable PDF offset~~ | ✅ `_buildPrintCableSvg` thay L.polyline | — |
| ~~Fix aspect ratio PDF~~ | ✅ Force `targetW` luôn áp dụng | — |

---

## Các pattern quan trọng

### UI layout — mọi control tập trung vào ☰ panel (2026-06-18)

Refactor lớn: **topbar chỉ còn nút hamburger**, gỡ hoàn toàn `#bottomActionBar` và widget MapTools bên phải bản đồ. Tất cả control tập trung vào modal `#controlsModal`.

**Thứ tự section trong ☰ panel** (từ trên xuống):
1. **User chip** — tên + nút đăng xuất + nút 🔑 đổi pass
2. **Tìm kiếm** — input `#searchInput` + nút 🔍 (chuyển từ topbar)
3. **Hành động nhanh** — [+ Thêm marker] [⏧ Lọc] (2 cột, đã gỡ nút "Lưu" duplicate)
4. **Điều hướng** — dropdown `#pages` chọn địa bàn
5. **Tỷ lệ bản đồ (A3)** — badge `Z <zoom>` + dropdown scale + display badge "Đang áp dụng 1:N"
6. **Thiết bị GPS** — 2 radio segmented horizontal (📱 Phone / 🛰 RTK)
7. **Vị trí & Đồng bộ** — [Chỉnh vị trí] [Cập nhật]
8. **Xuất dữ liệu** — 2×2 grid (Báo cáo / CAD / In bản vẽ / Sơ đồ cáp)
9. **GitHub Sync** — input path + [Lưu Excel] [Đẩy lên]

**Bootstrap modal focus trap**: nút mở overlay khác (Lọc, Thêm marker, Tìm kiếm) đều `closeControlsModal()` trước → tránh Bootstrap backdrop chặn input trong filter overlay.

**Compact CSS**: `.ctrl-section margin-bottom:8px`, `.ctrl-title margin-bottom:4px`, `.ctrl-divider margin:6px -16px`, `.ctrl-radio padding:5px 8px`.

**Đã gỡ**:
- `#bottomActionBar` (nút Vị trí + Thêm marker + Lọc + Lưu ở đáy màn hình)
- Nút "Vị trí" — user dùng widget zoom bên phải hoặc "Thêm marker" (auto get GPS)
- `--bottombar-h: 0px` để map dùng full chiều cao

### Chức năng xoay bản đồ — ĐÃ BẬT LẠI (2026-07-11)

Xoay 2D bằng CSS transform trên `.leaflet-map-pane`. Slider `[0°, 359°]` trong ☰ panel (section "Xoay bản đồ" ngay dưới "Tỷ lệ bản đồ").

**UI trong ☰ panel**:
- Slider 0-359° + nút `↺ 0°` reset
- 4 nút quick snap: `B (0°)` `Đ (90°)` `N (180°)` `T (270°)`
- Badge `panelRotDisplay` hiển thị góc hiện tại (xanh dương, monospace)

**Handlers**:
- `_onRotSliderChange(v)` — wire slider oninput
- `_setRotation(angle)` — 4 nút hướng
- `_resetRotSlider()` — nút ↺

**Core (index.html)**:
- `_applyMapRotation(angle)` — set CSS `transform: rotate(θ)` trên `.leaflet-map-pane`
- `_applyRotationCore(angle)` — helper thực thi (gọi cả trong hook)
- `_clearMapRotation()` — reset về 0
- `_installRotationHook()` — hook 1 lần `map.on('move viewreset zoomanim')` re-apply rotation, vì Leaflet ghi đè `pane.style.transform` khi pan/zoom
- `_setRotationTileBuffer(active)` — monkey-patch `L.GridLayer.prototype._pxBoundsToTileRange` để mở rộng bounds 60% mỗi bên khi rotate → tránh tam giác trắng ở 4 góc chéo

**2 bug quan trọng đã fix**:

1. **Origin lệch tâm**: dùng `L.DomUtil.getPosition(pane)` thay vì `pane.getBoundingClientRect()`. `getBoundingClientRect()` của pane đã rotate trả về AABB của hình xoay (rộng và lệch) → tính origin sai. `L.DomUtil.getPosition` trả translate Leaflet đã lưu, không bị CSS rotate ảnh hưởng.
   ```js
   const panePos = L.DomUtil.getPosition(pane);
   const size = map.getSize();
   const ox = size.x/2 - panePos.x;
   const oy = size.y/2 - panePos.y;
   pane.style.transformOrigin = `${ox}px ${oy}px`;
   ```

2. **Mất tile 4 góc**: Leaflet chỉ load tile trong viewport gốc; sau rotate, diagonal = √2 cạnh → 4 tam giác chưa có tile. Fix: monkey-patch `_pxBoundsToTileRange` mở rộng 60% mỗi bên khi rotate. Reset về gốc (`_origPxBoundsToTileRange`) khi rotation = 0.

**Limitation đã biết** (Leaflet không "biết" mình bị rotate):
- Click bản đồ để thêm marker → `containerPointToLatLng` không tính rotation → lat/lon lệch
- Kéo marker → drop tại vị trí sai so với con trỏ
- Label tên tủ (zoom cao) → chữ xoay theo, khó đọc

**Print flow tương thích**: `pdRotation` vẫn hidden = 0. Print luôn north-up. User rotate map chỉ để xem, khi export PDF tự unrotate.

### Chỉnh sửa marker — `_editingRow`

`saveMarkerPopup()` dùng biến `_editingRow` để phân biệt chế độ:
- **`_editingRow = null`** → thêm mới: `loadedData.push(newRow)`, tạo marker mới trên map
- **`_editingRow = row`** → sửa: cập nhật row in-place (giữ `row[0]` = ID), xóa marker cũ, tạo marker mới

`openEditMarker()`:
1. Set `_editingRow = _currentPopupRow` trước khi gọi `showMarkerPopupAt()`
2. Hủy geocoding ngay (`_pendingGeocodePromise = Promise.resolve(null)`) — dùng dữ liệu row
3. setTimeout 80ms: điền toàn bộ field từ row, khôi phục ảnh cũ, pre-select baseSelect khớp `row[14]`

`hideMarkerPopup()` reset `_editingRow = null`. Capture `const rowRef = _editingRow` và `const editOldName = oldName` trước khi gọi `hideMarkerPopup()`, rồi gọi `syncRowToGAS(rowRef, { oldTenTru: editOldName })`.

**Bug fix — sửa tên trụ tạo row mới:** Marker vừa thêm (chưa reload CSV) có `row[0] = ''`. Nếu sửa tên, GAS không tìm được bằng ID lẫn tên mới → `appendRow`. Fix: client gửi `oldTenTru` (tên cũ), GAS dùng `data.oldTenTru || data.tenTru` cho name-fallback. `oldTenTru` được skip trong `buildFieldValues` (không ghi vào sheet).

`syncRowToGAS(row, opts)` nhận:
- `opts.silent` — tắt toast khi batch
- `opts.oldTenTru` — tên cũ trước khi sửa, để GAS tìm đúng hàng khi ID chưa có

### Dropdown Marker gốc — `markerBaseSelect`

- `normalizeMarkerBaseName(name)`: `replace(/[_\s\-]*\d+$/, '')` — strip `_NNN` ở cuối (kể cả dấu gạch dưới) để `VTS_H232VTS_19` → basename `VTS_H232VTS` khớp với tủ `VTS_H232VTS`
- `_fillBaseSelect()` thêm 3 nhóm theo thứ tự (Set `addedIdx` chống duplicate):
  1. **Tủ điều khiển** (`markerCabinetInput.value`) gắn nhãn `[tủ]`
  2. **Cùng basename** với tên đang nhập
  3. **Cùng tủ điều khiển** (khác basename) gắn nhãn `[cùng tủ]` — build từ `cabinetByName` map của `loadedData[*][1] → loadedData[*][7]`
- Khi `baseSelect` thay đổi → tự sync sang `markerGocInput` + tính khoảng cách Haversine vào `markerKhoangCachInput`
- Gọi `_fillBaseSelect()` từ `oninput` của cả `nameInput` và `cabinetInput`

### Chọn trên bản đồ — dấu ngắm ⊕ (v213)
Nút "Chọn trên bản đồ" trong form marker: `setMarkerToPickOnMap()` hiện dấu ngắm đỏ cố định giữa bản đồ (`#pickCrosshair`, CSS `src/styles/app.css`), đưa vị trí đang có vào tâm (zoom ≥ 18). Kéo bản đồ → toạ độ tâm hiện trên thanh hướng dẫn; **✓ Chọn** (`confirmPickOnMap`) lấy `map.getCenter()`; chạm thẳng bản đồ vẫn lấy điểm chạm. Cả hai đi qua `_finishPickOnMap(lat,lng)`. Test `tests/pick-crosshair.test.mjs`.

### Nền tối cho thanh/nhãn chữ trắng — `--inverse-bg` (v213)
⚠ KHÔNG dùng `background:var(--text)` làm nền tối: ở chế độ tối `--text` là màu sáng → chữ trắng trên nền trắng (lỗi thật thanh "Chọn trên bản đồ"). Dùng `--inverse-bg` / `--inverse-fg` / `--inverse-muted` (tối ở cả 2 chế độ, tương phản ≥ 7). Test `tests/inverse-contrast.test.mjs` chặn tái phát.

### Cập nhật từ Excel — báo lỗi từng dòng (v216)
`_confirmEditExcelUpdate` (data-tools.js) gọi `syncRowToGAS(row,{silent:true})`; lý do lỗi lấy ở `syncRowToGAS.lastError` (forbidden / phiên hết hạn / lỗi GAS) → gom theo lý do, báo + alert; 3 dòng liền cùng lỗi thì dừng. Vẽ lại marker tìm theo **ID** (tên trụ trùng giữa các tủ). `_excelLocaleMangled`: số thập phân bị Excel vùng VN đổi thành "14.245.954.…" → giữ giá trị gốc, không tính là thay đổi. Test `tests/edit-excel-errors.test.mjs`.

### Auto MST — trụ sát tim đường không tính băng đường (v217)
`_mstRoadCrossCounter` (src/core/mst.js): bỏ qua điểm cắt nếu 1 trong 2 trụ cách đoạn tim < `SIDE_MIN` = 3 m (không rõ ở bên nào).
Lỗi thật Tân Khai: trụ cách đều 30 m nằm sát tim OSM lệch xen kẽ ±1 m → bật "Tránh băng qua đường" thì cáp nhảy cóc 60 m. Test `tests/mst-road-onaxis.test.mjs`.

### Mã QR trụ = thông tin đầy đủ + link (v218)
`_mqQrText(row, link, {typeLabel,stateLabel})` (marker-qr.js, `@@MARKERQR`): QR chứa chữ nhiều dòng (tên, ID, loại, tủ, đèn, pha, PE, địa chỉ, toạ độ, VN2000, cáp, trạng thái, ghi chú) + **link ở dòng cuối** (`?view=&m=`, bỏ t/k/p). Không đưa Người KS, link ảnh. `_mqQrTryLevels`: mức M → L → chỉ link (qrcodejs tràn dung lượng ném lỗi). Quét Zalo/Android thấy hết chữ không cần mạng. Nhãn in 46 mm (QR ~phiên bản 19).
**v219**: ⚠ `qrcode.min.js` trên cdnjs/jsdelivr tính sai độ dài UTF-8 → mọi chữ có dấu "code length overflow" (v218 luôn rơi về chỉ link). `_loadShareQrLib` nạp **`lib/qrcode.js`** (bản gốc chưa nén, MIT, pre-cache SW) trước, CDN chỉ dự phòng — đừng đổi lại sang `.min.js`. Không vừa thì rút dần: `_mqQrTexts` = [đầy đủ, gọn (tên/ID/loại/tủ/đèn/địa chỉ/toạ độ/trạng thái), tối thiểu (tên/tủ/đèn)], mỗi bản thử M→L, cuối cùng mới chỉ link (`_mqQrTryLevels` trả `text|short|link`). Đã kiểm giải mã ngược bằng jsQR: bản đầy đủ ~600 byte = phiên bản 19 mức M.

### RTK sai số lớn — hỏi trước khi dùng (v220)
`_confirmPoorFix(acc, mode)` (index.html, cạnh `formatAccuracy`): chế độ RTK mà sai số > `RTK_CONFIRM_MAX_M` = 0,5 m → `confirm()` "Vẫn dùng vị trí này?"; Hủy thì giữ vị trí cũ / chạm bản đồ để chọn. Gọi ở 3 chỗ lấy GPS cho marker: `startAddMarker`, nút "Vị trí hiện tại", `useBgGpsPosition` — sau kiểm ngưỡng `_gpsAccThreshold`. Chế độ phone không hỏi. Ca thật Hung/D17: báo RTK nhưng SPS ±14 m → trụ lệch ~30 m. ⚠ Cột "Độ chính xác" (row[23]) lưu sai số của **lần lấy GPS cuối**, kể cả khi vị trí là chọn trên bản đồ. Test `tests/gps-poor-fix-confirm.test.mjs`.

### Bỏ Mapbox (v221)
Lớp nền Mapbox Streets (token `pk.…` lộ trong mã, hay 403) đã gỡ hẳn khỏi `initializeMap()` và danh sách lớp nền. Nền mặc định = **Google Maps**. Test `tests/no-mapbox.test.mjs` chặn đưa lại.

### Số hóa 3D — lõi pole3d + DXF 3D (v222)
Lõi thuần `src/core/pole3d.js` (khối `@@POLE3D`, không DOM/Leaflet): `p3dPoleModel(row,{project,heading})`, `p3dHeadingFromRoad`, `p3dCableModel`, `p3dBuildScene(rows,{project,roadIndex,resolveParent})`.
Hệ mét x Đông / y Bắc / z lên; azimuth 0 = Bắc, theo chiều kim. Chiều cao [27] trống → mặc định `P3D_DEFAULTS.poleHeight` (STK 8 · trang trí 4 · HTLT 8,5 · TTLT 12) + `heightSource`.
Mức 1: ô `#cgExport3d` (modal Xuất CAD, mặc định tắt, `cg_export_3d`) → thêm `…-3D.dxf` (`src/features/dxf3d.js`, `_generate3dDxf`): R12, LINE/3DFACE/POLYLINE 3D (70=8)/POINT/TEXT, layer `3D_*`, cáp ngầm z −0,7, nền OSM z 0 tái dùng `_osmPrefetch`.
Mức 2 (xem 3D) / mức 3 (glTF/IFC) đọc `docs/design-3d.md`. Test `tests/pole3d.test.mjs`, `tests/dxf3d-export.test.mjs`.

### Xem 3D trong app (mức 2)
Nút `#btnView3d` "🧊 Xem 3D" (☰ → Xuất dữ liệu) → `openView3D()` (`src/features/view3d.js`): lớp phủ `#view3dOverlay` toàn màn hình, bản đồ 2D không bị đụng; `closeView3D()` / Esc giải phóng WebGL.
Dòng = `loadedData` lọc theo `_activeFilters` (`_v3dFilterRows`, bỏ tầng zoom chỉ-tủ); > `V3D_MAX_OBJECTS` = 3000 → chỉ lấy trong khung nhìn bản đồ, vẫn quá thì 3000 điểm gần tâm (`_v3dLimitRows`, báo trên thanh trên).
Phần thuần khối `@@VIEW3D` (`_v3dBuildSceneData(rows,{colorMode,osmData,resolveParent})` → poles/arms/heads/cabinets/cables/roads/buildings/legend, mét cục bộ `p3dLocalProjector`) — dùng lại `p3dBuildScene`, không viết lại hình học.
three.js **0.160.1** nạp lười bằng `import()` ESM (`_v3dLoadThree`, jsdelivr → unpkg), KHÔNG có thẻ `<script>` three trong index.html. InstancedMesh cho thân trụ/cần/đầu đèn/tủ/nón sáng; đường + nhà gộp 1 BufferGeometry; ~10–15 draw call bất kể số trụ.
Màu theo trạng thái [29] (`V3D_STATE_STYLES`, thu_can/udc gộp `thu_kem`, moi_* chi tiết → `moi_khac`) hoặc theo tủ (`_v3dCabinetColors`, nhớ `v3d_color`). Trụ chiều cao giả định ([27] trống) = mờ + chấm rỗng.
Nền OSM tải SAU khi cảnh hiện (`_cgFetchOsm` → dựng sẵn/Overpass); lỗi mạng chỉ báo nhẹ. Màu cảnh = biến `--v3d-*` (có bản tối); nút Đóng/thanh trạng thái dùng `--inverse-bg`.
Chọn trụ = khoảng cách màn hình tới đoạn chân→đỉnh (≤ 22 px), không raycast. Test `tests/view3d.test.mjs`.

### Bản sao số glTF/IFC (mức 3)
Modal Xuất CAD → nhóm **🧊 Bản sao số: [GLB] [IFC]** (`_cgExportTwin(fmt)`, `src/features/twin3d.js`) — cùng bộ lọc/kinh tuyến/offset/OSM; cảnh lấy qua `_d3PrepareScene(opts)` (dxf3d.js, dùng chung với DXF 3D).
Khối thuần `@@TWIN3D`: `twinGlb(scene, meta)` → `Uint8Array` (tự ghi GLB, X Đông · Y lên · Z −Bắc, gốc = `twinOrigin` làm tròn mét, gốc VN-2000 + lat/lon + KTT/offset trong `asset.extras`); `twinIfc(scene, meta)` → STEP IFC4.
IFC: Project → Site (RefLat/Lon, `IfcMapConversion` + `IfcProjectedCRS` VN-2000) chứa trụ `IfcMember .POST.` (gom cần `IfcMember .USERDEFINED.` + `IfcLightFixture`), tủ `IfcElectricDistributionBoard`, cáp `IfcCableSegment` (Axis polyline + `IfcSweptDiskSolid`); mỗi tủ [7] = `IfcDistributionCircuit .LIGHTING.`.
Thuộc tính (`twinProps`, 36 trường) = glTF `node.extras` = Pset **`LS_LightingSurvey`** (không dùng tiền tố `Pset_` — dành cho buildingSMART; khoá `idTru` chứ không `id` — `get_psets` của ifcopenshell chèn khoá `id`).
⚠ GlobalId = `twinGuid('obj:<ID>/pole' …)` tất định — đổi khoá là đổi GUID ở mọi lần xuất sau. Test `tests/twin3d.test.mjs` (`TWIN_OUT=<dir>` ghi file mẫu); đã soát `gltf-validator` 0 lỗi, `ifcopenshell.validate` (express rules) 0 lỗi.

### Khống chế dung lượng ảnh lưu (v223)
Ảnh khảo sát ≤ `IMG_MAX_BYTES` = 300 KB/ảnh (đo 12/2026: TB 540 KB, max 1 MB). `_imgFitBytes(encode, longSide, opts)` (index.html, cạnh `IMG_MAX_SIDE`): hạ chất lượng JPEG theo `IMG_QUALITIES` (0,82→0,5) trước, chưa đủ mới thu cạnh dài ×0,85 dần về `IMG_MIN_SIDE` = 1024; không đạt thì trả bản nhỏ nhất. `resizeImageDataUrl` luôn xuất JPEG (PNG → nền trắng); `_stampImageDataUrl` (ghi chữ lên ảnh) chỉ hạ chất lượng, ⚠ không mã hoá lại 0,85 cố định (ảnh phình lại). Ảnh đã lưu trên Drive không bị nén lại. Test `tests/image-size-cap.test.mjs`.

### Popup marker co giãn theo màn hình + thanh trạng thái lưu (v224)
**Popup**: lỗi thật Samsung S24 — popup cao hơn khung bản đồ → autoPan đẩy bản đồ, popup "văng" khỏi màn hình. `_popupFitSize(mapW,mapH)` (index.html, cạnh `syncRowToGAS`): rộng = khung − 24 (220…320), cao tối đa = khung − `POPUP_PAD_TOP` 64 (nút ☰) − `POPUP_PAD_BOTTOM` 60 (chừa mũi nhọn + icon trụ) − 22. `_applyPopupFit(popup)` ghi `--pc-w`/`--pc-maxh` lên `#map` mỗi lần mở + khi `map` `resize`; CSS `.leaflet-popup-content` đọc 2 biến, `overflow-y:auto` (cuộn trong popup). `bindPopup('', _popupOptions())` — autoPanPadding khớp các hằng trên. Nút `.pc-btn` trong popup cho xuống dòng.
**Lưu marker**: `_saveTracked(row, opts, logType, logDetail)` (`src/features/save-status.js`, khối `@@SAVESTATUS`) — thanh `#saveStatusBar` "⏳ Đang lưu … đừng tắt app" → "✓ Đã lưu" (ẩn sau 3,5 s) / "⚠ Chưa lưu được …: lý do" + **Thử lại** / ảnh lỗi (warn) / phiên hết hạn (auth, hàng đợi `_authFlushRetry` báo lại qua `_ssAfterAuthRetry`). ⚠ Nhật ký `edit` CHỈ ghi khi sheet xác nhận (lỗi thật 11/12 Goi2: ~50 trụ có nhật ký nhưng không lên sheet). Marker chưa lưu: viền đỏ nét đứt `.ss-unsaved`; còn việc chưa lưu → `beforeunload` hỏi lại. `syncRowToGAS` dùng `_fetchTimeout` (60 s dòng / 120 s ảnh) và đặt `syncRowToGAS.lastWarn` khi ảnh không lên. Test `tests/save-status-popup.test.mjs`.

### ⚙ Cài đặt (v225)
Nút `#btnAppSettings` (bánh răng, cạnh nút 🔑 trong ☰) → `openAppSettings()` (`src/features/app-settings.js`, khối `@@APPSETTINGS`, nạp TRƯỚC script chính). Danh mục `APP_SETTINGS_SPEC`: `imgMaxSide` (1024/1280/**1600**/2048), `imgMaxKB` (150/**300**/500/800), `imgStamp` (**bật**), `rtkConfirmM` (0,1/**0,5**/1/2), `saveTimeoutS` (30/**60**/120; ảnh ×2), `popupScale` (0,9/**1**/1,15 → CSS `--pc-zoom`). Lưu theo máy `localStorage.app_settings`; `_appSettingsSanitize` chỉ nhận giá trị trong danh sách, còn lại → mặc định.
index.html khởi tạo `IMG_MAX_SIDE`, `IMG_MAX_BYTES`, `RTK_CONFIRM_MAX_M`, `SAVE_TIMEOUT_ROW_MS/IMAGE_MS` là `let` bằng `appSetting(…)`; `_applyAppSettings()` gán lại khi Lưu. ⚠ Thêm thông số mới: thêm vào `APP_SETTINGS_SPEC` + gán trong `_applyAppSettings` (bọc try — biến `let` của script chính chưa khai báo lúc module nạp). Ngưỡng/thời gian chờ GPS vẫn là thanh trượt ở mục "Thiết bị GPS". Test `tests/app-settings.test.mjs`.

### Lưu file trên iPhone — `_fsSave` (v226)
iOS (Safari + PWA mở từ màn hình chính) bỏ qua `<a download>` với blob → "Xuất bản vẽ" không ra file. `src/features/file-save.js` (khối `@@FILESAVE`, nạp TRƯỚC script chính): `_fsSave(blob, name)` — máy tính/Android tải như cũ (thu hồi URL sau 60 s, ⚠ không 100–500 ms: Safari hỏi "Tải về?" rồi mới đọc blob); iOS dùng `navigator.share({files})` → "Lưu vào Tệp". Dựng file lâu làm hết thao tác chạm (NotAllowedError) → thẻ `#fileSaveSheet` "File đã sẵn sàng" [Lưu / Chia sẻ][Mở xem][Đóng]. iOS không có Web Share → mở file ra tab. `_saveBlob` (cad-export.js — mọi đường DXF/ZIP/BOM/GLB), In bản vẽ PDF (`doc.output('blob')`), `downloadTextFile`, báo cáo Excel/CSV, `XLSX.writeFile` → `_fsSaveXlsx` đều đi qua đây. ⚠ Xuất file mới: gọi `_saveBlob`/`_fsSave`, không tự tạo `<a download>`. Nút Xuất CAD không còn ẩn trên điện thoại. Test `tests/file-save.test.mjs`.

### Reverse geocoding không đồng bộ
```javascript
// _pendingGeocodePromise — tránh race condition khi drag marker liên tục
_pendingGeocodePromise = reverseGeocode(lat, lon);
// saveMarkerPopup() await promise này nếu vẫn còn pending
if (_pendingGeocodePromise) await _pendingGeocodePromise;
// openEditMarker() hủy geocoding để dùng dữ liệu row thay vì tra cứu lại
_pendingGeocodePromise = Promise.resolve(null);
```

### Đồng bộ marker đã kéo — `dirtyMovedRows`
`marker.on('dragend')` không gọi GAS ngay. Thay vào đó:
1. `updateMarkerCoordinatesInData()` cập nhật `row[2]`, `row[3]`, `row[13]` (capNhat) và `dirtyMovedRows.add(row)`
2. Nút **Cập nhật** trong modal → `pushMovedMarkersToSheet()` loop gọi `syncRowToGAS(row, {silent:true})` cho từng row, hiện badge số marker chờ + tiến độ "Đang cập nhật i/N..."
3. `dirtyMovedRows.clear()` mỗi khi reload data (CSV / Excel) để tránh stale references
4. `syncRowToGAS(row, opts)` nhận `opts.silent` để tắt toast khi batch + trả về `boolean`

### GitHub sync qua GAS proxy
Client không giữ token. Luồng:
1. Client tải CSV từ `KHAOSAT_CSV_URL`
2. Client tạo Excel base64 (ExcelJS → fallback XLSX.js)
3. Client POST `{ action: 'upload_to_github', path, content }` lên GAS
4. GAS đọc `GITHUB_TOKEN` từ Script Properties → gọi GitHub API

### Ảnh — Google Drive URL migration (2026-07-11)

**Vấn đề**: Google Drive **đã deprecate URL format `drive.google.com/uc?export=view&id=<ID>`** từ 2024 — thẻ `<img>` không load được, hiện placeholder.

**Fix**: Helper global `_migrateDriveUrl(url)` transparent chuyển đổi khi RENDER:
```js
function _migrateDriveUrl(url) {
    if (!url || typeof url !== 'string') return url;
    const m = url.match(/drive\.google\.com\/uc\?export=view&id=([\w-]+)/);
    if (m) return 'https://lh3.googleusercontent.com/d/' + m[1];
    return url;
}
```
- `drive.google.com/uc?export=view&id=X` → `lh3.googleusercontent.com/d/X`
- Data trong sheet **KHÔNG bị sửa** — chỉ migrate lúc display

**Áp dụng ở 2 chỗ**:
| Vị trí | Chức năng |
|---|---|
| `createMarkerPopupContent` | Popup marker — avatar chính + strip ảnh phụ |
| `openEditMarker` | Restore 3 slot khi Sửa marker |

**Upload mới**: GAS `handleImageUpload` đã dùng URL mới format (`lh3.googleusercontent.com/d/<fileId>`) upload lên folder Drive `1i32dWpWSSoW61MIUD1qDJZne2FBiofOr` qua `DriveApp.getFolderById()`.

### Tìm kiếm — text normalization
`searchMarkers()` (topbar → giờ trong ☰ panel) và `_filterTuOptions()` (filter tủ) dùng chung 2 helper:

- **`normalizeText(text)`** — chuẩn hóa cơ bản:
  1. `replace(/đ/g,'d').replace(/Đ/g,'D')` — **thủ công trước NFD** (đ là base char, NFD không tách được)
  2. `.normalize('NFD').replace(/\p{Diacritic}/gu,'')` — bỏ dấu
  3. `.toLowerCase()`
- **`normalizeTextSearchable(text)`** — thêm `.replace(/[^a-z0-9]/g,'')` để bỏ mọi space + ký tự đặc biệt (`_`, `-`, `#`...).

Cả 2 hàm áp dụng cho:
- Topbar search (`searchMarkers`): tên trụ / ID / ghi chú — dùng `normalizeTextSearchable`
- Filter panel search tủ (`_filterTuOptions`): tên tủ — dùng `normalizeTextSearchable`
- Coord parse vẫn dùng `rawInput.trim()` (không normalize) để không phá tọa độ `lat,lon`.

Test: gõ `duongtranhungdao` → match `Đường Trần Hưng Đạo #5` (bỏ dấu, đ→d, bỏ space + #).

### Xuất CAD
DXF tọa độ VN-2000. Hàm `convertLatLonToVn2000(lat, lon)` → `{ x, y, zone }` (Gauss-Krüger, múi 6°, ellipsoid GRS80).
Cùng hàm này được dùng để tính cột `VN2000-X`, `VN2000-Y` khi lưu marker.

### Excel xuất báo cáo
2 sheet: **Chi tiết** (filtered rows) + **Tổng hợp** (count theo loại).

### Form nhập liệu marker — layout hiện tại

Input/select/textarea dùng `font-size: 16px` (bắt buộc — iOS auto-zoom nếu < 16px).

```css
.form-row { display: flex; gap: 8px; }
.form-row .form-group { flex: 1; }
.form-row .form-group.w2 { flex: 2; }
.form-row .form-group.w3 { flex: 3; }
```

Các nhóm field trong form:
- Loại đèn (w2) + Số lượng → 1 hàng
- Công suất (w2) + Mã PE → 1 hàng
- Đường + Phường / Xã → 1 hàng
- Cáp Trụ/tủ gốc (w3) + Cách (m) (w2) → 1 hàng

### Version hiển thị

`#dataVersionTag` — luôn visible, style pill xanh `#eff6ff / #2563eb`. Text mặc định `"Dữ liệu v—"`.
`_setDataVersion({major, minor, patch})` cập nhật text.

### Nhắc cập nhật phiên bản mới (2026-08)

**Mục tiêu**: User đang mở app trong tab lâu (hoặc PWA standalone) sẽ được nhắc khi có bản mới push lên GitHub Pages — tránh trường hợp dùng bundle cũ không có bugfix / feature mới.

**Cơ chế**:
1. **Baseline**: lần đầu `_loadDataVersion()` chạy (sau login), snapshot `_appLoadedVersion = {major, minor, patch}` từ `data/version.json` remote.
2. **Polling**:
   - `setInterval(10 phút)` khi tab visible
   - `visibilitychange` listener — check ngay khi user quay lại tab (nếu >5 phút từ lần fetch trước)
3. **Compare**: `_compareVersion(remote, _appLoadedVersion) > 0` → hiện banner
4. **Dismiss persistence**: `localStorage.dismissed_update_version = {major,minor,patch}` — không nhắc lại cho version đã dismiss (chỉ nhắc khi có version cao hơn dismissed)

**UI Banner** (`#updateBanner`):
- Position `fixed; top:0` full-width — gradient xanh #059669 → #10b981
- Slide-down animation 0.35s
- 2 nút: **🔄 Cập nhật** (`_applyUpdate`) + **Sau** (`_dismissUpdate`)
- Mobile-friendly: flex-wrap, message xuống dòng khi <640px

**`_applyUpdate()` — force update pipeline**:
1. `navigator.serviceWorker.getRegistrations()` → `.unregister()` tất cả SW
2. `caches.keys()` → `caches.delete()` tất cả cache
3. `location.reload()` — hard reload, browser fetch code mới từ network

**Không nhắc khi**:
- Tab hidden (tiết kiệm battery/network)
- User đã dismiss cùng version hoặc mới hơn
- Fetch fail (network offline) — silent

**Ví dụ flow**:
- User mở app lúc v1.0.75 → `_appLoadedVersion = {1,0,75}`
- Commit mới push → GitHub Action bump lên v1.0.76 → `version.json` update
- Sau 10 phút (hoặc khi user quay tab), poll → detect v1.0.76 > v1.0.75 → banner hiện
- User bấm "Sau" → `dismissed_update_version = {1,0,76}` → banner ẩn
- Commit tiếp bump v1.0.77 → poll → 1.0.77 > 1.0.76 (dismissed) → banner hiện lại
- User bấm "🔄 Cập nhật" → unregister SW + clear cache + reload → app load v1.0.77

### CSV & CAD Import — VN-2000 offset local grid (2026-08)

**Convention thống nhất cho cả 2 luồng import** (CSV & CAD DXF):
```
file_local = VN2000_chuẩn + (dE, dN)
→ chuẩn = file_local - (dE, dN)   (TRỪ TRƯỚC convert)
```

**Preset "📍 Tham Lương"** dùng cả 2 modal: `dE = -391.75m, dN = +223.86m` — đã verify với 10 điểm cặp C1.01-C1.10 (sai lệch 0.000m cả 2 chiều convert).

**LocalStorage keys RIÊNG** (linh hoạt khi 2 luồng có offset khác nhau):
- CSV: `csv_offset_e`, `csv_offset_n`
- CAD: `cad_offset_e`, `cad_offset_n`

**CAD offset — migration (2026-08)**:
- Convention cũ: `_cadMeta.offsetX/Y` — mét "Đông+/Tây-", CỘNG sau convert (`c.lat += offY/111320`)
- Convention mới: `_cadMeta.dE/dN` — mét "ΔE/ΔN local grid", TRỪ TRƯỚC convert (`x_std = p.x - dE`)
- Migration tự động trong `_loadCachedCad`: nếu cache có `offsetX/Y` → `dE = -offsetX_old; dN = -offsetY_old; delete offsetX/Y` → persist. Sign đảo dấu vì 2 convention cho cùng kết quả nhưng phương trình ngược.
- CAD input IDs `cadAdjOffsetX/Y` giữ nguyên DOM để không phá event handlers, nhưng semantics đã đổi (đọc dE/dN).

**CAD helpers** (mirror CSV):
- `_getCadOffset()` / `_onCadOffsetChange()` / `_restoreCadOffset()` — read + persist localStorage
- `_applyThamLuongOffsetCad()` — preset fill cho upload modal (`cadOffsetE/N`)
- `_applyThamLuongOffsetCadAdjust()` — preset fill cho adjust modal (`cadAdjOffsetX/Y`)

**CAD transform pipeline** (trong `_renderCadLayer` `_cvt`):
```js
const xStd = p.x - dE;
const yStd = p.y - dN;
const c = convertVn2000ToLatLon(xStd, yStd, zone, k0);
if (affine) return _applyAffineToLatLon(c.lat, c.lon, affine);  // P19 calibration
return c;
```

---

### CSV Import — VN-2000 / Lat-Lon / Local grid offset (2026-08)

Nút **📂 Nhập CSV tọa độ** trong ☰ panel section Xuất dữ liệu — nạp hàng loạt tọa độ từ file khảo sát ngoài (RTK, Total Station, AutoCAD, Nuwa) vào Google Sheet.

**Modal `#csvImportModal`** — 4 config sections + preview:

| Section | Nội dung |
|---|---|
| 📐 Định dạng tọa độ | Radio Auto / 🌐 Lat/Lon / 📍 VN-2000 — auto-detect hoặc ép format |
| 🔧 Chế độ import | Radio Tự động (match tên → update, không match → new) / Chỉ cập nhật / Thêm mới (luôn tạo ID mới) |
| Múi chiếu VN-2000 | Radio 3° CM=105.75° k0=0.9999 (HCM/BD/LA) / 6° CM=105° k0=0.9996 (cả nước) — chỉ hiện khi format VN-2000 |
| 🔀 Bù offset local grid | 2 input dE/dN (m) + nút preset **📍 Tham Lương** (-391.75, +223.86) — chỉ hiện khi format VN-2000. Auto save vào localStorage |
| Options thêm mới | Tủ điều khiển mặc định + Loại đèn — hiện khi mode ≠ update |
| Preview | 100 dòng đầu với Δ Haversine vs sheet cũ (cam khi >5m) |

**Helpers**:
- `_parseCsvSmart(text)` — auto-detect delimiter (`,`/`;`/`\t`), robust CSV parser
- `_parseFlexibleNumber(val)` — chấp nhận `10,757` (VN comma) + `10.757` (dot)
- `_normalizeLatLon(v, isLat)` — detect + fix Nuwa scaled integer (`107572360` ÷ 10⁷ → `10.7572360`)
- `_detectCsvFormat(rows)` — đọc header (regex Name/Lat/Lon/Northing/Easting/Accuracy/GPSMode) hoặc đoán từ dòng đầu (Lat ≤90 → WGS-84; N >100000 → VN-2000)
- `_onCsvFormatOverride()` — remap colMap khi user ép format, badge vàng "Ép format"
- `_getCsvOffset()` / `_onCsvOffsetChange()` / `_restoreCsvOffset()` / `_applyThamLuongOffset()` — offset local grid + persistence
- `_extractLatLon(row, zoneOpts, offsetOpts)` — convert từ CSV row. VN-2000: `E_std = E_csv - dE, N_std = N_csv - dN` rồi `convertVn2000ToLatLon(E_std, N_std, cm, k0)`
- `_confirmCsvImport()` — chia batch 50 markers/`batch_match_update`, retry 3× per chunk, progress bar, auto reload sau 2s

**Convention lưu VN-2000 vào sheet**:
- Cột 19 (X = Easting) và cột 20 (Y = Northing) luôn lưu **VN-2000 CHUẨN QUỐC GIA** (đã trừ offset)
- Marker draw dùng Lat/Lon chuẩn WGS-84 → ghim đúng vị trí trên bản đồ
- Local grid values không lưu — tránh mixing hệ tọa độ trong sheet

**Bù offset local grid — công thức**:
```
file_local = VN2000_chuẩn + (dE, dN)
→ chuẩn = file_local - (dE, dN)
```

Preset "📍 Tham Lương" (dE=-391.75m, dN=+223.86m) đã verify với 10 điểm cặp C1.01-C1.10 (file 1 VN-2000 vs file 2 Lat/Lon) — sai lệch **0.000m** cả 2 chiều convert. Fit qua LSF translation-only trên 10 điểm. Nếu dự án khác có local grid → user nhập dE/dN thủ công.

**Lưu ý bug tiềm ẩn đã fix (2026-07 cập nhật)**:
- `parseFloat("10,759269") = 10` (mất decimal) → **dùng `parseCoord()`** cho lat/lon từ sheet
- Sheet Google locale VN lưu `10,759269` (comma decimal) — mọi so sánh Δ Haversine phải qua `parseCoord`

**Kinh tuyến trục (v215)**: ô chọn `#csvCm` (104°30'…108°30', múi 3° k0 0,9999 + `6zone` = KTT 105° k0 0,9996), nhớ `csv_cm`. `_csvCmFromFileName` đọc KTT trong tên file (`10615`/`106-15`/`106°15'` → 106.25) → tự chọn; nếu khác 105°45' thì đặt offset lưới cục bộ về 0. Ca thật: Tân Khai (Bình Phước cũ, 106°15'). Test `tests/csv-cm.test.mjs`.

**Persistence localStorage**:
- `csv_offset_e`, `csv_offset_n` — auto save khi user đổi input, restore khi mở modal

---

## Tính năng 8: Tối ưu mobile

### Mục tiêu

App chạy mượt trên thiết bị Android/iOS tầm trung (RAM 3–4 GB, màn hình 360–414px). Giảm DOM node, giảm repaints, giảm JS computation khi render nhiều marker.

---

### 8.1 — Icon tối giản trên mobile

**Vấn đề:** `makeLampIcon` tạo SVG phức tạp (filter drop-shadow, cubic bezier arms) cho **mỗi marker**. Với 500+ marker, đây là bottleneck khi render.

**Giải pháp — Icon mobile đơn giản hơn:**

Detect mobile: `const isMobile = window.innerWidth <= 768 || /Mobi/i.test(navigator.userAgent)`

Khi `isMobile`:
- Bỏ `filter="url(#ls)"` (drop-shadow) trong SVG — tốn GPU nhất
- Dùng icon tối giản: chỉ cột thẳng + chấm tròn thay vì cần cong + hộp đèn
- Kích thước nhỏ hơn: 18×32px (giảm DOM area)
- Không hiển thị badge `2L100` ở zoom < 16 trên mobile

```javascript
function makeLampIconMobile(color) {
    return L.divIcon({
        className: '',
        html: `<svg width="14" height="28" viewBox="0 0 14 28">
            <rect x="5.5" y="8" width="3" height="20" rx="1.5" fill="${color}"/>
            <circle cx="7" cy="6" r="5" fill="${color}"/>
            <circle cx="7" cy="6" r="3.5" fill="white" opacity="0.8"/>
        </svg>`,
        iconSize: [14, 28], iconAnchor: [7, 28], popupAnchor: [0, -30]
    });
}
```

**Shared icons:** Trên mobile, các marker cùng type + không có badge → dùng **1 icon dùng chung** (`customIcons[type]`) thay vì tạo mới mỗi marker.

```javascript
// addMarkerRowToMap: nếu mobile và không có soLuong/loaiDen
if (isMobile && !loaiDen && !congSuat) {
    icon = customIcons[`mobile_${type}`] || (customIcons[`mobile_${type}`] = makeLampIconMobile(color));
} else {
    icon = makeLampIcon(color, loaiDen, congSuat, soLuong);
}
```

---

### 8.2 — Cluster aggressively hơn trên mobile

```javascript
const isMobile = window.innerWidth <= 768;
const markerCluster = L.markerClusterGroup({
    disableClusteringAtZoom: isMobile ? 16 : 15,  // mobile: giữ cluster lâu hơn
    maxClusterRadius: isMobile ? 80 : 60,          // mobile: bán kính cluster lớn hơn
    chunkedLoading: true,                          // không block main thread khi load 500+ marker
    chunkInterval: 100,                            // ms giữa mỗi chunk
    chunkDelay: 50
});
```

---

### 8.3 — Nhãn tên chỉ hiện ở zoom cao trên mobile

```javascript
// Hiện nhãn tên: desktop zoom≥17, mobile zoom≥18
const labelZoomThreshold = isMobile ? 18 : 17;
map.on('zoomend', () => {
    if (map.getZoom() >= labelZoomThreshold) {
        labelLayerGroup.addTo(map);
    } else {
        map.removeLayer(labelLayerGroup);
    }
});
```

---

### 8.4 — Tắt animation Leaflet trên mobile

```javascript
// Sau khi khởi tạo map
if (isMobile) {
    map.options.zoomAnimation = false;
    map.options.markerZoomAnimation = false;
    map.options.fadeAnimation = false;
}
```

---

### 8.5 — Lazy load ảnh trong popup

Hiện tại popup render `<img src="...">` ngay khi mở. Trên mobile với ảnh 1–3 MB có thể lag.

**Giải pháp:** Thêm `loading="lazy"` + giới hạn kích thước hiển thị:
```html
<img src="${imgUrl}" loading="lazy" style="max-width:100%;max-height:200px;object-fit:cover;" crossorigin="anonymous">
```

---

### 8.6 — Debounce sự kiện map trên mobile

`map.on('moveend')` và `map.on('zoomend')` khi pan/zoom nhanh gây nhiều lần rerender.

```javascript
function debounce(fn, ms) {
    let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
map.on('moveend', debounce(onMapMoveEnd, 150));
map.on('zoomend', debounce(onMapZoomEnd, 150));
```

---

### 8.7 — CSS tối ưu mobile

```css
@media (max-width: 768px) {
    /* Tắt transition nặng */
    * { transition: none !important; animation: none !important; }

    /* Popup nhỏ hơn */
    .marker-popup-card { max-width: 92vw; font-size: 13px; }

    /* Bottom bar full-width, 1 hàng */
    #bottomActionBar { flex-wrap: nowrap; overflow-x: auto; -webkit-overflow-scrolling: touch; }

    /* Ẩn các nút ít dùng trên mobile */
    #btnExportCad, #btnPrintDrawing { display: none; }
}
```

---

### Checklist implement mobile (Tính năng 8) ✅ đã verify (2026-06-17)

- [x] `isMobile` detection constant ([index.html:2931](index.html#L2931))
- [x] `makeLampIconMobile(color)` — SVG tối giản không drop-shadow ([index.html:3502](index.html#L3502))
- [x] `addMarkerRowToMap` dùng shared icon trên mobile khi không có badge ([index.html:3353](index.html#L3353))
- [x] `markerCluster` tham số khác nhau theo `isMobile` ([index.html:2935-2940](index.html#L2935))
- [x] `labelZoomThreshold` theo mobile/desktop ([index.html:2932](index.html#L2932))
- [x] `map.options.zoomAnimation = false` trên mobile ([index.html:3652](index.html#L3652))
- [x] `loading="lazy"` cho ảnh trong popup ([index.html:3155, 4982](index.html#L3155))
- [x] `debounce` helper available ([index.html:3038](index.html#L3038)) — `zoomend` handler hiện nhẹ, không cần wrap
- [x] CSS media query tắt transitions + ẩn nút print/CAD trên mobile ([index.html:766-775](index.html#L766))

---

## Tính năng 7: Đa địa bàn — nhiều sheet theo quận/huyện/xã

### Mục tiêu

Cho phép app quản lý dữ liệu nhiều địa bàn hành chính (quận, huyện, xã, phường) trên cùng 1 Google Spreadsheet. Mỗi địa bàn là 1 tab sheet riêng, cùng cấu trúc 21 cột như `DanhSachTru`. Người dùng chuyển địa bàn qua dropdown **"Chọn trang"** trong controls panel.

---

### Danh sách địa bàn & tên sheet

| Label hiển thị        | Tên sheet (tab)    | Ghi chú                       |
|-----------------------|--------------------|-------------------------------|
| Tổng quan             | `DanhSachTru`      | Sheet gốc, mặc định khi load  |
| Quận 1                | `Quan1`            | TP. Hồ Chí Minh               |
| Quận 3                | `Quan3`            |                               |
| Quận 5                | `Quan5`            |                               |
| Quận 8                | `Quan8`            |                               |
| Quận 10               | `Quan10`           |                               |
| Quận 11               | `Quan11`           |                               |
| Phú Nhuận             | `PhuNhuan`         |                               |
| Bình Thạnh            | `BinhThanh`        |                               |
| Tân Bình              | `TanBinh`          |                               |
| Tân Phú               | `TanPhu`           |                               |
| Xã Bàu Bàng           | `BauBang`          | Bình Dương                    |
| Xã Trừ Văn Thố        | `TruVanTho`        |                               |
| Phường Bến Cát        | `BenCat`           |                               |
| Cần Giuộc             | `CanGiuoc`         | Long An                       |

---

### Cấu hình trong `index.html`

```javascript
// Mỗi địa bàn cần 1 CSV URL riêng (publish từng tab trong Google Sheet)
const DISTRICT_PAGES = [
    { label: 'Tổng quan',        sheet: 'DanhSachTru', csvUrl: KHAOSAT_CSV_URL },
    { label: 'Quận 1',           sheet: 'Quan1',       csvUrl: 'https://docs.google.com/spreadsheets/d/e/2PACX-.../pub?output=csv&gid=...' },
    { label: 'Quận 3',           sheet: 'Quan3',       csvUrl: '...' },
    { label: 'Quận 5',           sheet: 'Quan5',       csvUrl: '...' },
    { label: 'Quận 8',           sheet: 'Quan8',       csvUrl: '...' },
    { label: 'Quận 10',          sheet: 'Quan10',      csvUrl: '...' },
    { label: 'Quận 11',          sheet: 'Quan11',      csvUrl: '...' },
    { label: 'Phú Nhuận',        sheet: 'PhuNhuan',    csvUrl: '...' },
    { label: 'Bình Thạnh',       sheet: 'BinhThanh',   csvUrl: '...' },
    { label: 'Tân Bình',         sheet: 'TanBinh',     csvUrl: '...' },
    { label: 'Tân Phú',          sheet: 'TanPhu',      csvUrl: '...' },
    { label: 'Xã Bàu Bàng',      sheet: 'BauBang',     csvUrl: '...' },
    { label: 'Xã Trừ Văn Thố',   sheet: 'TruVanTho',   csvUrl: '...' },
    { label: 'Phường Bến Cát',   sheet: 'BenCat',      csvUrl: '...' },
    { label: 'Cần Giuộc',        sheet: 'CanGiuoc',    csvUrl: '...' },
];

let currentSheet = 'DanhSachTru'; // sheet đang hiển thị
```

**Cách lấy CSV URL cho từng tab:**
Google Sheet → tab `Quan1` → File → Share → Publish to web → chọn tab `Quan1` → Comma-separated values → Copy link

---

### Dropdown "Chọn trang" (`#pages`)

```
┌────────────────────────────┐
│ -- Bản đồ --               │
│ Tổng quan                  │
│ Quận 1                     │
│ Quận 3                     │
│ Quận 5                     │
│ Quận 8                     │
│ Quận 10                    │
│ Quận 11                    │
│ Phú Nhuận                  │
│ Bình Thạnh                 │
│ Tân Bình                   │
│ Tân Phú                    │
│ Xã Bàu Bàng                │
│ Xã Trừ Văn Thố             │
│ Phường Bến Cát              │
│ Cần Giuộc                  │
│ -- Khác --                 │
│ Lịch sử thao tác (admin)   │
└────────────────────────────┘
```

**Render dropdown trong `_applyRoleUI()`:**
```javascript
function _buildDistrictOptions() {
    const sel = document.getElementById('pages');
    // Xóa options địa bàn cũ (giữ options tĩnh: map, history)
    // Thêm optgroup "Bản đồ" + loop DISTRICT_PAGES → <option value="district_Quan1">Quận 1</option>
    // Option value: "district_<sheetName>" để phân biệt với "map" / "history"
}
```

---

### Luồng chuyển địa bàn (`switchDistrict(sheetName)`)

```javascript
async function switchDistrict(sheetName) {
    const page = DISTRICT_PAGES.find(p => p.sheet === sheetName);
    if (!page) return;
    currentSheet = sheetName;
    // 1. Xóa tất cả marker hiện tại khỏi map
    clearAllMarkers();
    // 2. Tải CSV mới
    await loadFromCSV(page.csvUrl);
    // 3. Cập nhật title / breadcrumb hiển thị địa bàn hiện tại
    document.getElementById('currentDistrictLabel').textContent = page.label;
}
```

Gọi `switchDistrict` từ `onchange` của `#pages` khi value bắt đầu bằng `district_`.

---

### Cập nhật GAS — thêm tham số `sheet`

Tất cả actions ghi dữ liệu cần nhận thêm field `sheet` để biết ghi vào tab nào:

```javascript
// Client gửi:
{ action: 'full_update', sheet: currentSheet, id, tenTru, lat, lon, ... }
{ action: 'delete_row',  sheet: currentSheet, id, tenTru }
{ action: 'log_action',  sheet: currentSheet, loaiThaoTac, id, tenTru, ... }
```

**GAS — `doPost()` — thêm helper `getSheet(name)`:**
```javascript
function getSheet(name) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    return ss.getSheetByName(name || 'DanhSachTru') || ss.getSheetByName('DanhSachTru');
}
// Thay thế tất cả ss.getSheetByName('DanhSachTru') bằng getSheet(data.sheet)
```

**`findRowNum(sheet, id, tenTru)`** — nhận sheet làm tham số thay vì hardcode.

### Sheet ở Google Sheet KHÁC (external spreadsheet)

Nếu 1 địa bàn (vd `CanGiuoc`) nằm ở **file Google Sheet riêng** (không phải tab trong file chứa GAS):

**index.html — `DISTRICT_PAGES`**: `csvUrl` đã trỏ thẳng tới file riêng (Publish to web từ file đó).

**gas-khaosat.js — `EXTERNAL_SPREADSHEET_IDS`**: map `sheetName → spreadsheetId`. `getSheet(name)` sẽ `openById()` thay vì `getActiveSpreadsheet()`.
```javascript
const EXTERNAL_SPREADSHEET_IDS = {
  CanGiuoc: '1xxxxx...',  // copy từ URL file CanGiuoc /spreadsheets/d/<ID>/edit
};
```

**Yêu cầu**: tài khoản deploy GAS phải có quyền **edit** trên file ngoài. Redeploy GAS New version sau khi điền ID.

---

### Tạo sheet mới trong Google Sheet

Với mỗi địa bàn mới, cần tạo tab thủ công:
1. Google Sheet → click `+` (thêm sheet)
2. Đặt tên đúng theo bảng trên (e.g. `Quan1`)
3. Copy hàng header từ `DanhSachTru` (hàng 1) sang sheet mới
4. Publish tab đó ra CSV → copy URL vào `DISTRICT_PAGES[...].csvUrl` trong `index.html`

**Header hàng 1 cần copy (21 cột):**
```
ID | Tên trụ | Lat | Lon | Ghi chú | Người KS | Loại | Tủ điều khiển | Loại trụ | Loại cần | Loại đèn | Công suất | Ảnh | Thời gian cập nhật | Marker gốc | Khoảng cách (m) | Mã PE | Đường | Phường/ Xã | VN2000-X | VN2000-Y
```

---

### Tạo script GAS tự động tạo sheet (`setupDistrictSheets`)

Thêm hàm tiện ích vào `gas-khaosat.js` để tạo tất cả sheet cùng lúc (chạy 1 lần):
```javascript
function setupDistrictSheets() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const source = ss.getSheetByName('DanhSachTru');
    const header = source.getRange(1, 1, 1, 21).getValues();
    const sheets = ['Quan1','Quan3','Quan5','Quan8','Quan10','Quan11',
                    'PhuNhuan','BinhThanh','TanBinh','TanPhu',
                    'BauBang','TruVanTho','BenCat'];
    sheets.forEach(name => {
        if (!ss.getSheetByName(name)) {
            const sh = ss.insertSheet(name);
            sh.getRange(1, 1, 1, 21).setValues(header);
        }
    });
}
```

---

### ID tự động theo địa bàn

Khi thêm marker mới, ID cần prefix theo địa bàn để tránh trùng:
```
DanhSachTru → ID: TQ_001, TQ_002, ...
Quan1       → ID: Q1_001, Q1_002, ...
Quan3       → ID: Q3_001, ...
PhuNhuan    → ID: PN_001, ...
BauBang     → ID: BB_001, ...
TruVanTho   → ID: TVT_001, ...
BenCat      → ID: BC_001, ...
CanGiuoc    → ID: CG_001, ...
```

**Hàm sinh ID:**
```javascript
const SHEET_ID_PREFIX = {
    DanhSachTru: 'TQ', Quan1: 'Q1', Quan3: 'Q3', Quan5: 'Q5',
    Quan8: 'Q8', Quan10: 'Q10', Quan11: 'Q11',
    PhuNhuan: 'PN', BinhThanh: 'BT', TanBinh: 'TB', TanPhu: 'TP',
    BauBang: 'BB', TruVanTho: 'TVT', BenCat: 'BC', CanGiuoc: 'CG'
};
function generateId() {
    const prefix = SHEET_ID_PREFIX[currentSheet] || 'XX';
    const existing = (loadedData || []).slice(1).map(r => String(r[0]));
    let n = existing.length + 1;
    while (existing.includes(`${prefix}_${String(n).padStart(3,'0')}`)) n++;
    return `${prefix}_${String(n).padStart(3,'0')}`;
}
```

---

### Scope tìm kiếm & sơ đồ cáp

- `searchMarkers()` tìm trong `loadedData` của **địa bàn đang chọn** (không tìm chéo địa bàn)
- `_buildCableLines()` vẽ cáp của địa bàn hiện tại
- In bản vẽ (`exportDrawingPDF()`) xuất theo địa bàn hiện tại

---

### GitHub sync theo địa bàn

`updateGitHubExcel()` xuất Excel tên `data/khaosat_<sheetName>.xlsx`:
```javascript
const filename = currentSheet === 'DanhSachTru'
    ? 'data/khaosat.xlsx'
    : `data/khaosat_${currentSheet}.xlsx`;
```

---

### Checklist implement

- [ ] Thêm `DISTRICT_PAGES` config array vào `index.html`
- [ ] Thêm `currentSheet` state variable
- [ ] Hàm `_buildDistrictOptions()` render dropdown
- [ ] Hàm `switchDistrict(sheetName)` chuyển địa bàn
- [ ] Cập nhật `syncRowToGAS()` thêm `sheet: currentSheet` vào payload
- [ ] Cập nhật `deleteMarker()` thêm `sheet: currentSheet`
- [ ] Cập nhật `_logAction()` thêm `sheet: currentSheet`
- [ ] Cập nhật GAS `doPost()`: `getSheet(data.sheet)` thay vì hardcode
- [ ] Thêm hàm `setupDistrictSheets()` vào GAS (chạy 1 lần)
- [ ] Cập nhật `generateId()` dùng prefix theo `currentSheet`
- [ ] Publish từng tab CSV → điền URL vào `DISTRICT_PAGES`
- [ ] Redeploy GAS New version sau khi sửa
- [ ] Bump sw.js cache name (v6 → v7)

---

## Tính năng 9: Tối ưu load dữ liệu lớn

### Bối cảnh thực tế (đo từ sheet Quận 1)

Mỗi sheet địa bàn có khoảng **1,000–1,200 hàng** dữ liệu (đo thực tế từ sheet `Quan1`).
Cấu trúc 22 cột. Các trường thường đầy: `Tên trụ, Lat, Lon, Loại, Loại trụ, Loại đèn, Đường, Phường/Xã`.
Các trường thường rỗng: `Ghi chú, Ảnh, Mã PE, VN2000-X/Y, Số lượng đèn, Công suất`.

**Vấn đề hiện tại với 1,000+ marker:**
- DOM nặng: mỗi marker tạo 1 `<div>` divIcon SVG riêng → 1,000+ div kể cả khi cluster
- CSV parse đồng bộ: block main thread khi xử lý 1,000+ hàng
- `labelLayerGroup`: ở zoom cao có thể thêm 1,000+ label markers vào DOM cùng lúc
- VN2000 tính toán: `convertLatLonToVn2000()` gọi cho mỗi hàng khi lưu → nặng khi batch
- `createMarkerPopupContent()` sinh HTML tại `bindPopup()` dù popup chưa mở
- Không có cache: mỗi lần refresh tải lại toàn bộ CSV từ Google Sheets

---

### Giải pháp đề xuất — thứ tự ưu tiên

#### 9.1 — IndexedDB cache CSV (ưu tiên cao ✦✦✦)

**Vấn đề:** Mỗi lần load app phải fetch lại CSV 1,000+ hàng từ Google Sheets (~150–300 KB).

**Giải pháp:** Cache parsed data vào IndexedDB với timestamp. Khi load app:
1. Đọc cache từ IndexedDB → render ngay (< 50ms)
2. Fetch CSV mới ở background → so sánh với cache
3. Nếu có thay đổi → cập nhật cache + re-render chỉ các marker thay đổi

```javascript
// Schema IndexedDB
// DB: 'lighting-survey-db', version: 1
// ObjectStore: 'csv-cache'
// Key: sheetName (vd: 'Quan1')
// Value: { data: [...rows], fetchedAt: ISO timestamp, etag: string }

async function loadFromCSVWithCache(sheetName, csvUrl) {
    const cached = await idbGet('csv-cache', sheetName);
    if (cached) {
        // Render ngay từ cache
        loadedData = cached.data;
        addMarkersToMap(loadedData.slice(1));
    }
    // Fetch mới ở background (HEAD request để check ETag trước)
    const res = await fetch(csvUrl, { cache: 'no-store' });
    const etag = res.headers.get('etag') || res.headers.get('last-modified');
    if (cached && etag && etag === cached.etag) return; // không đổi
    const text = await res.text();
    const parsed = parseCSVText(text);
    await idbSet('csv-cache', sheetName, { data: parsed, fetchedAt: new Date().toISOString(), etag });
    // Re-render nếu data mới khác cache
    loadedData = parsed;
    addMarkersToMap(loadedData.slice(1));
}
```

**IndexedDB helper đơn giản:**
```javascript
function idbOpen() {
    return new Promise((res, rej) => {
        const r = indexedDB.open('lighting-survey-db', 1);
        r.onupgradeneeded = e => e.target.result.createObjectStore('csv-cache');
        r.onsuccess = e => res(e.target.result);
        r.onerror = rej;
    });
}
async function idbGet(store, key) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readonly');
        const r = tx.objectStore(store).get(key);
        r.onsuccess = () => res(r.result);
        r.onerror = rej;
    });
}
async function idbSet(store, key, val) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(val, key);
        tx.oncomplete = res; tx.onerror = rej;
    });
}
```

**Lợi ích:** Load lần 2 gần như tức thì (< 100ms vs 2–5s), hoạt động offline.

---

#### 9.2 — Lazy popup content (ưu tiên cao ✦✦✦)

**Vấn đề:** `marker.bindPopup(createMarkerPopupContent(row))` gọi `createMarkerPopupContent()`
cho TẤT CẢ 1,000+ marker khi load — dù phần lớn popup không bao giờ được mở.

**Giải pháp:** Bind popup rỗng, chỉ sinh HTML khi user thực sự mở popup:
```javascript
// Thay vì:
marker.bindPopup(createMarkerPopupContent(row));

// Dùng:
marker.bindPopup(''); // placeholder rỗng
marker.on('popupopen', function() {
    const popup = marker.getPopup();
    if (popup && !popup._contentLoaded) {
        popup.setContent(createMarkerPopupContent(row));
        popup._contentLoaded = true;
    }
    // ... rest of popupopen handler
});
```

**Lợi ích:** Tiết kiệm ~1,000 lần gọi `createMarkerPopupContent()` khi load. Tổng thời gian
load giảm đáng kể vì hàm này tạo HTML phức tạp (ảnh, nút, bảng thông tin).

---

#### 9.3 — Chunked DOM insertion + progress indicator (ưu tiên trung bình ✦✦)

**Vấn đề:** `addMarkersToMap()` gọi `addMarkerRowToMap()` 1,000+ lần đồng bộ → UI freeze
vài giây trên mobile.

**Giải pháp:** Chia thành batch 100 marker, yield cho main thread giữa mỗi batch:
```javascript
async function addMarkersToMapChunked(rows, chunkSize = 100) {
    markersCluster.clearLayers();
    labelLayerGroup.clearLayers();
    markers = [];
    const total = rows.length;
    for (let i = 0; i < total; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        chunk.forEach(row => addMarkerRowToMap(row));
        // Cập nhật progress
        _setLoadProgress(Math.round((i + chunk.length) / total * 100));
        // Yield cho main thread
        await new Promise(r => setTimeout(r, 0));
    }
    _setLoadProgress(null); // ẩn progress bar
    if (markers.length > 0) map.fitBounds(markersCluster.getBounds().pad(0.1));
    if (map.getZoom() < labelZoomThreshold) map.removeLayer(labelLayerGroup);
    else map.addLayer(labelLayerGroup);
}
```

**Progress bar đơn giản** (thêm vào topbar):
```html
<div id="loadProgressBar"
     style="display:none;position:fixed;top:0;left:0;height:3px;background:#2563eb;
            transition:width .1s;z-index:9999;pointer-events:none;"></div>
```
```javascript
function _setLoadProgress(pct) {
    const el = document.getElementById('loadProgressBar');
    if (!el) return;
    if (pct === null) { el.style.display = 'none'; el.style.width = '0'; return; }
    el.style.display = 'block';
    el.style.width = pct + '%';
}
```

---

#### 9.4 — Bỏ tính VN2000 khi load (ưu tiên trung bình ✦✦)

**Vấn đề:** Nếu `convertLatLonToVn2000()` được gọi trong vòng lặp render 1,000+ marker → nặng.

**Giải pháp:** VN2000 chỉ tính tại 2 điểm cụ thể (đã ghi trong CLAUDE.md):
- `saveMarkerPopup()` khi lưu
- `updateMarkerCoordinatesInData()` khi kéo marker

→ **Không gọi trong `addMarkerRowToMap()` hay `addMarkersToMap()`**.
Xác nhận trong code không có vòng lặp nào gọi VN2000 khi render.

---

#### 9.5 — Viewport culling (ưu tiên thấp ✦ — nếu > 2,000 marker)

**Bối cảnh:** markerCluster đã xử lý phần lớn vấn đề DOM với `chunkedLoading: true`.
Viewport culling chỉ cần thiết nếu tổng marker vượt 2,000+.

**Ý tưởng:** Chỉ thêm marker trong bounds hiện tại của map vào markerCluster, lắng nghe
`moveend` để add/remove marker khi người dùng pan.

```javascript
// State
let _allRows = []; // toàn bộ dữ liệu
let _visibleSet = new Set(); // index của marker đang hiển thị

function _refreshViewportMarkers() {
    const bounds = map.getBounds().pad(0.2); // pad 20% để tránh nhấp nháy
    _allRows.forEach((row, i) => {
        const lat = parseCoord(row[2]), lon = parseCoord(row[3]);
        const inView = bounds.contains([lat, lon]);
        const wasVisible = _visibleSet.has(i);
        if (inView && !wasVisible) {
            addMarkerRowToMap(row);
            _visibleSet.add(i);
        } else if (!inView && wasVisible) {
            removeMarkerFromMap(row[1]); // xóa theo tên
            _visibleSet.delete(i);
        }
    });
}
map.on('moveend', debounce(_refreshViewportMarkers, 200));
```

**Lưu ý:** Cách này phức tạp và có thể gây bug edge case. Chỉ implement nếu 9.1+9.2+9.3 chưa đủ.

---

#### 9.6 — Canvas renderer thay SVG divIcon (ưu tiên thấp ✦ — refactor lớn)

**Vấn đề:** 1,000+ SVG divIcon = 1,000+ DOM node, mỗi node có shadow filter.

**Giải pháp:** Dùng `L.canvas()` renderer — vẽ tất cả marker trên 1 canvas element duy nhất.
Nhưng L.canvas chỉ hỗ trợ `L.circleMarker` / `L.circle`, không hỗ trợ SVG tùy chỉnh.

→ Cần thư viện bên ngoài như **Leaflet.VirtualGrid** hoặc tự implement với HTML Canvas.
→ **Refactor rất lớn**, không khuyến nghị trừ khi performance vẫn không đạt sau 9.1–9.3.

---

### Checklist implement (theo thứ tự ưu tiên)

```
9.1 → index.html: IndexedDB cache CSV + stale-while-revalidate         ✅
9.2 → index.html: Lazy popup content (bind '' + generate on popupopen) ✅
9.3 → index.html: chunked addMarkersToMap + progress bar               ✅
9.4 → index.html: xác nhận VN2000 không gọi khi render                ✅
9.5 → index.html: zoom-tier progressive (cabinet only zoom < 12)      ✅
```

### 9.5 — Zoom-tier progressive loading (đã implement 2026-06-17)

- Const `ZOOM_TIER_THRESHOLD = 12`, state `_zoomTier: 'cabinet' | 'all'` (default `'all'`)
- Function `_applyZoomTier()` — check zoom < threshold → tier `'cabinet'` (chỉ render type 5,6); ngược lại `'all'`
- Chỉ re-render khi tier thực sự đổi (tránh render khi pan trong cùng tier)
- Base rows = filtered nếu có `_activeFilters` active, ngược lại `loadedData.slice(1)`
- Hook vào `map.on('zoomend')` sau logic labelLayerGroup add/remove

**⚠ Bug đã fix**: `addMarkersToMap(data, opts)` giờ nhận `opts.fitView` (default true). `_applyZoomTier` truyền `fitView: false` để KHÔNG `fitBounds()` khi đổi tier — giữ nguyên viewport user. Không có fix này, zoom từ 11→12 sẽ reset về ~10 do `fitBounds` recompute cho all markers.

Reset `_zoomTier = 'all'` trước mỗi `addMarkersToMap` từ data fresh (loadFromCSV, loadFromCSVWithCache) — để lần render đầu không bị stale tier.

### Ước tính cải thiện

| Giải pháp | Load lần 1 | Load lần 2+ | Mobile UX |
|-----------|-----------|-------------|-----------|
| Hiện tại  | ~3–5s     | ~3–5s       | Freeze 2–3s |
| + 9.2     | ~2–3s     | ~2–3s       | Freeze 1–2s |
| + 9.3     | ~2–3s     | ~2–3s       | Không freeze |
| + 9.1     | ~2–3s     | **< 0.3s**  | Tức thì |
| + 9.1+9.2+9.3 | ~1.5s | **< 0.3s** | Mượt |

---

## Tính năng 10: Filter theo tủ điều khiển khi xem địa bàn

### Mục tiêu

Mỗi địa bàn (sheet) có 10–30 tủ điều khiển, mỗi tủ quản lý 30–80 trụ. Khi user đang khảo sát
1 tủ cụ thể, không cần thấy 1,000 trụ của toàn địa bàn. Cho phép lọc theo 1 hoặc nhiều tủ →
chỉ hiển thị marker có `row[7]` (Tủ điều khiển) trùng với tủ đã chọn.

---

### Phương án được chọn — C + shortcut dropdown

**Phương án C**: Tích hợp vào filter panel hiện có (`filterOverlay`), thêm section "Tủ điều khiển"
với multi-select checkbox. Ngoài ra thêm 1 **shortcut dropdown** nhỏ nằm trên bản đồ để chọn tủ
nhanh mà không cần mở filter panel.

```
┌─────────────────────────────────────┐
│ 🔍 Bộ lọc đối tượng                  │
├─────────────────────────────────────┤
│ Loại marker: [☑1][☑2][☑3][☑4][☑5][☑6]│
│ Người KS: [________________]        │
│ Phường/Xã: [________________]       │
│ Đường: [________________]           │
│ ── Tủ điều khiển ──                 │  ← MỚI
│ ☑ Tất cả (N tủ)                     │
│ ☑ VTS_H232VTS  (52 trụ)             │
│ ☑ VTS_H23VTS_2 (41 trụ)             │
│ ☐ P12_TTC_01   (38 trụ)             │
│ [Bỏ chọn tất cả]                   │
│ [Xóa lọc] [Áp dụng (N)]            │
└─────────────────────────────────────┘
```

**Shortcut trên bản đồ** (chỉ hiện khi đang ở địa bàn có ≥ 2 tủ):
```
[ Tủ: Tất cả ▾ ]   ← nằm trong controlsPanel hoặc floating button
```

---

### Thiết kế kỹ thuật

#### State

```javascript
// Mảng tên tủ đang chọn để hiển thị. null/[] = tất cả.
// Độc lập với _selectedTus (chỉ dùng cho sơ đồ cáp)
let _activeFilterCabinets = [];   // [] = tất cả
```

**Phân biệt với `_selectedTus`:**
- `_selectedTus` (Set): dùng để lọc rows cho `_buildCableLines()` (vẽ sơ đồ cáp)
- `_activeFilterCabinets` (Array): dùng để lọc marker hiển thị trên bản đồ (tính năng 10)
- Hai state này **độc lập** — có thể sơ đồ cáp đang lọc 1 tủ, nhưng bản đồ hiển thị 3 tủ

#### Lấy danh sách tủ duy nhất

```javascript
function _getUniqueCabinets() {
    if (!Array.isArray(loadedData) || loadedData.length < 2) return [];
    const seen = new Set();
    const result = [];
    loadedData.slice(1).forEach(r => {
        const name = String(r[7] || '').trim();
        if (name && !seen.has(name)) { seen.add(name); result.push(name); }
    });
    return result.sort();
}
```

#### Tích hợp vào `_getFilteredRows()`

```javascript
function _getFilteredRows() {
    // ... existing filters ...
    if (_activeFilterCabinets.length > 0) {
        filtered = filtered.filter(r =>
            _activeFilterCabinets.includes(String(r[7] || '').trim())
        );
    }
    return filtered;
}
```

#### Render section trong filter panel

```javascript
function _renderCabinetFilterSection() {
    const cabinets = _getUniqueCabinets();
    if (cabinets.length === 0) return '';
    const allChecked = _activeFilterCabinets.length === 0;
    const countByTu = {}; // row count per cabinet
    (loadedData || []).slice(1).forEach(r => {
        const t = String(r[7]||'').trim();
        if (t) countByTu[t] = (countByTu[t] || 0) + 1;
    });
    return `<div class="filter-section">
        <div class="filter-section-title">Tủ điều khiển</div>
        <label class="filter-checkbox-item">
            <input type="checkbox" id="fcAllCabinets" ${allChecked ? 'checked' : ''}>
            <span>Tất cả (${cabinets.length} tủ)</span>
        </label>
        ${cabinets.map(c => `
        <label class="filter-checkbox-item">
            <input type="checkbox" class="fcCabinetItem" value="${c}"
                   ${allChecked || _activeFilterCabinets.includes(c) ? 'checked' : ''}>
            <span>${c} (${countByTu[c] || 0})</span>
        </label>`).join('')}
    </div>`;
}
```

#### Reset khi chuyển địa bàn

```javascript
async function switchDistrict(sheetName) {
    _activeFilterCabinets = [];          // reset filter tủ
    currentSheet = sheetName;
    addMarkersToMap([]);
    await loadFromCSVWithCache(sheetName, page.csvUrl);
    _rebuildCabinetFilterUI();           // rebuild UI với tủ của địa bàn mới
}
```

---

### UI: Shortcut dropdown trên bản đồ

Nằm trong `controlsPanel` (row nút bên dưới bản đồ), hoặc 1 floating button nhỏ:

```html
<div id="cabinetFilterWrap" style="display:none">
    <button id="btnCabinetFilter" class="ctrl-btn outline" onclick="_toggleCabinetDropdown()">
        Tủ: <span id="cabinetFilterLabel">Tất cả</span> ▾
    </button>
    <div id="cabinetFilterDropdown" style="display:none;...">
        <!-- Sinh động giống cableDropdown -->
    </div>
</div>
```

Label cập nhật theo selection:
- Không chọn gì / chọn tất cả → **"Tất cả"**
- Chọn 1 tủ → **"VTS_H232VTS"**
- Chọn N tủ → **"N tủ đã chọn"**

---

### Liên kết với tính năng 7 (đa địa bàn)

- Khi đang ở `DanhSachTru` (tổng quan): `cabinetFilterWrap` hiện (nhiều tủ)
- Khi đang ở địa bàn 1 tủ duy nhất: ẩn dropdown (không cần chọn)
- Khi không có tủ nào (`row[7]` trống hết): ẩn dropdown

---

### Liên kết với tính năng 9.5 (zoom-level progressive loading)

Nếu implement 9.5: `_refreshViewportMarkers()` cũng cần áp dụng `_activeFilters.tuDieuKhien`
khi quyết định add/skip 1 marker.

---

### Thiết kế đã implement ✅

**State:** `_activeFilters.tuDieuKhien: []` — array tên tủ đang lọc ([] = tất cả), nằm trong `_activeFilters` cùng với `types/nguoiKS/phuongXa/duong`.

**UI trong filter panel:**
- Ô tìm kiếm `<input id="fTuSearch">` — không phân biệt dấu/hoa thường (`normalizeText`)
- `<select multiple id="fTuDieuKhien">` (height 150px, scroll) — Ctrl/⌘+click chọn nhiều
- Tự động ẩn section này nếu chỉ có ≤ 1 tủ trong dữ liệu

**Hàm:**
- `_getUniqueCabinets()` — unique sorted values của `row[7]` từ `loadedData`
- `_filterTuOptions()` — lọc options theo ô tìm kiếm, giữ nguyên selection hiện tại
- `_getFilteredRows()` — thêm điều kiện `tuDieuKhien` vào pipeline filter

**Reset:** `_activeFilters.tuDieuKhien = []` khi `switchDistrict()` và `clearFilters()`.

---

## Tính năng 11: Chế độ GPS với hỗ trợ RTK Tersus Luka

### Mục tiêu

Cho phép user chọn giữa 2 chế độ GPS theo loại thiết bị:
- **📱 Phone GPS** (mặc định) — built-in GPS, ±3-10m, đủ cho khảo sát sơ bộ
- **🛰 RTK Tersus Luka** — GNSS Bluetooth + NTRIP, ±1-5cm khi Fixed, cho khảo sát chính xác cao

Mỗi chế độ có config riêng (threshold accuracy, sample averaging, precision hiển thị tọa độ). UX dùng floating tracking bar (non-blocking) với auto-accept countdown để tay rảnh khi cầm pole RTK.

---

### 11.1 — Cấu trúc `GPS_MODES` config

Đặt ở đầu file index.html (gần `TYPE_CONFIG`):

```javascript
const GPS_MODES = {
    phone: {
        label: '📱 Phone GPS',
        emoji: '📱',
        targetAccuracy: 5.0,     // m — chấp nhận khi accuracy ≤ giá trị này
        maxWaitMs: 30000,        // chờ tối đa 30s
        useAveraging: true,      // multi-sample averaging cho phone
        averageSamples: 8,       // 8 fixes → sai số giảm ~√8 ≈ 2.83 lần
        coordPrecision: 6,       // toFixed(6) ≈ 0.11m precision
        vn2000Precision: 0,      // integer m
        statusBadge: false       // không hiện RTK status
    },
    rtk: {
        label: '🛰 RTK',
        emoji: '🛰',
        targetAccuracy: 0.05,    // 5cm = RTK Fixed
        maxWaitMs: 60000,        // chờ tối đa 60s cho Fixed
        useAveraging: false,     // RTK 1 fix đủ chính xác
        coordPrecision: 8,       // toFixed(8) ≈ 0.0011m = 1.1mm
        vn2000Precision: 3,      // 3 decimal = mm
        statusBadge: true        // hiện FIXED/FLOAT/DGPS/SPS
    }
};

let currentGpsMode = localStorage.getItem('gpsMode') || 'phone';
```

---

### 11.2 — Toggle UI trong Bảng điều khiển (☰)

Section mới giữa "Điều hướng" và "Chỉnh vị trí & Đồng bộ":

```
┌─ THIẾT BỊ GPS ─────────────────┐
│ ⦿ 📱 Phone GPS (mặc định)      │
│ ⦾ 🛰 RTK (Tersus Luka, ±cm)    │
│ ℹ Cần setup mock location...   │
│   [Hướng dẫn] →                │
└─────────────────────────────────┘
```

`onchange` → `switchGpsMode(value)`:
- Auto-discard ongoing GPS tracking (`clearWatch` + `_hideGpsTrackingBar`)
- `localStorage.setItem('gpsMode', value)`
- Hiển thị toast info

---

### 11.3 — Helpers chung

```javascript
function formatAccuracy(meters) {
    if (meters < 1)   return `±${(meters * 100).toFixed(1)} cm`;
    if (meters < 10)  return `±${meters.toFixed(2)} m`;
    return `±${meters.toFixed(0)} m`;
}

function rtkStatus(acc) {
    if (acc <= 0.05) return { label: 'RTK FIXED', color: '#10b981', emoji: '🟢' };
    if (acc <= 0.50) return { label: 'RTK FLOAT', color: '#f59e0b', emoji: '🟡' };
    if (acc <= 5.00) return { label: 'DGPS',      color: '#3b82f6', emoji: '🔵' };
    return                   { label: 'SPS',       color: '#6b7280', emoji: '⚪' };
}

function formatCoord(value, mode) {
    const cfg = GPS_MODES[mode || currentGpsMode];
    return Number(value).toFixed(cfg.coordPrecision);
}

function formatVn2000(value, mode) {
    const cfg = GPS_MODES[mode || currentGpsMode];
    return Number(value).toFixed(cfg.vn2000Precision);
}
```

---

### 11.4 — `getBestFix(opts)` — pipeline thống nhất

Thay thế các call `getCurrentPosition` rải rác (7 chỗ) bằng 1 hàm chung.

**API**: `getBestFix(opts)` — opts hỗ trợ:
- `forceMode`: `'phone' | 'rtk'` — override currentGpsMode tạm thời (vd test)
- `quickMode`: `true` — silent fast fix (no tracking bar, timeout 8s, fix đầu tiên).
  Dùng cho luồng cần fix nhanh — vd routing fallback. KHÔNG dùng cho luồng đặt
  marker (mất tính chính xác).

```javascript
async function getBestFix(opts = {}) {
    const mode = opts.forceMode || currentGpsMode;
    const cfg  = GPS_MODES[mode];

    // Quick mode: silent fast, dùng cho routing
    if (opts.quickMode) {
        return new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject,
                { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 });
        });
    }

    const bar = _showGpsTrackingBar({ mode });

    let bestFix = null;
    let samples = [];

    return new Promise((resolve, reject) => {
        const watchId = navigator.geolocation.watchPosition(
            pos => {
                const acc = pos.coords.accuracy;
                if (!bestFix || acc < bestFix.coords.accuracy) bestFix = pos;

                // Collect samples (mode phone)
                if (cfg.useAveraging && acc < cfg.targetAccuracy * 3) samples.push(pos);

                // Update bar UI realtime
                bar.update({
                    accuracy: acc,
                    status: cfg.statusBadge ? rtkStatus(acc) : null,
                    samples: samples.length,
                    targetSamples: cfg.averageSamples,
                    elapsed: Date.now() - bar.startTime
                });

                // Check accept condition
                const reachedTarget = (acc <= cfg.targetAccuracy);
                const enoughSamples = cfg.useAveraging && samples.length >= cfg.averageSamples;

                if (reachedTarget) {
                    // Start auto-accept countdown 3s (cho user chance override)
                    bar.startAutoAccept(3000, () => {
                        navigator.geolocation.clearWatch(watchId);
                        bar.hide();
                        resolve(cfg.useAveraging ? averageFixes(samples) : bestFix);
                    });
                } else if (enoughSamples) {
                    navigator.geolocation.clearWatch(watchId);
                    bar.hide();
                    resolve(averageFixes(samples));
                }
            },
            err => { bar.hide(); reject(err); },
            { enableHighAccuracy: true, maximumAge: 0, timeout: cfg.maxWaitMs }
        );

        // Hard timeout
        setTimeout(() => {
            navigator.geolocation.clearWatch(watchId);
            bar.hide();
            if (bestFix) resolve(bestFix);
            else reject(new Error('Không lấy được GPS'));
        }, cfg.maxWaitMs);

        // User manual buttons
        bar.onAccept(() => {
            navigator.geolocation.clearWatch(watchId);
            bar.hide();
            if (bestFix) resolve(bestFix); else reject(new Error('Chưa có fix'));
        });
        bar.onCancel(() => {
            navigator.geolocation.clearWatch(watchId);
            bar.hide();
            reject(new Error('User hủy'));
        });
    });
}

function averageFixes(fixes) {
    // Median Absolute Deviation outlier rejection
    const lats = fixes.map(f => f.coords.latitude).sort();
    const lons = fixes.map(f => f.coords.longitude).sort();
    const medLat = lats[Math.floor(lats.length / 2)];
    const medLon = lons[Math.floor(lons.length / 2)];
    const inliers = fixes.filter(f => {
        const dLat = Math.abs(f.coords.latitude - medLat);
        const dLon = Math.abs(f.coords.longitude - medLon);
        return dLat < 0.00005 && dLon < 0.00005; // ~5.5m boundary
    });
    const avgLat = inliers.reduce((s, f) => s + f.coords.latitude, 0) / inliers.length;
    const avgLon = inliers.reduce((s, f) => s + f.coords.longitude, 0) / inliers.length;
    const avgAcc = inliers.reduce((s, f) => s + f.coords.accuracy, 0) / inliers.length;
    return {
        coords: {
            latitude: avgLat, longitude: avgLon,
            accuracy: avgAcc / Math.sqrt(inliers.length) // sai số giảm √N
        }
    };
}
```

---

### 11.5 — Floating tracking bar UX (Hybrid C)

Element HTML: `#gpsTrackingBar` — fixed bottom, không block map, pan/zoom được khi đợi.

```
┌─ Phase SEARCHING ──────────────────┐
│ 🛰 ⏳ RTK FLOAT    ±28 cm          │
│ Mục tiêu ±5cm  12.3s / 60s         │
│                       [✗ Hủy]      │
└────────────────────────────────────┘

┌─ Phase REACHED (auto-accept 3s) ───┐
│ 🛰 ✓ RTK FIXED    ±1.8 cm          │
│ Auto-dùng trong 3...               │
│ [✓ Dùng ngay]  [⏸ Đợi tốt hơn]    │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░ ← countdown │
└────────────────────────────────────┘
```

**State machine**:
- `SEARCHING` → orange/gray bar, không có countdown
- `REACHED` → green bar, countdown 3s, button "Đợi tốt hơn" reset countdown nếu user muốn

Methods của bar object:
- `update({accuracy, status, samples, elapsed})` — refresh UI
- `startAutoAccept(ms, callback)` — countdown + callback
- `onAccept(fn)`, `onCancel(fn)` — wire button clicks
- `hide()` — remove element

---

### 11.6 — Accuracy circle với màu theo status

Sửa `currentLocationAccuracyCircle` cũ:

```javascript
function _updateAccuracyCircle(lat, lon, acc) {
    if (currentLocationAccuracyCircle) map.removeLayer(currentLocationAccuracyCircle);
    const color = rtkStatus(acc).color;
    currentLocationAccuracyCircle = L.circle([lat, lon], {
        radius: acc,
        color, fillColor: color, fillOpacity: 0.15, weight: 1
    }).addTo(map);
}
```

→ FIXED: chấm xanh nhỏ xíu (~5cm bán kính); FLOAT: vàng ~30cm; DGPS: xanh dương ~3m; SPS/Phone: xám rộng ~10m.

---

### 11.7 — Warn khi RTK không Fixed sau 30s

Trong `getBestFix`, nếu `mode === 'rtk'` và sau 30s vẫn `accuracy > 0.5`:

```javascript
if (mode === 'rtk' && Date.now() - bar.startTime > 30000 && bestFix.coords.accuracy > 0.5) {
    bar.showWarning({
        title: 'Chế độ RTK đang chọn nhưng accuracy ±' + formatAccuracy(bestFix.coords.accuracy),
        body: 'Bạn có thể chưa setup mock location. Kiểm tra Nuwa app đã connect Luka chưa.',
        actions: [
            { label: 'Hướng dẫn', onClick: () => openHuongDanRtk() },
            { label: 'Tiếp tục đợi', onClick: () => bar.dismissWarning() }
        ]
    });
}
```

---

### 11.8 — Schema sheet mở rộng (22 → 24 cột)

| Index | Tên cột | Key payload JS | Ghi chú |
|---|---|---|---|
| ... | (giữ nguyên 0-21) | ... | |
| **[22]** | **Độ chính xác (m)** | **accuracy** | `pos.coords.accuracy` lưu raw, vd `0.018` |
| **[23]** | **Chế độ GPS** | **gpsMode** | `'rtk'` / `'phone'` |

**GAS update**:
```javascript
const HEADER = [..., 'Số lượng đèn', 'Độ chính xác (m)', 'Chế độ GPS'];
const FIELD_MAP = {
    ..., 'accuracy': 'Độ chính xác (m)', 'gpsMode': 'Chế độ GPS'
};
```

**Migration**: row cũ không có cột 22-23 → `ensureHeader()` tự thêm. App đọc undefined → default empty string. Sheet hiển thị OK.

**Audit trail**: sau này có thể query "marker nào đo bằng RTK?" hoặc filter Excel theo `Độ chính xác < 0.1`.

---

### 11.9 — Precision tọa độ conditional

Mọi nơi đang `lat.toFixed(6)` thay bằng `formatCoord(lat)`. Mọi `Math.round(x)` cho VN2000 thay bằng `formatVn2000(x)`.

Marker cũ (lưu integer VN2000) vẫn xem được — chỉ display chính xác hơn cho marker mới khi RTK.

---

### 11.10 — Refactor 7 call sites GPS

Toàn bộ 7 call sites dùng `getBestFix` (6 interactive + 1 quickMode), trừ 1 chỗ
watchPosition liên tục giữ nguyên cấu trúc nhưng dùng GPS_MODES config:

| Vị trí | Hàm | Đổi sang |
|---|---|---|
| [index.html:3766](index.html#L3766) | `startAddMarker` lấy GPS auto | `await getBestFix()` |
| [index.html:4732](index.html#L4732) | `startTrackingCurrentLocation` watchPosition | giữ watch, options đọc `GPS_MODES[currentGpsMode]` |
| [index.html:4834](index.html#L4834) | `centerOnUserLocation` | `await getBestFix()` |
| [index.html:4853](index.html#L4853) | "Vị trí hiện tại" trong form | `await getBestFix()` |
| [index.html:5235](index.html#L5235) | Routing fallback | **`await getBestFix({ quickMode: true })`** — silent, no tracking bar, timeout 8s |
| [index.html:5247](index.html#L5247) | Geocode lat/lon | `await getBestFix()` |
| [index.html:5305](index.html#L5305) | "Định vị" trong marker popup | `await getBestFix()` |

Tất cả 7 sites đều có `maximumAge: 0` (không stale) — quickMode chỉ khác ở
timeout ngắn (8s) + không hiện UI.

---

### 11.11 — Setup hardware cần thiết (Tersus Luka)

| Bước | Việc |
|---|---|
| 1 | Pair Luka qua Bluetooth Android |
| 2 | Cài Nuwa (APK từ tersus-gnss.com) |
| 3 | Config NTRIP trong Nuwa (VINAGEO/VRSNT) |
| 4 | Chờ RTK FIXED trong Nuwa (góc dưới hiển thị quality) |
| 5 | Enable Developer Options → Mock location app = Nuwa |
| 6 | Trong Nuwa: Device → Output → "Output to system location" ON |
| 7 | Verify: mở `https://www.maptiler.com/whereami/` → accuracy ≈ 0.02m |
| 8 | Mở app khảo sát → ☰ → Thiết bị GPS → chọn 🛰 RTK |

**NTRIP**: cần subscription. HCMC/Bình Dương/Long An phổ biến VINAGEO. Liên hệ vinageoit.com.

---

### Checklist implement

- [x] (P13a) `GPS_MODES` config + state + helpers (`formatAccuracy`, `rtkStatus`, `formatCoord`, `formatVn2000`) ✅
- [x] (P13a) Toggle UI section "Thiết bị GPS" trong ☰ Settings ✅
- [x] (P13a) GAS HEADER thêm cột 23-24 (`Độ chính xác (m)`, `Chế độ GPS`) — cần redeploy + `updateAllSheetsHeader()`
- [x] (P13a) syncRowToGAS payload thêm accuracy + gpsMode ✅
- [x] (P13b) `getBestFix(opts)` unified function — hỗ trợ `forceMode` + `quickMode` ✅
- [x] (P13b) `#gpsTrackingBar` HTML + JS state machine ✅
- [x] (P13b) Refactor 6 interactive call sites + 1 quickMode (routing fallback) ✅
- [x] (P13b) `averageFixes` với MAD filter ✅
- [x] (P13b) Auto-accept countdown 3s ✅
- [x] (P13b) Accuracy circle với màu rtkStatus ✅
- [x] (P13c) Precision tọa độ conditional (`formatCoord` trong popup + form) ✅
- [x] (P13c) VN2000 precision (lưu integer cho phone, conditional theo formatVn2000)
- [x] (P13c) Warn khi RTK không Fixed sau 30s + nút Hướng dẫn ✅
- [x] (P13c) `startTrackingCurrentLocation` dùng GPS_MODES config ✅
- [x] (P13c) huongdan.html section "Cấu hình GPS" (Phone + RTK Tersus) ✅ (đã thêm từ trước trong session)
- [x] (P13c) Update bảng schema cột sheet trong tài liệu — 25 cột ✅

---

## Roadmap 2026 — Kế hoạch hoàn thiện product

Phần mềm hiện tại đạt **~75% completeness** cho product khảo sát chiếu sáng chuyên nghiệp. Roadmap dưới đây bổ sung 5 nhóm tính năng còn thiếu, chia theo priority + effort. Mỗi tính năng có prompt implement riêng (P21-P42) trong `prompts.md`.

### Overview nhóm tính năng

| Nhóm | Tính năng | Trạng thái | Q ưu tiên |
|---|---|:---:|:---:|
| **Vận hành** (13) | Ticketing, Bảo trì, Task, Notification | ⏳ | Q1 |
| **Analytics** (14) | Dashboard, Mẫu NN, Email report, Chữ ký số | ⏳ | Q1-Q2 |
| **Tích hợp** (15) | Zalo OA, REST API, SCADA, SMS | ⏳ | Q2 |
| **Field nâng cao** (16) | Voice, QR, Polygon, Đo | ⏳ | Q2-Q3 |
| **DevOps** (17) | Tests, Sentry, CI, Modularize | ⏳ | Q1 |
| **SaaS** (18) | CLI, Multi-tenant, Billing, Verticals | ⏳ | Q3-Q4 |

Xem `prompts.md` § "Session Tính năng 13-18" cho bộ prompt implement từng phần.

---

## Tính năng 13 — Quản lý vận hành

### 13.1 Ticketing sự cố (`SuCo`)

**Mục tiêu**: Ghi nhận báo cáo hư hỏng/sự cố từ khảo sát viên hoặc dân, gán cho nhân sự xử lý, tracking đến khi đóng.

**Sheet mới**: `SuCo` — 12 cột

| Idx | Cột | Mô tả |
|---|---|---|
| 0 | ID | `SC_2026_001` tự sinh |
| 1 | Marker ID | Liên kết với trụ (ID hoặc tên) |
| 2 | Loại sự cố | `chay`/`toi`/`nghieng`/`gay`/`mat_cap`/`khac` |
| 3 | Mức độ | `khẩn`/`cao`/`trung`/`thấp` |
| 4 | Mô tả | Text |
| 5 | Ảnh | URLs cách nhau `;` |
| 6 | Người báo | Username |
| 7 | Người xử lý | Username (nullable, admin gán) |
| 8 | Trạng thái | `moi`/`dang_xu_ly`/`da_xu_ly`/`da_dong` |
| 9 | Thời gian tạo | ISO timestamp |
| 10 | Thời gian đóng | ISO timestamp |
| 11 | Ghi chú xử lý | Text |

**UI**: 
- Nút 🚨 trên popup marker → mở form báo sự cố
- Trang `/admin/su-co` list + filter + assign
- Badge đỏ trên topbar khi có sự cố mới chưa xử lý
- Marker hiển thị glow đỏ khi có sự cố `moi` hoặc `dang_xu_ly` chưa đóng

**Prompt**: P21 trong `prompts.md`

### 13.2 Lịch bảo trì (`BaoTri`)

**Mục tiêu**: Lên lịch bảo trì định kỳ (thay bóng đèn, kiểm tra tủ điện, đo cáp), nhắc nhở khi đến hạn.

**Sheet mới**: `BaoTri` — 10 cột

| Idx | Cột |
|---|---|
| 0 | ID |
| 1 | Marker ID |
| 2 | Loại bảo trì (`thay_den`/`kiem_tra_tu`/`do_cap`/`ve_sinh`) |
| 3 | Chu kỳ (tháng, VD 6, 12, 24) |
| 4 | Lần cuối thực hiện |
| 5 | Lần tới (auto tính) |
| 6 | Nhân sự phụ trách |
| 7 | Trạng thái (`chờ`/`đang`/`xong`/`trễ`) |
| 8 | Ghi chú |
| 9 | Ảnh sau bảo trì |

**Logic**:
- Cron mỗi ngày (GAS trigger): check `Lần tới < today + 7 ngày` → status `trễ` (nếu đã qua) hoặc `sắp đến` → notification
- Dashboard hiển thị số bảo trì trễ/tuần này

**Prompt**: P22

### 13.3 Assign task + Workflow duyệt

**Mục tiêu**: Admin gán task (khảo sát khu vực X) cho user, user submit → admin approve.

**Sheet mới**: `NhiemVu` — 9 cột (ID, người giao, người nhận, mô tả, khu vực, deadline, status, kết quả, thời gian đóng)

**Workflow**:
```
draft → assigned → in_progress → submitted → approved / rejected → closed
```

**UI**: Trang `/admin/nhiem-vu` (admin) + section "Nhiệm vụ của tôi" trong ☰ panel (user).

**Prompt**: P23

### 13.4 Notification Push

**Mục tiêu**: Notify user khi có sự cố mới / task gán / bảo trì đến hạn.

**Cơ chế**:
- **Browser Push API** (chỉ Chrome/Edge, cần HTTPS)
- **Fallback**: Poll GAS mỗi 60s, hiện toast trên UI
- **Zalo OA** (integrated ở tính năng 15.1)

Client subscribe → GAS lưu endpoint → khi có event trigger send.

**Prompt**: P24

---

## Tính năng 14 — Analytics & Báo cáo chính thức

### 14.1 Dashboard KPI

**Mục tiêu**: Trang `/admin/dashboard` với biểu đồ và số liệu tổng quan.

**5 KPI chính**:
1. Tổng số trụ / tủ theo địa bàn (bar chart)
2. Tỷ lệ trụ đã khảo sát vs chưa (donut)
3. Số sự cố mới / đang xử lý / đã xong (bar 30 ngày)
4. Số bảo trì đến hạn tuần này (số + badge)
5. Hiệu suất khảo sát viên (bar: số marker tạo/tuần)

**Thư viện**: Chart.js 4 (lazy load, ~150KB gzipped)

**Prompt**: P25

### 14.2 Báo cáo theo mẫu Nhà nước (TT06/2016, TCVN 7722)

**Mục tiêu**: Xuất báo cáo Excel/PDF theo mẫu chuẩn cho phòng KTHT.

**3 mẫu bắt buộc**:
1. **Báo cáo tháng** — số trụ, số sự cố, số bảo trì thực hiện
2. **Báo cáo tình hình chiếu sáng** (theo TT06/2016, Bộ Xây dựng)
3. **Danh mục thiết bị** (theo TCVN 7722, TT39/2009)

Mỗi mẫu có template Excel riêng với logo, header, footer chuẩn. Admin config được logo + tên phòng.

**Prompt**: P26

### 14.3 Email report định kỳ

**Mục tiêu**: Tự động gửi báo cáo tháng qua email cho lãnh đạo.

**Cơ chế**:
- GAS trigger cron ngày mùng 1 mỗi tháng
- Tạo báo cáo tháng trước → attach PDF vào email
- Gửi qua Gmail API (dùng account chạy GAS)
- Config danh sách người nhận trong sheet `Setting`

**Prompt**: P27

### 14.4 Chữ ký số (Digital Signature)

**Mục tiêu**: Ký PDF bản vẽ bằng chứng thư số (USB token / cloud CA VN).

**Cơ chế**:
- Client tạo PDF → server-side sign qua library `pdf-lib` + private key
- Support **VNPT-CA**, **BKAV-CA**, **FPT-CA** (3 CA lớn nhất VN)
- Chứng thư gắn vào cuối PDF, verify được bằng Adobe Reader

**Prompt**: P28

---

## Tính năng 15 — Tích hợp bên ngoài

### 15.1 Zalo Official Account integration

**Mục tiêu**: Dân báo sự cố qua Zalo OA → auto-tạo ticket trong app.

**Cơ chế**:
- Đăng ký **Zalo Official Account** (miễn phí cấp thấp)
- User chat với OA → chọn "Báo sự cố" → gửi ảnh + vị trí
- Webhook từ Zalo → GAS endpoint → tạo row trong `SuCo`
- Admin nhận notification, xử lý → gửi phản hồi qua Zalo

**Prompt**: P29

### 15.2 REST API

**Mục tiêu**: Cho hệ thống khác (SCADA, ERP) đọc/ghi dữ liệu.

**Endpoints**:
```
GET  /api/markers?district=Quan1     → list
POST /api/markers                     → create
GET  /api/su-co?status=moi           → filter
POST /api/reports/monthly            → trigger report
```

**Auth**: API key (Bearer token) sinh cho từng client, có rate limit.

**Prompt**: P30

### 15.3 SCADA/IoT read (optional, cho city)

Chỉ implement nếu có khách hàng cụ thể yêu cầu — chi phí lớn, ROI thấp cho MVP.

### 15.4 SMS gateway

Notify qua SMS khi có sự cố khẩn cấp. Dùng **Twilio** (~$0.05/SMS) hoặc **Viettel SMS Brandname** (~250 VND/SMS).

---

## Tính năng 16 — Field Survey nâng cao

### 16.1 Voice note trên marker

**Mục tiêu**: Ghi âm ghi chú nhanh khi tay đang cầm thiết bị/RTK.

**Cơ chế**:
- MediaRecorder API → Blob → upload GDrive
- Marker có cột mới `Ghi âm` (URL)
- Popup có nút play

**Prompt**: P31

### 16.2 QR/Barcode scan tag trụ

**Mục tiêu**: Nhiều trụ có dán tag QR/số hiệu → scan để nhập nhanh ID.

**Thư viện**: `html5-qrcode` (~30KB, dùng camera phone)

**Prompt**: P32

### 16.3 Vẽ vùng polygon (khu vực chiếu sáng)

**Mục tiêu**: Vẽ vùng polygon để đánh dấu "khu vực đã khảo sát" hoặc "cụm dân cư".

**Cơ chế**: Leaflet Draw plugin → lưu GeoJSON vào sheet `Vung`

**Prompt**: P33

### 16.4 Đo khoảng cách trên bản đồ

**Mục tiêu**: Click 2 điểm trên map → hiện khoảng cách + đường đi.

**Prompt**: P34

---

## Tính năng 17 — DevOps & Quality

### 17.1 Smoke tests với Playwright

**Mục tiêu**: 5 test critical flow chạy tự động trên PR.

**Tests**:
1. Login admin + user
2. Add marker mới với ảnh
3. Sửa marker + sync
4. Xuất PDF bản vẽ
5. Switch district + load CAD

**CI**: GitHub Actions chạy trên mỗi PR, block merge nếu fail.

**Prompt**: P35

### 17.2 Sentry monitoring

**Mục tiêu**: Track lỗi production, giảm MTTR.

**Setup**: 
- Free tier 5k errors/tháng
- Instrument client-side: `window.onerror` + `sw.js` fetch errors
- Filter noise (adblock, extensions)

**Prompt**: P36

### 17.3 Progressive module extraction

**Mục tiêu**: Split `index.html` 7000 dòng thành modules.

**Thứ tự**:
1. `lib/vn2000.js` — conversions
2. `lib/utils.js` — haversine, format, sanitize
3. `lib/dxf.js` — CAD helpers
4. `modules/print.js` — PDF export
5. `modules/excel.js` — Excel export
6. `modules/cable.js` — sơ đồ cáp

Dùng ES modules native (`<script type="module">`), không cần build tool ban đầu.

**Prompt**: P37

### 17.4 Unit tests với Vitest

**Mục tiêu**: Coverage 80% pure functions.

Tests cho:
- `convertLatLonToVn2000` + reverse
- `haversineM`
- `_cleanMText` MTEXT parser
- `normalizeTextSearchable`
- `averageFixes` MAD filter

**Prompt**: P38

---

## Tính năng 18 — SaaS Foundation

### 18.1 CLI onboarding tool

**Mục tiêu**: Setup khách hàng mới trong 5 phút thay 4-8 giờ.

**Interface**:
```bash
npx lighting-survey-setup
? Tên khách hàng: Cần Giuộc
? Google account: admin@cangiuoc.gov.vn
? Danh sách địa bàn: Chọn từ preset
✓ Tạo Google Sheet + share với admin
✓ Deploy GAS + set Script Properties
✓ Tạo GitHub repo + Pages
✓ Send email hướng dẫn user

Thời gian: 3 phút
```

**Auth**: OAuth Google API (Sheets + Drive + Apps Script scope).

**Prompt**: P39

### 18.2 Multi-tenant Supabase

**Mục tiêu**: Chuyển từ instance-per-customer sang single instance multi-tenant.

**Schema**:
```sql
tenants (id, name, plan, created_at)
users (id, tenant_id, email, role)
markers (id, tenant_id, ...25 columns...)
su_co (id, tenant_id, ...)
```

Row Level Security (RLS) enforce `tenant_id = auth.tenant_id`.

**Prompt**: P40

### 18.3 Billing với Payos

**Mục tiêu**: Subscription tự động cho SaaS.

**3 tier**:
- **Free**: 2 user, 1 địa bàn, 200 marker
- **Pro**: 500k VND/tháng, 10 user, unlimited marker
- **Enterprise**: 1.5M/tháng, unlimited user, custom template

**Payment**: Payos VN (1.5% + 500đ/giao dịch, hỗ trợ VNPay/Momo/thẻ).

**Prompt**: P41

### 18.4 Vertical expansion

**Mục tiêu**: Mở rộng từ chiếu sáng sang các asset type khác.

**Wave 1** (Q4 2026):
- 🚦 Đèn tín hiệu giao thông
- 📹 Camera an ninh

**Wave 2** (Q1 2027):
- 🚰 Trụ nước sinh hoạt
- 📡 Trụ viễn thông

Với architecture modular (17.3), thêm mỗi vertical chỉ cần config `TYPE_CONFIG` + template báo cáo.

**Prompt**: P42

---

## Tính năng 19 — CAD Pre-flight Validation & Normalization (2026-08) ✅ DONE

### 19.1 Mục tiêu

Bản vẽ AutoCAD từ nhiều nguồn có thể sai (đơn vị mm/km thay m, zone/datum không declare, layer name lung tung, entity mix có ARC/HATCH không parse được). Cần **kiểm tra tự động khi upload** và cho phép **auto-fix trước khi render** để giảm bug support.

### 19.2 3-tier validation

| Tier | Trigger | Auto-fix |
|---|---|---|
| **A. Blocker** | Binary DXF, thiếu EOF, không có entity, coord range >1M km | Không — chặn upload, hướng dẫn Save As |
| **B. Warning** | Unit sai (bounds ~1e9 hoặc <1000), bounds >100km (nhiều zone), layer tiếng Việt có dấu, entity count <10 | Suggest fix với 1 click (÷1000 hoặc ×1000, rename layer) |
| **C. Info** | Không có Layer LIGHTING_*, thiếu TEXT layer, entity distribution bất thường | Chỉ tag, không fix |

### 19.3 UI Pre-flight report modal

Hiển thị SAU parse, TRƯỚC render:
```
✅ 1247 entities đọc được (LINE 892 · POLYLINE 234 · TEXT 121)
⚠  Đơn vị có thể sai — bounds 45km × 60km → nghi = mm  [Chia 1000] [Bỏ qua]
⚠  Layer "0" chiếm 89% entities  [Auto-map STANDARD] [Bỏ qua]
ℹ  Không có Layer LIGHTING_POLE — không detect được trụ độc lập

[Sửa tất cả tự động]  [Áp dụng có chọn lọc]  [Bỏ qua & Upload]
```

### 19.4 Detection heuristics

- **Unit detect**: bounds width/height. Nếu >1e8 → mm (÷1000). Nếu <1000 → km (×1000). Chuẩn m → 1000..1e6.
- **Zone detect**: centroid Easting % 100000. Nếu ~500000 → zone TM chuẩn. Xa 500000 → local grid, suggest offset check.
- **Layer mapping**: dict keyword → chuẩn (`đèn|pole|cot` → `LIGHTING_POLE`; `cáp|cable|dây` → `LIGHTING_CABLE`; ...)

### 19.5 Implementation

- `_validateDxf(entities, bounds, layers)` → return `{blockers, warnings, infos}` với `fixKey` cho warning nào có auto-fix
- `_applyDxfFix(fixKey, entities, bounds, layers)` — pure function, deep-clone points, return `{entities, bounds, layers}`. Chain được nhiều fixes.
  - `unit_mm` → scale ×1/1000 (bao gồm radius của CIRCLE)
  - `unit_km` → scale ×1000
  - `layer_map` → rename theo `LAYER_MAP` dict (regex Vietnamese + English)
- Modal `#dxfPreflightModal` — 3 section (🚫 blocker / ⚠ warning + checkbox / ℹ info). Footer 3 nút: **Sửa tất cả tự động** / **Áp dụng có chọn lọc** / **Bỏ qua & Upload**
- `_showDxfPreflightModal(v, entities, bounds, layers)` → Promise<{ok, entities?, bounds?, layers?}>
- Log mọi fix vào `LichSu` qua `_logAction('dxf_fix')`

**Prompt**: P43 (V1), P44 (V2 auto-fix)

---

## Tính năng 20 — Preset library cho offset local grid (2026-08) ✅ DONE (V1 + V2 shared GAS)

### 20.1 Mục tiêu

Hiện chỉ có 1 preset hardcode "Tham Lương". Với 10+ dự án khác nhau, cần **preset library** để user quản lý, share, và **calibrate 2 điểm** để tự tính offset khi có dự án mới.

### 20.2 Data structure

```json
{
  "id": "uuid-v4",
  "name": "Tham Lương",
  "region": "Bình Tân, TPHCM",
  "dE": -391.75,
  "dN": 223.86,
  "cm": 105.75,
  "k0": 0.9999,
  "verify": "10 điểm C1.01-C1.10 sai lệch 0.000m",
  "createdBy": "admin",
  "createdAt": "2026-08-05T10:00:00Z"
}
```

### 20.3 Storage tiers

| Tier | Nơi lưu | Ai sửa | Chia sẻ |
|---|---|---|---|
| **v1** | `localStorage.cad_offset_presets` (JSON array) | Chính user | Không |
| **v2** | Sheet `OffsetPresets` (GAS action `list_presets` / `save_preset` / `delete_preset`) | Admin | Toàn team |

### 20.4 UI upgrade — modal upload CAD

Thay input dE/dN + 1 nút "Tham Lương":
```
🔀 Bù offset local grid
[Chọn preset ▾ Tham Lương / Cần Giuộc / Q.Bình Tân / + Tạo mới]
ΔE: [-391.75] m   ΔN: [+223.86] m   [💾 Lưu preset này]
Preset: "Tham Lương" (verify 10 điểm ~0.000m)  [✏ Sửa] [🗑]
```

### 20.5 🎯 Calibrate 2 điểm (killer sub-feature)

Cho phép user tự tìm offset khi có dự án mới:

1. Bấm **"🎯 Calibrate 2 điểm"** trong modal upload
2. Click điểm 1 trên bản vẽ CAD (đã render tạm với offset=0) → app hỏi "Tọa độ chuẩn?"
3. User nhập từ báo cáo trắc địa, HOẶC click 1 marker CSV đã import
4. Lặp lại với điểm 2 (≥100m từ điểm 1)
5. App tự tính:
   - Nếu 2 vector `local → chuẩn` parallel → `dE, dN` (pure translation)
   - Nếu chênh xoay/scale → `dE, dN, rotation, scale` (affine — dùng cho P19 calibration đã có)
6. Prompt "Lưu thành preset?" → append vào library

### 20.6 Implementation

**Client** (`index.html`):
- **2-tier storage**: `cad_offset_presets_shared` (TTL 5 phút, sync GAS) + `cad_offset_presets_local` (mỗi user riêng). Merge với `source` tag.
- `_getCadOffsetPresets()` sync merge + migrate legacy key `cad_offset_presets` → local
- `_syncSharedPresets(force)` async fetch GAS `list_presets`, cache TTL
- `_saveCadOffsetPreset(preset, mode)` async — mode 'local' hoặc 'shared'; shared cần admin credentials
- `_deleteCadOffsetPreset(id, source)` async — block xóa seed `vn2000_std` + `tham_luong`
- `_getAdminAuth()` prompt password 1 lần/session, cache `sessionStorage`
- Sync on login: `_showApp()` gọi `_syncSharedPresets(false)` background
- UI dropdown: badge `🌍 shared` vs `👤 local`; save flow: confirm dialog cho admin chọn mode
- **Calibrate 2 điểm** (`_openCalibrateModal`, `_calibrateCompute`, `_calibrateApply`) — auto detect dE/dN + save preset

**GAS** (`gas-khaosat.js`):
- Sheet `OffsetPresets` auto-create qua `_getOrCreatePresetSheet()`, seed 2 default
- 3 handlers: `handleListPresets` (public), `handleSavePreset` (admin), `handleDeletePreset` (admin, block seed)
- Log qua `_logToHistory({loaiThaoTac: 'preset_create/update/delete'})`

**Prompt**: P45 (V1 local), P46 (calibrate), P47 (V2 shared GAS) — **cần redeploy GAS**

---

## Tính năng 21 — CAD Generator: Bản vẽ thiết kế chiếu sáng hoàn chỉnh (2026-08) ✅ DONE (Phase A → C+ full)

### 21.1 Spec đã chốt

| Attribute | Value |
|---|---|
| Output | **DXF + PDF** (cả 2 cùng lúc, có option zip) |
| Khổ giấy | **A3 landscape** (420×297mm) — fix cho MVP |
| Tỉ lệ | **1:1000** default (config được 1:500 / 1:1000 / 1:2000) |
| Compatibility | **AutoCAD 2021** (format R2018 AC1032, backward-compatible) |
| Encoding | UTF-8 + `$DWGCODEPAGE = ANSI_1258` (tiếng Việt có dấu) |
| Cable label | Chỉ **mét** (VD "52m") — không tiết diện/công suất |
| Title block | **Multi-template** — 3 templates built-in + custom upload |
| Block library | **2 track**: placeholder (tôi generate ngay) + kỹ sư CAD design đẹp (swap file sau, không đụng code) |

### 21.2 Kiến trúc — Approach B (dxf-writer + custom BLOCK/ATTRIBUTE)

Dùng `dxf-writer` npm (~50KB, CDN esm.sh — cache-first qua SW `cdn-libs-v2`) làm base. Tự viết ~200 dòng custom code cho:
- BLOCK extraction từ file .dxf (parse BLOCKS section)
- INSERT block với ATTRIBUTES (dxf-writer thiếu, spec DXF R2018 group codes 66/2/1)
- HEADER overrides ($INSUNITS=6 meters, $DWGCODEPAGE=ANSI_1258, $INSBASE offset để giữ precision cm)

**Precision fix**: VN2000 ~1.19M Northing / 600K Easting → subtract offset trước khi ghi entity:
```
x_dxf = vn2000.x - 500000
y_dxf = vn2000.y - 1000000
$INSBASE = (500000, 1000000, 0)  // AutoCAD tự shift lại khi mở
```

### 21.3 Block library — 8 placeholder blocks

Path `assets/dxf-blocks/`:

| File | Ký hiệu placeholder | Kích thước |
|---|---|---|
| `pole_stk_1l.dxf` | Cột thẳng + 1 cần trái + circle đèn | 1×2m |
| `pole_stk_2l.dxf` | Cột + 2 cần đối xứng + 2 circles | 2×2m |
| `pole_tt.dxf` | Cột + hình bát giác trên đỉnh | 1.5×2m |
| `pole_htlt.dxf` | Cột + tam giác | 1×2m |
| `pole_ttlt.dxf` | Cột + hình vuông | 1×2m |
| `cabinet_noi.dxf` | Hình chữ nhật viền dày | 1×1.5m |
| `cabinet_ngam.dxf` | Hình chữ nhật gạch chéo | 1×0.5m |
| `north_arrow.dxf` | Mũi tên + chữ "B" | 2m tall |

**Handoff kỹ sư CAD**: gửi 8 file cùng tên → user thay file trong thư mục → không đụng code (path cố định trong `CAD_BLOCK_URLS`).

**INSERT scale**: 10x với tỉ lệ 1:1000 (biểu tượng 10m thực → 1cm giấy → dễ nhìn).

### 21.4 Title block templates

Path `assets/dxf-templates/`, kích thước 190×50mm (chuẩn TCVN 7285), đặt góc dưới-phải A3:

| File | Đối tượng | ATTDEF tags |
|---|---|---|
| `title_state.dxf` | 🏛 Nhà nước (UBND/Sở XD/TT QLGT) | TT_QLGT, CV_PHU_TRACH, CS_KHU_VUC, NGUOI_LAP, BV_SO, SHBV, NGAY, TI_LE |
| `title_consulting.dxf` | 🏢 Tư vấn thiết kế | CHU_DAU_TU, DON_VI_TK, CHU_NHIEM, KS_TK, NGUOI_VE, KIEM_TRA, NGAY, TI_LE |
| `title_contractor.dxf` | 🏗 Nhà thầu thi công | BEN_A, BEN_B, GIAM_SAT, KT_THI_CONG, NGAY_DUYET, TI_LE |

**Config JS** trong `index.html`:
```js
const TITLE_TEMPLATES = {
  state: {
    label: '🏛 Nhà nước',
    file: 'assets/dxf-templates/title_state.dxf',
    fields: [
      { key: 'TT_QLGT', label: 'TT Quản lý giao thông', default: 'Trung tâm quản lý giao thông TP.HCM' },
      { key: 'CV_PHU_TRACH', label: 'Chuyên viên phụ trách', default: '' },
      ...
    ]
  },
  consulting: {...}, contractor: {...}
};
```

**Custom template upload** (Phase C): user upload .dxf → app parse ATTDEF → hiện form dynamic → save vào `localStorage.cad_title_templates` với id/label/dxfContent base64/fields.

**Template `dienluc`** (`⚡ Tư vấn điện lực`) — strip đáy đơn giản, cùng renderer `_drawKnop12TitleStrip`.

### Template `knop12` — KNỞ P12 Trần Thiện Chánh (chuẩn TP.HCM)

**Trigger**: `templateId === 'knop12'` → `_drawTitleBlockKnop12()` render inline (không load .dxf file).

**Hàm**: `_drawTitleBlockKnop12(push, escape, wrap, md, tbX, tbY, sheetIdx, sheetTotal, tbWOverride)` — index.html line ~9763.

**Layout khung tên** (baseW=320m @ 1:1000, tbH=55m):

```
colBase = [0, 70, 88, 158, 196, 289, 320]  → 6 cột
 C0(TT QLGT,70m) | C1(logo,18m) | C2(CTCP,70m) | C3(NL,38m) | C4(BẢN VẼ,93m) | C5(SHBV,31m)
 Tên TT QLGT     | ○ logo       | Tên CTCP     | NGƯỜI LẬP  | "BẢN VẼ..."     | Soát xét
────────────────────────────────────────────────────────────────────────── r12 = tbY+27 (full-width)
 Chuyên viên...  |              | Chiếu sáng.. | (nhãn)     | BẢN VẼ: [tên]   | Bản vẽ số ──── rShbv=tbY+20
                 |              |              |            | Tỷ lệ: 1/1000   | Ngày:
────────────────────────────────────────────────────────────────────────── r23 = tbY+13 (full-width)
 [NV TT QLGT]   |              | [NV CTCP]    | [Người lập]|                  |
──────────────────────────────────────────────────────────────────────────────────── y1 = tbY+55
```

**Rows**: `r12 = tbY+27` (full-width: tên tổ chức ↑ / nhãn ↓), `r23 = tbY+13` (full-width: nhãn ↑ / tên ↓), `rShbv = tbY+20` (SHBV-only: chia "Soát xét" / "Bản vẽ số").

**Text center-justify**: DXF group `72=1` + alignment point `11/21` tại trung tâm cột (thay vì manual offset).

**Fields** trong `TITLE_TEMPLATES.knop12`:
```
TT_QLGT_NAME, CV_PHU_TRACH, NV_TT_QLGT   → C0
CTCP_NAME, CS_KHU_VUC, NV_CTCP           → C2
NGUOI_LAP                                 → C3
TEN_BAN_VE, DIA_CHI, TI_LE, SHBV_PATTERN, NGAY → C4+C5
```

**Title strip** — `_drawKnop12TitleStrip()` vẽ thêm 25m chiều cao trên vùng marker (line ~9872):
- Separator ngang
- Dòng 1 (sz=7m): "BẢN VẼ SƠ ĐỒ TUYẾN TRẠM ĐÈN HỆ THỐNG CHIẾU SÁNG ĐÔ THỊ"
- Dòng 2 (sz=4.5m): "TỦ ĐIỀU KHIỂN - [TEN_BAN_VE]    TL: 1/[scale]"

**Frame expansion**: `bounds.maxY += 25` trước khi render để frame ôm đủ title strip.

### 21.5 Generator function pipeline

`_generateCadDrawing(opts)` — opts:
```js
{
  templateId: 'state',
  metadata: {...},
  filters: {
    tus: ['CS.C1', 'CS.C2'],          // multi-select tủ điều khiển (row[7])
    basenames: ['C1', 'C2'],           // multi-select basename (normalizeMarkerBaseName của row[1])
    nguoiKS: ['lamvt', 'hungnt'],      // multi-select người khảo sát (row[5])
    phuongXa: ['P.Bình Hưng Hòa']      // multi-select phường/xã (row[18])
  },
  outputOffset: {                       // Hệ tọa độ output — MẶC ĐỊNH VN2000 chuẩn
    dE: 0, dN: 0,                       // (0, 0) = VN2000 chuẩn quốc gia
    presetName: 'VN2000 chuẩn'          // hoặc 'Tham Lương' (-391.75, +223.86), preset khác...
  },
  paper: 'a3', scale: 1000, cm: 105.75
}
```

**Output offset convention** (đối xứng với import offset ở T20):
```
Import (T20 preset library): file_local = chuẩn + (dE, dN) → chuẩn = file_local - (dE, dN)   [TRỪ trước convert]
Export (T21 output offset):  output = chuẩn + (dE, dN)                                        [CỘNG sau convert]
```

→ **Cùng preset library** dùng cho cả 2 luồng. Preset "📍 Tham Lương" (dE=-391.75, dN=+223.86) áp cho export sẽ ra tọa độ khớp bản vẽ AutoCAD Tham Lương (dùng local grid).

**Use case**:
- Default `{dE:0, dN:0}` — xuất VN2000 chuẩn quốc gia (dùng để nộp cơ quan nhà nước, khớp bản đồ hành chính)
- Preset Tham Lương — xuất khớp bản vẽ AutoCAD dự án Tham Lương (kỹ sư có thể import chồng lên bản vẽ cũ)
- Custom preset — user tự nhập dE/dN cho dự án mới

**Filter logic**: AND across dimensions, OR trong mỗi dimension. `[]` hoặc `null` = không filter dimension đó (chọn tất cả).

> ⚠ **Các bước 1–4, 6, 8 dưới đây mô tả thiết kế ban đầu, KHÔNG khớp code.**
> Xem mục "Cơ chế xuất thực tế" ngay bên dưới sơ đồ này.

1. Load dxf-writer + blocks + template (lazy)
2. Init Drawing + set HEADER (INSUNITS=6, DWGCODEPAGE=ANSI_1258, INSBASE offset)
3. Add layers: LIGHTING_POLE (red), LIGHTING_CABLE (magenta DASHED), LIGHTING_TEXT (green), TITLE_BLOCK (white)
4. Register 8 blocks qua `addBlockFromDxf`
5. Filter rows qua `_filterRowsForCadExport(filters)`:
   ```js
   function _filterRowsForCadExport(filters) {
     const rows = loadedData.slice(1);
     const tuSet = new Set(filters.tus || []);
     const bnSet = new Set(filters.basenames || []);
     const ksSet = new Set(filters.nguoiKS || []);
     const pxSet = new Set(filters.phuongXa || []);
     return rows.filter(r => {
       if (tuSet.size && !tuSet.has(String(r[7] || '').trim())) return false;
       if (bnSet.size && !bnSet.has(normalizeMarkerBaseName(r[1]))) return false;
       if (ksSet.size && !ksSet.has(String(r[5] || '').trim())) return false;
       if (pxSet.size && !pxSet.has(String(r[18] || '').trim())) return false;
       return true;
     });
   }
   ```
6. Foreach filtered row:
   - `vn = convertLatLonToVn2000(row[2], row[3], cm)` (đã có, chuẩn QĐ 05/2007)
   - **Apply output offset**: `x_out = vn.x + outputOffset.dE; y_out = vn.y + outputOffset.dN`
   - Subtract INSBASE offset (INSBASE giữ nguyên 500000/1000000 để giữ precision)
   - Chọn block theo `row[6]` (type) + `row[21]` (soLuongDen)
   - `insertBlock(blockName, x_out, y_out, 0, 10)` — scale 10 cho 1:1000
   - `drawText(x_out+2, y_out-1, 0.5, row[1], 'LIGHTING_TEXT')` — label tên trụ
7. Draw cables (từ `row[14]` parent + `row[15]` khoảng cách):
   - **Chỉ vẽ cable nếu CẢ parent lẫn child đều pass filter** (không "dangling cable" ra ngoài filter set)
   - `drawPolyline([[x1,y1], [x2,y2]], false, 0, 'LIGHTING_CABLE')`
   - Midpoint → `drawText(mx, my, 0.3, row[15] + 'm', 'LIGHTING_TEXT')`
8. Insert title block với ATTRIBUTES từ `opts.metadata`
9. Compute viewport bounds → `d.setViewport(bounds)`
10. Return `d.toDxfString()`

**Helpers unique values** (dùng cho UI populate):
- `_getUniqueCabinets()` — đã có
- `_getUniqueBasenames()` — apply `normalizeMarkerBaseName` lên `row[1]`
- `_getUniqueSurveyors()` — unique `row[5]`
- `_getUniquePhuongXa()` — unique `row[18]`

---

### Cơ chế xuất thực tế (khác thiết kế ban đầu ở trên)

`_generateCadDrawing` **không dùng** class `CadDrawing` (`src/core/cad-drawing.js` là dead code)
và **không đọc** `assets/dxf-blocks/*.dxf` (8 file đó đã lỗi thời — đặt tên theo *loại*
`POLE_STK_2L`, trong khi code vẽ theo *trạng thái cải tạo* `row[29]`). Nó tự build mảng
group-code bằng tay rồi `join('\r\n')`.

**Ký hiệu marker = BLOCK sinh từ code, INSERT tại từng vị trí:**

| Thành phần | Cơ chế |
|---|---|
| Định nghĩa block | `_ensureSymbolBlock(key, type, state, opts)` gọi `_drawMarkerSymbol(_bp, 0, 0, ...)` vẽ tại gốc toạ độ → đẩy vào `_blocksDefL` |
| Tên block | `_symBlockName(_stateKey(type,state))` → `SYM_POLE_GIU`, `SYM_CAB_THU`… (18 ký hiệu tối đa) |
| Đặt vào bản vẽ | `push('0','INSERT','8','0','2',bn, '10',x, '20',y, '30','0')` — không scale, không rotation |
| BLOCKS section | `L.splice(_entitiesStartIdx, 0, ...)` chèn vào giữa TABLES và ENTITIES |
| Tên trụ | **TEXT rời** trên layer `'0'` (không dùng ATTRIB) |

Định nghĩa block chỉ sinh cho state **thực sự được dùng** — file 220 marker chỉ có 10 block.
Giảm ~78% dung lượng phần marker (trung bình 70 dòng DXF/ký hiệu → 14 dòng/INSERT).

**Layer**: chỉ 2 layer trong LAYER table — `0` (marker + tên trụ) và `LIGHTING_CABLE`
(đường cáp + nhãn khoảng cách, màu magenta). Entity bên trong block nằm trên layer `0`
nên **thừa kế layer của INSERT** — muốn đẩy marker sang layer riêng chỉ cần sửa 1 chỗ.

⚠ `_drawCableSymbol(push, x1,y1, x2,y2, state, layer)` — tham số `layer` mặc định `'0'`.
Auto-legend và `_generateOverviewDrawing` **không truyền** tham số này (2 generator đó chưa
khai báo LAYER table).

**Lịch sử**: v70 từng bỏ BLOCK vì lỗi parse file asset. Vấn đề nằm ở khâu đọc file, không
phải ở cơ chế BLOCK — khung tên `TITLE_KNOP12` vẫn dùng BLOCK+INSERT chạy tốt suốt thời gian đó.

**Chế độ "block thật" (v200, `opts.realBlocks === true`, checkbox `cgRealBlocks` mặc định bật)** — khắc phục
4 lỗi bên dưới cho bản vẽ mặt bằng: block trích từ bản vẽ mẫu QBT (`src/core/cad-symlib.js`, hằng `CAD_SYMLIB`
sinh bởi `tools/cad-blocks/`). `_csPickBlock(row)` chọn theo loại marker + loại đèn (LED/HPS/MH) + số bóng
(`_X2.._X4`) + tủ KNTT; trạng thái → layer `CS_HIEN_HUU/CS_THU_HOI/CS_THU_CAN_UDC/CS_LAP_MOI/CS_THAY_DEN/CS_THAO_LAP` (màu theo layer,
entity trong block layer 0); INSERT có `41/42/43` = tỉ lệ gốc × scale/1000; xoay = góc app + 90° (combo thật
đèn hướng +X). Tên block chuẩn hoá R12 (`HPS-BETON`, `DEN_HPS`…). Legend: kind `'blk'` INSERT chính block đó (tách tủ nổi/ngầm). Nhãn tên đặt bằng `_csLabelPos` (né hướng đầu đèn).
Bộ sinh mặc định TẮT khi thiếu `realBlocks` (tương thích test/đường gọi cũ). Xem `docs/design-cad-real-blocks.md`.

**Lỗi đã biết, chưa sửa (chế độ ký hiệu cũ):**
- `soLuongDen` (row[21]) **không có tác dụng** — `parseInt(x) || 1` không bao giờ < 1 nên
  `if (soLuong >= 1)` luôn đúng. Khi sửa phải đưa `soLuongDen` vào `_symBlockName`
- Loại 1/2/3/4 vẽ **giống hệt nhau** — `type` chỉ dùng để tách tủ (5,6) vs trụ
- `opts.scale` (1:500/1:1000) **không đổi kích thước ký hiệu** — hardcode theo mét.
  Có BLOCK rồi thì sửa chỉ cần thêm group `41/42/43` vào INSERT
- `row[10]` (`loaiDen`) truyền vào `_drawPoleSymbol` nhưng không được đọc

### 21.6 PDF export song song

Reuse `exportDrawingPDF()` (đã có) — refactor để nhận `opts` từ generator thay vì lấy từ form pdCVPhuTrach/pdCSKhuVuc hiện tại:
- Filter rows theo `selectedTus` (thay `activeTu`)
- Metadata title block từ `opts.metadata`
- Zoom map tự động về 1:1000 A3 landscape (dùng `_zoomToScale` đã có)
- Capture + export PDF như cũ

### 21.7 UI modal `#cadGeneratorModal`

Trigger: nút mới **"📐 Xuất bản vẽ thiết kế"** trong ☰ panel → Xuất dữ liệu.

Layout:
- Khổ giấy: A3 landscape (fix)
- Tỉ lệ: 1:500 / 1:1000 (default) / 1:2000
- Kinh tuyến: 105° / 105.5° / 105.75° / 106°
- **Section "🔀 Hệ tọa độ output"** — chọn tọa độ xuất khớp bản vẽ nào:
  - Dropdown preset: `[VN2000 chuẩn quốc gia (mặc định) / 📍 Tham Lương / <preset khác>...]`
  - ΔE (Easting, m): input số — auto-fill theo preset
  - ΔN (Northing, m): input số — auto-fill theo preset
  - Info nhắc: "Chọn 'VN2000 chuẩn' cho bản vẽ nhà nước; 'Tham Lương' cho khớp bản vẽ dự án Tham Lương cũ."
  - Nút "💾 Lưu preset mới" — save dE/dN hiện tại thành preset trong `cad_offset_presets` (chia sẻ với T20 import)
- **Section "🎯 Bộ lọc đối tượng xuất"** (4 dimensions, accordion collapsible):
  - **Tủ điều khiển** (multi-select với ô tìm kiếm — chọn 1/N/tất cả)
  - **Basename** (multi-select — VD C1, C2, VTS_H232VTS)
  - **Người khảo sát** (multi-select — lamvt, hungnt, adminuser)
  - **Phường/Xã** (multi-select — P.Bình Hưng Hòa, P.Tân Tạo)
  - Live counter: "Sẽ xuất N/M marker" cập nhật khi đổi filter
  - Nút "Bỏ chọn tất cả" + "Chọn tất cả" cho mỗi dimension
- Template khung tên: dropdown → dynamic form theo `template.fields`
- 3 nút: **[Xuất DXF]** / **[Xuất PDF]** / **[Xuất cả 2]** (zip)

**Filter behavior**:
- Empty = không lọc dimension đó (chọn tất cả)
- Multi-select đa dimension AND: chỉ export marker match TẤT CẢ dimensions
- Persist filter chọn cuối cùng vào `localStorage.cad_export_filters` để lần sau tự restore
- Live preview count → user thấy ngay filter hợp lệ chưa

**Zip**: lazy load JSZip (~30KB) chỉ khi user chọn "cả 2". Save file dùng URL.createObjectURL — không cần FileSaver lib.

### 21.8 Files ảnh hưởng

| File | Chi tiết |
|---|---|
| `index.html` | Modal `#cadGeneratorModal`; nút trigger; functions `_loadDxfWriter`, `_loadCadBlock`, `_extractDxfBlock`, `_extractAttdefs`, `_generateCadDrawing`, `_generateCadPdf`, `_batchGenerator`; state `_cadBlockCache`, `TITLE_TEMPLATES`, `CAD_BLOCK_URLS`; refactor `exportDrawingPDF` nhận opts |
| `assets/dxf-blocks/` | 8 file DXF placeholder (~30 dòng mỗi file) |
| `assets/dxf-templates/` | 3 file DXF title block placeholder |
| `sw.js` | Bump cache + add `assets/dxf-*` vào STATIC_ASSETS pre-cache |
| `huongdan.html` | Section mới "18. Xuất bản vẽ thiết kế CAD" |

### 21.9 Reuse existing code

- `convertLatLonToVn2000(lat, lon, cm, k0)` — Helmert + TM chuẩn
- `_filterRowsByTuSet(tuSet)`, `_getUniqueCabinets()` — filter tủ
- `exportDrawingPDF()` — reuse cho PDF path, refactor nhận opts
- `_zoomToScale(scale, mmW, mmH)` — fractional zoom
- `_loadPrintLibs()` — jsPDF + html2canvas lazy loader
- SW `cdn-libs-v2` — auto cache dxf-writer từ esm.sh

### 21.10 Phases

**Phase A — Foundation** (1 tuần)
- dxf-writer lazy loader + verify basic drawing
- 8 placeholder blocks (`assets/dxf-blocks/`)
- Block extractor + injector (`_extractDxfBlock`, `Drawing.prototype.addBlockFromDxf`)
- HEADER + INSBASE precision fix

**Phase B — Generator + PDF** (2 tuần)
- 3 title block templates + ATTRIBUTES injection (`insertBlockWithAttrs`)
- Generator function `_generateCadDrawing(opts)` pipeline
- Refactor `exportDrawingPDF` nhận opts
- Modal `#cadGeneratorModal` + UI
- Zip export DXF + PDF (JSZip lazy)

**Phase C — Polish** (1-2 tuần)
- Preview PDF trong modal (embed iframe)
- Custom template upload + parse ATTDEF + save localStorage
- Multi-sheet split (bounds > 400m width @ 1:1000 A3)

**Tổng effort**: 4-5 tuần. Sau Phase B là đã có sản phẩm dùng được.

**Track song song kỹ sư CAD**: trong khi implement Phase A với placeholder, kỹ sư design 8 blocks + 3 title templates thật sự đẹp → gửi file → user thay vào thư mục → không đụng code.

### 21.11 Verification

**Sau Phase A**:
- F12: `await _loadDxfWriter()` return function OK
- `await _loadCadBlock('pole_stk_2l')` return BLOCK text
- Test: insert 1 block → save DXF → mở AutoCAD 2021 không error

**Sau Phase B**:
- Modal → chọn tủ + template + metadata → "Xuất DXF" → file download → mở AutoCAD 2021
- Verify: layers đúng, blocks INSERT đúng vị trí VN2000, cables nối đúng parent, labels đúng, khung tên có metadata điền, tiếng Việt "Nguyễn Văn A" hiển thị đúng
- "Xuất PDF" → khớp DXF
- "Xuất cả 2" → zip có cả 2 file

**Sau Phase C**:
- Preview PDF hiển thị đúng trước export
- Upload custom title block → dropdown template có option mới
- Multi-sheet: bounds > 500m → warning + suggest 2 tờ

### 21.12 Rủi ro chính

1. **Precision loss** — VN2000 ~1M/600K digits → INSBASE offset. Nếu quên → AutoCAD hiện chấm ở (0,0).
2. **Font tiếng Việt** — DXF encoding sai → "?". Fix: `$DWGCODEPAGE = ANSI_1258` + font STANDARD.
3. **AutoCAD 2021 compat** — dxf-writer emit format cũ có thể warning. Test kỹ với file thật.
4. **Bounds calc sai** → viewport không fit → open thấy trắng. Fix: iterate all inserted entities compute min/max XY.
5. **Placeholder quá xấu** → user hụt hẫng. Mitigate: nói rõ đây là placeholder + link song song với kỹ sư CAD.

### 21.13 Không làm trong T21 (defer)

- **Auto-gen tuyến cáp MST** (T22) — độc lập, làm riêng nhưng cần trước để T21 có data cable đầy đủ
- **Batch export N tủ** (T25) — sau khi T21 stable
- **Live edit text CAD trên map** (T26) — bổ trợ

**Tự xoay cho vừa khung (v203)** — ô `cgAutoRotate` (mặc định tắt): xoay toàn bộ nội dung cho tuyến nằm ngang khi khung nhỏ đi ≥10%, rồi căn giữa trong vùng trống; khung tên không xoay, mũi tên Bắc xoay theo. Code `src/core/cad-rotate.js` (`@@CADROTATE`), thiết kế `docs/design-cad-auto-rotate.md`.

**Bảng ký hiệu chỉ đếm cái được vẽ (v208)**: `_generateCadDrawing` lọc bỏ dòng không toạ độ (`_cgHasCoord`) trước khi vẽ/đếm;
`_qbtLegendRows` không đếm đèn cho trụ STK/BTLT chưa ghi Loại đèn (trụ trang trí vẫn đếm). Xuất xong báo
"⚠ N dòng không có toạ độ" (`_cgNoGpsNote`). Test `tests/legend-count-gps.test.mjs` (ca TQN-4 Quận 8).

**Kiểu chữ DXF**: STYLE STANDARD = `times.ttf`. ⚠ KHÔNG thêm XDATA (`1001 ACAD/1000 Times New Roman`) + bảng APPID vào DXF R12:
v207 thử để sửa lỗi in ra txt.shx thì AutoCAD 2021 không mở được file → v209 gỡ. Lỗi in "?" xử lý trong AutoCAD (STYLE chọn lại phông).

**Template `akt` = mẫu A.K.T – Thay LED CT1 (v206)** — khổ A3, khung trong 397,93 × 281,36, khung tên đáy 41,83 (Công trình · Đơn vị TK + logo A.K.T tô SOLID · Phó GĐ · bảng ký · Tên bản vẽ · Giai đoạn/Tỷ lệ · Địa điểm · Ký hiệu/Tổng số/Năm), ô GHI CHÚ + cột SL. Code `src/core/cad-titleblock-akt.js` (`@@AKTTITLE`); mẫu khổ giấy cố định đi chung đường qua `_cgSheetForm(templateId, rows, real)` trong cad-export.js (QBT | A.K.T). Thiết kế `docs/design-titleblock-akt.md`.

**Template `knop12` = mẫu QBT 2026–2029 (v201+)** — thay layout KNỞ P12 cũ bên dưới: khung tên đáy 52,9, bảng ký hiệu 13 dòng
(+ cột Số lượng) góc dưới phải, tiêu đề đầu tờ, logo CS; đo từ bản vẽ QBT. Code thuần `src/core/cad-titleblock-qbt.js`
(`@@QBTTITLE`), test `tests/titleblock-qbt*.test.*`, thiết kế `docs/design-titleblock-qbt.md`. Mục "Template knop12 — KNỞ P12"
phía trên là lịch sử.

**Prompt**: P48 (Phase A), P49 (Phase B — templates + generator), P50 (Phase B — modal UI + PDF path), P51 (Phase C — preview + custom + multi-sheet)

---

## Tính năng bổ trợ 22-26 — Field & UX enhancements ✅ ALL DONE

### 22 — 🛣 Auto-generate tuyến cáp MST ✅ DONE (P52)

Modal `#autoMstModal` (trigger từ cable toolbar "🌳 Auto MST"). Chọn 1 tủ → chạy Prim MST hoặc nearest-neighbor chain → preview polyline xanh (đỏ nếu >maxSegment) trên map → Apply → batch `syncRowToGAS` update `Marker gốc` + `Khoảng cách`.

- **Prim MST** (`_mstPrim`) — root = tủ (type 5/6), duyệt greedy edge min từ tree ra outside
- **Nearest-neighbor chain** (`_mstNearestChain`) — chuỗi tuần tự đơn giản
- Preview: `L.polyline([[from], [to]])` dashArray `'8 5'` + midpoint label khoảng cách
- Apply: chỉ update rows có change vs current → giảm sync
- Log `_logAction('mst_apply')` với `{edges, algo}`

### 23 — 📥 Import Excel .xlsx ✅ DONE (P53)

Extend `_onCsvImportChange(input)` support `.csv/.xlsx/.xls`. Nếu Excel:
- `_loadExcelJS()` lazy load
- `ExcelJS.Workbook().xlsx.load(buf)` parse
- Nếu workbook >1 sheet → `prompt()` chọn sheet
- Convert cells `row.getCell(i).value` → array of arrays → reuse CSV flow `_detectCsvFormat` + `_openCsvImportModal`

### 24 — 🌐 Reverse-geocode batch ✅ DONE (P54)

Nút `🌐 Điền địa chỉ tự động (Nominatim)` trong ☰ panel section Xuất dữ liệu. Handler `_batchReverseGeocode()`:
- Filter rows thiếu `row[17]` (Đường) hoặc `row[18]` (Phường/Xã)
- Confirm với ước tính thời gian (~N/60 phút, rate limit 1s Nominatim)
- Loop `reverseGeocode(lat, lon)` mỗi 1s, batch `syncRowToGAS` mỗi 10 marker
- **Cancel bằng ESC key** giữa chừng (`document.addEventListener('keydown')` với flag `_batchGeocodeCancel`)
- Progress qua `#loadProgressBar` + toast
- Log `_logAction('batch_geocode')`

### 25 — 📦 Batch export N tủ ✅ DONE (P55)

Nút `📦 Batch N tủ` trong footer CAD generator modal. Handler `_onCgBatchExport()`:
- Iterate `_getUniqueCabinets()` → mỗi tủ generate DXF với `filters.tus = [tuName]`
- Auto metadata: `CS_KHU_VUC + BV_SO` fill theo tên tủ
- Sanitize filename: `String(tu).replace(/[\\/:*?"<>|]/g, '_')`
- Zip toàn bộ `batch-all-tus-<stamp>.zip` qua JSZip lazy
- Skip tủ nào error (log warn, không throw)

### 26 — 🎨 Live edit text CAD trên map ✅ DONE (P56)

Toggle `✏ Chế độ sửa vị trí text CAD` trong CAD info box → text markers thành `draggable: true` + cursor `move` + background vàng dashed.

- `_onCadTextDragEnd(marker, latlng)` — reverse convert Lat/Lon → VN2000 (add offset) qua `_mapLatLonToCadEntityCoord`; snap-to-grid nếu configured; push undo; update `entity.position`; persist IndexedDB
- **Undo stack 10 slots** — `_cadTextUndoStack.push({entity, oldPos})`; **Ctrl+Z** shortcut khi edit mode ON
- **Reset all** — restore từ snapshot `_cadMeta._originalTextPositions` (auto-capture lần đầu bật edit)
- **Snap to grid** — input số (m), 0 = tắt; `Math.round(x/grid) * grid`
- Verify round-trip Lat/Lon ↔ VN2000 với Tham Lương offset: err ~0.07mm (< 1cm)
- Limitation: CAD có affine calibration (P19) chưa fully support — console warn

---

## Implementation Status — T19-T26 (hoàn thành 2026-08-08)

| # | Feature | Prompt | Status | Ghi chú |
|---|---|---|---|---|
| T19 | CAD Pre-flight Validation | P43 + P44 | ✅ | V1 (blocker/warning/info) + V2 auto-fix (unit_mm/km + layer_map với LAYER_MAP dict tiếng Việt) |
| T20 | Preset library offset local | P45 | ✅ | Seed VN2000 chuẩn + Tham Lương |
| T20.5 | Calibrate 2 điểm | P46 | ✅ | Auto-detect dE/dN từ 2 cặp local↔chuẩn, detect pure translation vs affine |
| T20 v2 | Preset shared qua GAS | P47 | ✅ | Sheet `OffsetPresets`, 3 actions list/save/delete_preset, cache TTL 5 phút, admin-only write ⚠ redeploy GAS |
| T21-A | CAD blocks + writer | P48 | ✅ | 8 placeholder DXF blocks + `CadDrawing` class self-contained |
| T21-B | Generator + PDF path | P49 | ✅ | 3 title templates + ATTRIBUTES + `_generateCadDrawing(opts)` với 4-dim filter + output offset |
| T21-C | Phase C polish | P50 + P51 | ✅ | Custom template upload + multi-sheet split + preview PDF iframe fullscreen |
| T22 | Auto MST tuyến cáp | P52 | ✅ | Prim + nearest-neighbor chain, preview map, apply GAS batch |
| T23 | Excel .xlsx import | P53 | ✅ | Reuse ExcelJS, prompt chọn sheet nếu >1 |
| T24 | Reverse-geocode batch | P54 | ✅ | Nominatim rate-limit 1s + ESC cancel + batch sync mỗi 10 marker |
| T25 | Batch export N tủ | P55 | ✅ | Zip mỗi tủ 1 DXF (`_onCgBatchExport`) |
| T26 | Live edit text CAD | P56 | ✅ | Draggable text + undo stack 10 slots + snap grid + Ctrl+Z + persist IndexedDB |

**Cache SW hiện tại**: `v65`

**Deploy requirements**:
- ⚠ **P47 cần redeploy GAS New version** — sheet `OffsetPresets` auto-created, không cần setup tay
- P43-P56 khác client-side thuần túy — chỉ cần hard refresh (SW auto-invalidate)

---

# 🚀 Tech Overhaul Roadmap (2026-08 → 2027)

Đề xuất kỹ thuật lớn sau khi hoàn thành 14 prompts P43-P56. **Áp dụng khi có nhu cầu scale hoặc >2 dev cùng làm**. Với dự án hiện tại 15K+ dòng `index.html`, tech debt đang cản trở dev velocity — cần refactor có hệ thống.

## Vấn đề kỹ thuật cốt lõi

| Vấn đề | Hệ quả hiện tại | Ceiling |
|---|---|---|
| `index.html` monolith 15K dòng | Debug khó, merge conflict, không tree-shake | Solo dev 6 tháng nữa sẽ khó nhớ code |
| Leaflet DOM markers (`L.marker + divIcon`) | 1 marker = 1 DOM element → freeze khi >5K | ~1000 markers 60 FPS |
| Google Sheet làm DB | Rate limit 100 req/100s, no transactions, no spatial index | ~5K markers, 5 users concurrent |
| Vanilla JS + jQuery + Bootstrap 4 | Bundle 200KB+, no HMR, no type safety | Prototype OK, SaaS không nổi |
| Sheet write blocking | UI phải chờ 500-2000ms mỗi CRUD | User experience kém khi mạng chậm |

## Ma trận Impact vs Effort

```
       IMPACT
        ↑
  Cao   │ A2 Canvas          A1 Modularize     B2 MapLibre GL
        │ (1 tuần)           (3-4 tuần)        (3-4 tuần)
        │
  Vừa   │ C1 Web Worker      C2 Vite+TS        B1 Supabase
        │ (3 ngày)           (1 tuần)          (3-4 tuần)
        │
  Thấp  │ C3 Debounce        D1 UnoCSS         E1 Solid/Svelte
        │ (1 ngày)           (2 tuần)          (4-6 tuần)
        └──────────────────────────────────────→ EFFORT
          Thấp                Vừa                Cao
```

## Decision matrix theo scale

| Scale hiện tại | Recommended action |
|---|---|
| **Prototype 1 khách, <2K markers, 1-2 user** | Sprint 1 only (Quick Wins) |
| **MVP 1 khách chính thức, 2-10K markers, 3-5 user** | Sprint 1 + 2 (Quick Wins + Modularize) |
| **Multi khách hàng, 10K+ markers, 10+ user** | Sprint 1 + 2 + 3 (thêm Scale) |
| **SaaS scale, >5 khách, 100K+ markers** | Full 4 sprints (~11 tuần) |

---

## Sprint 1 — Quick Wins (2 tuần) ⚡

**Mục tiêu**: 3× render speed + không freeze UI, không refactor lớn.

### S1.1 — Canvas renderer cho markers (2 ngày)

**Vấn đề**: `L.marker + L.divIcon` tạo 1 DOM element / marker → freeze khi >1K markers.

**Giải pháp**: Chuyển sang `L.circleMarker + L.canvas()` renderer — vẽ trên 1 canvas thay 1000 DOM elements.

**Files thay đổi**:
- `index.html`: `addMarkerRowToMap()` (line ~3350) — thay `L.marker([lat,lon], {icon: L.divIcon(...)})` bằng `L.circleMarker([lat,lon], {renderer: L.canvas(), radius, fillColor, ...})`
- Trade-off: mất icon SVG lampcomplex → dùng `circleMarker` với color theo type. Zoom cao (≥17) mới render `L.marker + divIcon` cho detail

**Deliverables**:
- Function `addMarkerRowToMapCanvas(row)` alternate implementation
- Config `USE_CANVAS_RENDERER = true` toggle test
- Verify: load 5K markers → pan/zoom smooth 60 FPS

**Dependencies**: None.

### S1.2 — Web Worker cho CSV/DXF parse (3 ngày)

**Vấn đề**: Parse CSV 10MB hoặc DXF 40MB freeze main thread 5-30s.

**Giải pháp**: Move parse logic vào Web Worker.

**Files mới**:
- `workers/csv-parser.worker.js` — post `{file}` → return `{rows, headers, format}`
- `workers/dxf-parser.worker.js` — post `{text}` → return `{entities, bounds, layers}`

**Files thay đổi**:
- `index.html`: `_onCsvImportChange` — spawn worker thay parse trực tiếp
- `index.html`: `_handleCadUpload` — parse via worker
- Add helper `_runWorker(scriptUrl, message)` return Promise

**Deliverables**:
- 2 worker scripts
- Progress reporting qua `postMessage({type:'progress', pct})`
- Fallback nếu worker fail → parse main thread

**Dependencies**: None.

### S1.3 — Debounce mọi map listeners (1 ngày)

**Vấn đề**: `map.on('moveend')` fire nhiều lần khi pan liên tục → re-render lãng phí.

**Files thay đổi**:
- `index.html`: wrap tất cả `map.on('moveend' | 'zoomend' | 'move' | 'zoom')` với `debounce(fn, 150ms)` (hàm `debounce` đã có ở line ~3038)

**Deliverables**:
- Grep `map.on(` — audit + wrap từng listener
- Config `DEBOUNCE_MS = 150` global

**Dependencies**: None.

### S1.4 — Vite build pipeline setup (3 ngày)

**Vấn đề**: Không có bundler — không code splitting, không tree shake, không HMR.

**Files mới**:
- `package.json` — deps: `vite`, `@types/leaflet`
- `vite.config.js` — legacy plugin cho browser cũ, target ES2020
- `index.html` — thêm `<script type="module" src="/src/main.js">` (nếu chưa có main.js thì tạo empty)

**Deliverables**:
- `npm run dev` — HMR working
- `npm run build` — output `dist/` deploy được lên GitHub Pages
- CI GitHub Action build + publish `dist/` thay serve raw

**Dependencies**: None (nhưng nền tảng cho Sprint 2).

### S1 Verification
- Load sheet 5000 markers → pan/zoom 60 FPS smooth
- Upload CSV 10MB → UI không freeze, progress bar mượt
- Bundle output `dist/` < 500KB gzipped (giảm từ raw 800KB)

---

## Sprint 2 — Modularize (3 tuần) 📦

**Mục tiêu**: Codebase maintainable, testable, 10× dev velocity.

### S2.1 — Extract core modules (5 ngày)

**Cấu trúc mới**:
```
src/
├── core/
│   ├── vn2000.js          — convert lat/lon ↔ VN2000 (đã có `lib/vn2000.js`)
│   ├── haversine.js       — haversineM, distance calculations
│   ├── format.js          — parseCoord, formatCoordVN, normalizeText
│   ├── dxf-parser.js      — _extractDxfBlock, _extractAttdefs, _parseDxfEntities
│   └── cad-drawing.js     — class CadDrawing từ Phase A
├── data/
│   ├── csv-parser.js      — _parseCsvSmart, _detectCsvFormat, _extractLatLon
│   ├── indexeddb.js       — _idbOpen, _idbGet, _idbSet cho CSV cache + CAD cache
│   ├── gas-client.js      — wrapper fetch tới KHAOSAT_GAS_URL với error handling
│   └── offset-presets.js  — _getCadOffsetPresets, _syncSharedPresets
├── map/
│   ├── leaflet-setup.js   — init map, layers, tile setup
│   ├── markers.js         — addMarkerRowToMap + canvas renderer
│   ├── cluster.js         — markerCluster + zoom-tier logic
│   └── cable.js           — _buildCableLines + edit mode
├── modules/
│   ├── cad-import/        — parser + preflight + auto-fix (T19)
│   ├── cad-generator/     — generator + templates + preview (T21)
│   ├── mst-cable/         — Prim + apply (T22)
│   ├── csv-import/        — 3 modes + calibrate 2 điểm (T20)
│   └── admin/             — user management (đã có admin UI)
├── ui/
│   ├── modals/            — 20+ modal components
│   ├── panels/            — ☰ controls panel, cable toolbar
│   └── forms/             — marker popup form
└── main.js                — entry point, bootstrap
```

**Migration strategy**: incremental — mỗi PR chuyển 1 module. Giữ `index.html` shell + `<script type="module" src="/src/main.js">`.

**Deliverables**:
- 6 modules chính extract xong
- `index.html` giảm từ 15K → ~5K dòng (chỉ HTML shell)
- Import graph rõ ràng (no circular deps)

### S2.2 — TypeScript incremental (5 ngày)

**Strategy**: Add types cho pure functions trước (không có DOM), sau đó đến modules.

**Priority order**:
1. `src/core/*` — hoàn toàn pure, dễ type
2. `src/data/*` — data structures
3. `src/modules/*/*.ts` — business logic
4. `src/ui/*` — DOM types phức tạp, làm cuối

**Files mới**:
- `tsconfig.json` — strict: true, target ES2020, allowJs: true (dual JS/TS)
- `src/types/marker.ts` — `Row = [id, tenTru, lat, lon, ...]` với discriminated union
- `src/types/cad.ts` — Entity, Block, Meta types

**Deliverables**:
- 80% pure functions typed (không any)
- `tsc --noEmit` pass
- IDE autocomplete + type check working

### S2.3 — Vitest test suite (5 ngày)

**Coverage target**: 80% pure functions.

**Test files**:
- `tests/unit/vn2000.test.js` (đã có — mở rộng)
- `tests/unit/haversine.test.js` — verify công thức
- `tests/unit/dxf-parser.test.js` — extract block/attdef
- `tests/unit/cad-drawing.test.js` — build DXF end-to-end
- `tests/unit/mst.test.js` — Prim + Nearest với 10 điểm Tham Lương
- `tests/unit/csv-parser.test.js` — auto-detect format, edge cases
- `tests/unit/calibrate.test.js` — 2-point detection
- `tests/integration/cad-generator.test.js` — full pipeline

**Deliverables**:
- CI GitHub Action: PR block nếu tests fail
- Coverage report qua `vitest run --coverage`

### S2 Verification
- Tất cả tests pass local + CI
- `index.html` <5K dòng
- Add feature mới không đụng file khác > 3 modules
- 2 dev pull request cùng lúc: không conflict

---

## Sprint 3 — Scale (4 tuần) 🔥

**Mục tiêu**: 100K+ markers 60 FPS, 20+ users concurrent OK.

### S3.1 — MapLibre GL migration (2 tuần)

**Strategy**: Replace Leaflet cho marker layer, GIỮ Leaflet cho CAD overlay (WebGL không hỗ trợ dxf-parser output tốt).

**Approach**:
- MapLibre GL basemap + markers (100K+ points)
- Leaflet vẫn dùng cho CAD DXF overlay (few thousand lines/polys)
- Dual map instance sync qua `move`/`zoom` events

**Files mới**:
- `src/map/maplibre-setup.js` — init MapLibre với vector tile style
- `src/map/marker-source.js` — GeoJSON source + layer với clustering built-in
- Sprite atlas cho pole/cabinet icons (PNG generated từ SVG)

**Files thay đổi**:
- `src/map/markers.js` — mode dual: legacy Leaflet (fallback) hoặc MapLibre (default)
- Config flag `MAP_ENGINE = 'maplibre' | 'leaflet'`

**Deliverables**:
- 100K markers render 60 FPS
- Clustering nhanh 10× so `leaflet.markercluster`
- Sprite atlas 512×512 chứa 8 pole/cabinet icons
- Vector tile from OSM (miễn phí qua MapTiler free tier)

### S3.2 — Supabase migration (2 tuần)

**Schema**:
```sql
CREATE TABLE markers (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id),
  ten_tru TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  geom GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lon, lat), 4326)) STORED,
  loai INT,
  tu_dieu_khien TEXT,
  -- ... 22 cột khác tương ứng schema Google Sheet
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX ON markers USING GIST (geom);  -- Spatial index
CREATE INDEX ON markers (tenant_id, tu_dieu_khien);

CREATE TABLE offset_presets (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id),
  -- ... schema từ OffsetPresets sheet
);

-- RLS
ALTER TABLE markers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON markers
  USING (tenant_id = auth.tenant_id());
```

**Migration approach**:
- Sheet vẫn giữ làm backup + non-tech user xem
- 2-way sync qua Supabase Edge Function trigger:
  - Sheet edit → webhook → Supabase update
  - Supabase update → GAS trigger → Sheet update
- Client đọc trực tiếp Supabase (Postgres REST API)

**Files mới**:
- `src/data/supabase-client.js` — @supabase/supabase-js wrapper
- `supabase/migrations/*.sql` — schema versioning
- `supabase/functions/sheet-sync/` — Edge Function 2-way sync

**Files thay đổi**:
- `src/data/gas-client.js` — deprecate CRUD, giữ chỉ auth + admin
- `src/modules/csv-import/` — write vào Supabase thay GAS

**Deliverables**:
- Multi-tenant RLS working
- Spatial query "markers trong bán kính 100m" <50ms
- Real-time subscriptions: user A add marker → user B thấy ngay không refresh
- 2-way Sheet sync latency <5s

### S3.3 — Real-time subscriptions (3 ngày)

**Replace poll CSV mỗi 5 phút** bằng Supabase Realtime:
```js
supabase.channel('markers')
  .on('postgres_changes', { event: '*', schema: 'public', table: 'markers' },
    payload => _handleMarkerChange(payload))
  .subscribe();
```

**Files thay đổi**:
- `src/data/csv-parser.js` — mode 'realtime' bypass CSV fetch
- Update `loadFromCSVWithCache` để switch nguồn tùy config

**Deliverables**:
- Multiple users see updates instantly
- Battery-friendly (WebSocket vs poll)

### S3 Verification
- Load 100K markers từ Supabase → render 60 FPS trên laptop trung bình
- 20 users concurrent add markers → no conflict, no data loss
- Spatial query ST_DWithin trên 100K rows <50ms

---

## Sprint 4 — Polish (2 tuần) ✨

**Mục tiêu**: Bundle giảm 40%, load time <2s, component-based UI.

### S4.1 — Component library (Solid.js hoặc Svelte 5) (1 tuần)

**Chọn Solid.js** — closest to vanilla JS, không VDOM, compile-away.

**Migration**: chỉ migrate UI components mới, giữ modals cũ.
- New modals dùng Solid components
- Old modals migrate dần khi có bug fix

**Files mới**:
- `src/components/` — 20+ components (Modal, Button, Table, Dropdown, ...)
- `src/hooks/` — custom hooks (`useMarkers`, `usePresets`, ...)

**Deliverables**:
- Component reuse: 1 Modal component thay 20+ modal HTML
- Type-safe props

### S4.2 — CSS framework migration (3 ngày)

**Bootstrap 4 → UnoCSS** (atomic CSS, on-demand generation).

**Files thay đổi**:
- Remove `bootstrap.min.css` + `jquery.min.js`
- Add UnoCSS preset
- Migrate classes: `class="btn btn-primary"` → `class="px-4 py-2 bg-blue-600 rounded"`

**Deliverables**:
- Bundle giảm ~200KB (Bootstrap + jQuery removed)
- CSS on-demand: chỉ ship class thực sự dùng

### S4.3 — Bundle analyzer + optimization (3 ngày)

**Tools**:
- `rollup-plugin-visualizer` — treemap bundle
- Analyze duplicate deps, large chunks

**Actions**:
- Code splitting per route/modal (lazy load)
- Dynamic import cho ExcelJS/jsPDF/html2canvas/JSZip (đã có 1 phần)
- Preload critical, prefetch non-critical

**Deliverables**:
- Initial bundle <200KB gzipped (từ 800KB hiện tại)
- Time-to-interactive <2s trên 3G

### S4 Verification
- Bundle analyzer report: no chunk >100KB
- Lighthouse score ≥95 (hiện ~75)
- Full app load <2s trên network Fast 3G throttling

---

## Timeline tổng thể

```
Aug 2026  ├─ Sprint 1 (Quick Wins, 2w)           ← ROI cao nhất
Sep 2026  ├─ Sprint 2 (Modularize, 3w)           ← bắt buộc nếu code >5K dòng
Oct 2026  ├─ Sprint 3 (Scale, 4w)                ← khi có scale pressure
Nov 2026  ├─ Sprint 4 (Polish, 2w)               ← khi target SaaS
Dec 2026  └─ Buffer + docs + user testing
```

**Total**: 11 tuần dev focus. **App vẫn chạy production suốt** (incremental migration).

## Nếu chỉ 1 tuần

**ROI cao nhất**:
```
Day 1-2: S1.1 Canvas renderer         → 3× perf render
Day 3:   S1.2 Web Worker CSV          → không freeze UI
Day 4-5: S2.1 Extract 3 core modules  → -3K dòng index.html
Day 6-7: S1.3 Debounce + DevTools     → fix top 3 bottleneck
                Performance profile
```

## Cần chốt trước khi start

1. **Số marker peak / sheet hiện tại?** 1K / 10K / 100K?
2. **User concurrent hàng ngày?** 1-5 / 5-20 / 50+?
3. **Định hướng?** 1 khách / Multi khách / SaaS scale?
4. **Team size?** Solo / 2+ dev?
5. **Budget freeze feature mới trong 3 tháng?** Có / Không?

**Trả lời xong** → sprint order + effort estimate chốt chính xác.

## Không làm trong roadmap này (defer)

- React/Vue migration — Solid/Svelte nhẹ hơn, cần thiết hơn
- Rust WASM cho DXF parser — overkill, JS đủ nhanh với Web Worker
- Docker containerize — không cần cho static hosting
- Server-side rendering — không cần cho PWA client-side
- GraphQL — Supabase REST đủ dùng

---

# 🏛 Tính năng 27 — Hồ sơ thiết kế nhà nước (Full Automation)

Roadmap tự động hóa hồ sơ chiếu sáng đô thị chuẩn Sở Xây dựng — mục tiêu app auto-gen full hồ sơ có thể nộp thẩm định.

## Context & tham chiếu

- **Reference PDF**: `II.3.8 BAN VE CHIEU SANG DEN TIN HIEU GIAO THONG.pdf` (13 trang, Sở XD TP.HCM duyệt 2022, gói thầu chiếu sáng cầu Bà Hom → cống Hồng Kỳ, L=3.570M)
- **Đã phân tích**: 3 loại bản vẽ + 7 element quan trọng chưa có trong app
- **Prompts**: P57-P70 trong `prompts.md` (14 prompts, 15 tuần dev)

## App hiện tại vs hồ sơ mẫu

| Element | App | Mẫu | Phase fix |
|---|:---:|:---:|:---:|
| Bản vẽ mặt bằng bố trí | ✅ | ✅ | Đã có (T21) |
| Khung tên đầy đủ TCVN 7285 | ⚠ | ✅ | Phase 1 (P59) |
| 4 ô con dấu góc trên | ❌ | ✅ | Phase 1 (P58) |
| Con dấu tròn đỏ + chữ ký scan | ❌ | ✅ | Phase 4 (P63-64) |
| Bảng revision | ❌ | ✅ | Phase 1 (P59) |
| SHBV + số trang bản vẽ | ❌ | ✅ | Phase 1 (P59) |
| Bình đồ tổng thể (Overview) | ❌ | ✅ | Phase 3 (P62) |
| Sơ đồ nguyên lý (Single-line) | ❌ | ✅ | Phase 2 (P60-61) |
| Basemap (đường + nhà từ OSM) | ❌ | ✅ | Phase 5 (P65-66) |
| Ranh giới hành chính (phường/quận) | ❌ | ✅ | Phase 5 (P67) |
| Bảng vật tư (BOM) | ⚠ (partial) | ✅ | Phase 6 (P68) |
| Tính toán điện (ΔU, I, P) | ❌ | ✅ | Phase 6 (P69) |
| Compile hồ sơ full PDF | ❌ | ✅ | Phase 7 (P70) |

**Đánh giá**: app hiện đạt **~30% chuẩn hồ sơ nhà nước**. Sau 15 tuần dev → **100%**.

## 8 Phase implementation

### Phase 0 — Extend data model (1 tuần) — ✅ **DONE (2026-08-09)**
- **P57 ✅**: Thêm 3 cột vào sheet + client + GAS action `assign_phases`:
  - `phase` (A/B/C — cân bằng 3 pha, có nút 🔄 auto round-robin trong popup)
  - `heightM` (chiều cao trụ 6/8/12m, datalist preset)
  - `cableSpec` (spec cáp: dropdown 6 preset + "Khác..." custom)
- ⚠ **Cần redeploy GAS New Version** để có 3 cột header + action `assign_phases`
- Sheet SW cache: v79 → v80

### Phase 1 — Khung tên nhà nước (2 tuần) — Phase 1a ✅ DONE (2026-08-09)
- **P58 ✅**: 4 ô con dấu góc trên (Thẩm định / Phê duyệt / Thẩm tra / CĐT)
  - `STAMPS_CONFIG` — 4 preset organizations + default văn bản label
  - Modal section "🔴 Chèn 4 ô con dấu" (toggle checkbox → hiện 4 forms: org/vbSo/ngay/nguoiKy)
  - Persist meta qua `localStorage.cad_stamps_meta` (auto-restore khi mở modal lần sau)
  - `_drawApprovalStamps` inline trong `_generateCadDrawing`: center-aligned trên đỉnh bản vẽ, mỗi ô 60×40m @1:1000, LINE + TEXT (R12 compat)
  - Frame TCVN auto-expand bounds để ôm cả stamps
  - Cache: v80 → v81
- **P59 ✅ DONE (2026-08-09)**: Khung tên phải TCVN 7285 (7 rows: tên DA + địa điểm + CĐT/TV + revision + gói thầu + 4 người ký + SHBV) 190×215m
  - `TITLE_TEMPLATES.state` mở rộng 8 → **17 fields** (DU_AN multiline, DIA_DIEM, CHU_DAU_TU, TU_VAN_TK, GOI_THAU_CODE, GOI_THAU_DOAN, KM_BAT_DAU, KM_KET_THUC, L_TUYEN, HANG_MUC, NOI_DUNG_BV, CHU_NHIEM_TK, CHU_TRI_TK, THIET_KE, QLCL, SHBV_PATTERN, NGAY, TI_LE)
  - Form metadata: hỗ trợ textarea cho `multiline: true` fields, auto L_TUYEN từ Km diff (`_parseKmDiff`), persist draft `localStorage.cad_metadata_draft_<templateId>`
  - Revision history: `_loadRevisionHistory`/`_pushRevisionOnExport` — auto-track mỗi export thành công, max 4 entries (drop oldest)
  - `_drawTitleBlockStateFull()` — vẽ 7 rows LINE + TEXT (R12 compat) với wrap text
  - Dispatch: `opts.templateId === 'state'` → full 190×215m; khác → old simple 190×50m (backward compat consulting/contractor/custom)
  - Multi-sheet: SHBV pattern `22-TLBC-03-07-XX` → replace `XX` với sheet index; số trang `05/10` ở góc dưới-phải row 5
  - Cache: v84 → v85

### Phase 2 — Sơ đồ nguyên lý (2 tuần) — HIGH VALUE
- **P60**: Generator `_generateSingleLineDrawing()` — 6 hàng ngang tủ, phase A/B/C, cọc tiếp địa, cáp phân loại
- **P61**: UI radio "Loại bản vẽ" (mặt bằng / nguyên lý / tổng thể) + integration

### Phase 3 — Bình đồ tổng thể (1 tuần)
- **P62**: `_generateOverviewDrawing()` — 1 tờ A3 overview, tủ + compass + tọa độ VN-2000 + ghi chú

### Phase 4 — Dấu tròn + chữ ký scan ✅ DONE (2026-08-10)
- **P63 ✅**: Modal `#stampManagerModal` — 7 upload slots (3 dấu + 4 chữ ký), auto-compress 500KB / 400×400px, save `localStorage.cad_stamps_images`
- **P64 ✅**: Helper `_maybeZipWithStamps` — zip DXF + PNG folder + HUONG-DAN.txt. User Insert Image manually vào AutoCAD

### Phase 5 — Basemap từ OSM ✅ DONE (2026-08-10)
- **P65 ✅**: `_fetchOsmBasemap(bounds, opts)` — Overpass API + IndexedDB cache 30 ngày + rate limit 5s
- **P66 ✅**: `_drawOsmBasemapInDxf(push, osmData, cm, dE, dN, clip, k0, roadOpts)` — đường xe chạy trên 3 lớp OSM_TIM_DUONG (CENTER, POLYLINE) / OSM_MEP_DUONG (±½ bề rộng) / OSM_TEN_DUONG (v154, xem docs/design-osm-road-layers.md) + OSM_BUILDING/OSM_WATER/ADMIN_BOUNDARY
- **P67 ✅**: Admin boundary rendered + label centroid (dùng OSM `admin_level=9/10` tags — không cần GeoJSON riêng)
- UI: checkbox `#cgIncludeOsm` + 4 sub-checkbox (đường/nhà/sông/ranh)

### Phase 6 — BOM + tính toán điện ✅ DONE (2026-08-10)
- **P68 ✅**: `_aggregateBom(rows)` + `_exportBomExcel` — group by loại+công suất+chiều cao, xuất Excel với header dự án
- **P69 ✅**: `_calcCabinetElectrical` — tính ΔU/I/P theo IEC 60364, cảnh báo >5% ΔU hoặc >95% capacity
- UI: 2 nút `📊 BOM Excel` + `🔌 Tính điện` trong footer modal

### Phase 7 — Compile hồ sơ full ✅ DONE (2026-08-10)
- **P70 ✅**: `_onCgCompileFullDossier()` — zip 5 items + README:
  1. Mặt bằng DXF | 2. Sơ đồ nguyên lý DXF | 3. Bình đồ tổng thể DXF
  4. BOM Excel | 5. Tính điện Excel | 6. Folder dấu+chữ ký PNG | README.txt
- Nút "🗎 Compile hồ sơ" (đỏ, bold) trong footer với progress hiển thị
- MVP: dùng ZIP thay PDF merge (user tự Print PDF từ AutoCAD nếu cần)

## Milestones

| Milestone | Tuần | Deliverable | Verify được gì |
|---|---|---|---|
| **M1** — Data ready | 1 | 3 cột mới + auto phase | Nhập được phase trong popup |
| **M2** — Khung tên | 2-3 | Bản vẽ có 4 dấu + khung TCVN | Nộp thử thẩm định visual OK |
| **M3** — 3 loại BV ⭐ | 4-6 | Mặt bằng + Nguyên lý + Overview | **VERIFY VỚI KHÁCH HÀNG THỰC** |
| **M4** — Dấu/chữ ký | 7-8 | Hồ sơ có dấu đỏ tròn | Nhìn hoàn thiện |
| **M5** — Basemap | 9-12 | Bản vẽ có nền đường/nhà | Chuyên nghiệp như mẫu |
| **M6** — BOM + Điện | 13-14 | Bảng vật tư + tính toán | Full data attachment |
| **M7** — Compile | 15 | 1 file PDF hồ sơ ~15MB | **NỘP ĐƯỢC** |

**Total**: 15 tuần (3-4 tháng) cho 100% automation.

**Milestone 3 (Tuần 6)** là **checkpoint quan trọng** — verify với 1 khách hàng thực tế trước khi đầu tư tiếp Phase 4-7.

## Dependencies giữa các Phase

```
P57 (data) ─┬─→ P58,P59 (khung tên)
            ├─→ P60,P61 (nguyên lý — cần phase A/B/C từ P57)
            ├─→ P62 (overview)
            └─→ P68,P69 (BOM/điện — cần cableSpec, phase từ P57)

P58,P59 (khung tên) ─→ P63,P64 (dấu/chữ ký chèn vào khung)

P60,P61,P62 (3 loại BV) ─→ P70 (compile)

P65 (OSM fetch) ─→ P66,P67 (render basemap + ranh)

P68,P69 (BOM/điện) ─→ P70 (compile — attachment)
```

**Critical path**: P57 → P58,P59 → P60 → P70 (~9 tuần).

## Không auto được (accept)

- **Chi tiết cột đèn/tủ điện/tiếp địa** (mặt cắt kỹ thuật) — quá phức tạp, dùng template DXF từ kỹ sư CAD 1 lần rồi reference
- **Ảnh hiện trạng phụ lục** — user upload manual sau
- **Nội dung thuyết minh custom** — dùng Word template với placeholders, user fill thủ công cho phần đặc thù

## Module hoá index.html (từ v173)

- File tính năng là **classic script** (`<script src>`), KHÔNG phải ES module: hàm + `let/const` cấp cao nhất là toàn cục, các `onclick="..."` gọi thẳng.
- 2 cách đặt file:
  - **Nạp trước khối `<script>` chính** (đợt 1) — chỉ dùng khi file lúc nạp chỉ khai báo hàm/hằng + gắn `window`.
  - **Ngắt khối script tại đúng chỗ cũ** `</script><script src=…></script><script>` (đợt 2) — giữ thứ tự chạy lúc nạp. Điều kiện: không đoạn nào **gọi lúc nạp** tới hàm khai báo ở đoạn sau (hàm ở file sau không còn hoist). Rà bằng parser (acorn) trước khi tách.
- Top-level `let/const` của các classic script dùng chung 1 phạm vi toàn cục → không được khai báo trùng tên giữa các file.
- Mỗi lần tách: **chỉ cắt/dán nguyên văn** (giữ cả thụt lề — đổi khoảng trắng trong template string nhiều dòng), thêm vào precache `sw.js` + bump cache, thêm vào `MODULES` trong `tests/module-split.test.mjs`.
- `tests/module-split.test.mjs` kiểm: thứ tự nạp, precache, không còn bản trùng trong index.html, mọi handler `on*="..."` trỏ tới hàm có thật.
- Lộ trình: ~~đợt 1~~ ✅ v173 · ~~đợt 2~~ ✅ v174 · ~~đợt 3~~ ✅ v175 (mst-ui, data-tools, cad-overlay, report, daily-report, csv-import) · đợt 4 in PDF (đang xen kẽ xoay map/panel — cần gom trước) + lõi (`src/app/`) · đợt 5 CSS.
