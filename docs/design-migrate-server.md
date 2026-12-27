# Chuyển Lighting Survey sang máy chủ LAVIPCO (Postgres) — thiết kế

Cập nhật 27/12/2026 · Nguồn @ `98ee65c` (v226)

## 1. Mục tiêu và tiêu chí đạt

- App chạy tại `https://khaosat.lavipco.com`, dữ liệu ở Postgres trên cstm-srv1, **không còn phụ thuộc Google** (Sheet, Apps Script, Drive, Gmail).
- Tách hẳn khỏi CSTM: khu `/opt/lvp-apps`, mạng `apps` internal, SNI lạ vẫn vào CSTM.
- Đối chiếu dữ liệu khớp **100 %**: số dòng từng tab, tổng cột số, hash từng dòng; ảnh tải về đủ, đếm khớp.
- Mọi chức năng hiện có chạy như cũ (61 lệnh, xuất CAD/PDF/Excel, phân quyền, sao lưu, báo cáo mail).
- Link cũ `neo-era.github.io/lighting-survey/` và **QR đã in trên nhãn trụ** vẫn mở được (chuyển hướng giữ tham số).
- Sao lưu hằng đêm sang NAS, có khôi phục thử. Quay lui ≤ 5 phút, không mất dòng mới.

## 2. Nguyên tắc: API mới nói đúng "ngôn ngữ" của Apps Script

Client hiện gọi 2 thứ:
1. `POST KHAOSAT_GAS_URL` với `{action, ...}` → JSON (61 lệnh).
2. Link CSV publish/gviz của từng tab để đọc dữ liệu.

API mới (Node + Fastify) **giữ nguyên tên lệnh, tham số và định dạng trả về**:
- `POST /api/gas` — cùng payload như doPost.
- `GET /api/csv/<tab>` — trả CSV đúng thứ tự cột, định dạng số/ngày như Sheet publish (dấu phẩy thập phân VN giữ như hiện tại, client đã có `parseCoord`).

→ Phía app chỉ đổi 2 hằng `KHAOSAT_GAS_URL`, `KHAOSAT_CSV_URL` (+ hàm dựng link CSV theo tab). Rủi ro nằm gọn ở server, test được bằng cách **chạy cùng một bộ yêu cầu vào GAS và API mới rồi so kết quả**.

## 3. Dữ liệu

| Nguồn | Đích |
|---|---|
| Các tab địa bàn (cùng 31 cột: DanhSachTru, Quan1…, Goi2, Hung, ledhem, tankhai…) | **1 bảng `tru`** + cột `dia_ban` (tên tab). Giữ đủ 31 cột, giữ `ID` gốc, thêm `row_order` để giữ thứ tự dòng như Sheet |
| `DiaBan` | bảng `dia_ban` (danh sách địa bàn tạo động, ẩn/hiện) |
| `TaiKhoan`, `VaiTro`, `NhomNguoiDung` | bảng cùng tên; giữ nguyên chuỗi băm mật khẩu |
| `LichSu` | bảng `lich_su` |
| `OffsetPresets`, `DuongVe`, `SuCo`, `BaoTri`, `NhiemVu`, `Setting`, `Danhsachtu` | bảng cùng tên |
| Tab tạm/rác (`Trang tính3`, `rà soát ĐK`, `Phan quyen` cũ) | không chuyển, chỉ lưu bản xuất vào thư mục bàn giao |

- Kiểu dữ liệu: giữ `text` cho mọi cột chữ và **cả toạ độ** ở bước 1 (Sheet đang lưu `10,8321205` dạng chuỗi VN) → CSV trả ra y nguyên, đối chiếu hash dễ. Chuẩn hoá kiểu số làm sau khi đã chạy ổn.
- Xuất bằng Sheets API `UNFORMATTED_VALUE` + `SERIAL_NUMBER`, nạp vào bảng rỗng trong 1 giao dịch, đối chiếu số dòng/tổng/hash (Phụ lục C của quy trình).

## 4. Ảnh

- Tải toàn bộ ảnh trong thư mục Drive `1i32dW…` về volume `ls_images`, tên giữ `fileId` → `https://khaosat.lavipco.com/img/<fileId>.jpg`.
- Cột Ảnh trong CSDL đổi URL `lh3.googleusercontent.com/d/<id>` → `/img/<id>.jpg`. App đã có `_migrateDriveUrl` nên thêm 1 luật đổi lúc hiển thị, phòng dòng sót.
- Upload mới: `upload_image` ghi file vào volume, trả `/img/…` (bỏ Drive).
- Đối chiếu: số file Drive = số file trên máy chủ = số URL ảnh khác rỗng trong CSDL; dung lượng từng file khớp.

## 5. Đăng nhập, phân quyền

- Port y nguyên thuật toán băm (SHA-256 lặp + `PASSWORD_PEPPER`) và token HMAC (`AUTH_HMAC_KEY`) → **mật khẩu cũ dùng tiếp**. Cần anh chép 2 giá trị này từ Script Properties vào `/opt/lvp-apps/secrets/` (em không đọc được Script Properties).
- Vai trò/nhóm/địa bàn: port `src/core/perms.js` (đang chép sang GAS bằng `tools/sync-perms.cjs`) dùng chung cho Node.
- Đổi tên miền nên mọi người đăng nhập lại 1 lần (localStorage theo tên miền).

## 6. Việc hẹn giờ, mail, GitHub

| GAS | Thay bằng |
|---|---|
| `dailyBackup` (copy Sheet sang Drive) | `pg_dump` + ảnh → NAS 01:30 (timer của khu app). Lệnh `backup_now`/`list_backups`/`restore_*` đổi sang thao tác trên bản dump (giữ giao diện) |
| `sendDailyReport`, `sendMonthlyReport` | container `cron` + Gmail SMTP App Password `lamvietphat2022@gmail.com` (API vào mạng `egress`) |
| `upload_to_github` (Excel/version) | giữ, gọi GitHub API từ server bằng `GITHUB_TOKEN` (egress) — hoặc bỏ nếu anh không cần nữa |
| `LockService` | khoá giao dịch Postgres (`SELECT … FOR UPDATE`) |

## 7. Kiến trúc trong khu app

```
khaosat.lavipco.com ─► Caddy :8443
   /            → giao diện tĩnh (build từ repo @SHA, base "/")
   /img/*       → volume ls_images (chỉ đọc)
   /api/*       → ls-api:3000  (Node, mạng apps + egress)
ls-api ─► postgres-apps (CSDL lighting_survey, user riêng)
ls-cron ─► gọi ls-api nội bộ theo lịch
```
Giới hạn: ls-api 512 MB / 1 CPU, read_only, cap_drop ALL, log 10 MB × 3.

## 8. Giai đoạn

| GĐ | Việc | Cần anh |
|---|---|---|
| 0 | Dựng khu app (DNS, HAProxy SNI, Caddy, Postgres, sysctl, timer sao lưu), kiểm CSTM không ảnh hưởng | Duyệt DNS + sửa HAProxy; gắn NAS |
| 1 | Viết API thay 61 lệnh + CSV, **test đối chiếu với GAS** trên bản sao dữ liệu | — |
| 2 | Nạp thử dữ liệu + ảnh, chạy app bản mới ở `khaosat.lavipco.com` với dữ liệu thử (Sheet vẫn là nơi ghi chính) | Thử trên điện thoại |
| 3 | **Cắt chuyển** (ngoài giờ khảo sát): đóng băng ghi GAS → xuất lần cuối → nạp + đối chiếu → mở bản mới; GitHub Pages chuyển hướng | Duyệt thời điểm; báo người dùng |
| 4 | Song song ≥ 7 ngày (bản cũ chỉ xem), theo dõi; quay lui nếu cần | Duyệt tắt hẳn ghi GAS |

## 9. Quay lui

Caddy trả `302` về `neo-era.github.io` (bản cũ trỏ GAS), mở lại ghi GAS, đẩy ngược các dòng có `updated_at` > mốc cắt chuyển vào Sheet (Sheets API) và đối chiếu số dòng. Mục tiêu ≤ 5 phút cho phần chuyển hướng.

## 10. Rủi ro

- Định dạng CSV khác Sheet một ký tự là app đọc sai toạ độ → test so khớp từng byte CSV cũ/mới cho mọi tab.
- 61 lệnh có nhánh ít dùng (khôi phục sao lưu, purge, fill_marker_goc_chain) → mỗi lệnh 1 test đối chiếu.
- QR trên nhãn trụ → `404.html` của GitHub Pages chuyển hướng giữ `?view=&m=`.
- NAS chưa gắn → chưa được cắt chuyển khi chưa có sao lưu.
