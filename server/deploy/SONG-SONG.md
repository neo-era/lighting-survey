# Vận hành SONG SONG — khaosat.lavipco.com (bản máy chủ) + bản cũ (GitHub Pages + Google Sheet + Apps Script)

**Trạng thái mặc định, lâu dài.** Bản cũ chạy nguyên như trước: không đóng băng, không chuyển hướng, không sửa Apps Script/Sheet.
Chuyển hẳn chỉ khi anh Lâm ra lệnh → `CHUYEN-HAN-du-phong.md`.

## ⚠ Khu `/opt/lvp-apps` dùng CHUNG nhiều app — cẩn thận với `docker compose`
Project `lvp-apps` gồm `compose.yml` (khaosat, tài khoản, Caddy, Postgres) **và** compose phụ của app khác: `compose.chamcong.yml`
(chamcong-api, chamcong-sync), `compose.kehoach.yml` (kehoach…). Lệnh compose chỉ nạp `compose.yml` coi các container kia là "mồ côi".
- **KHÔNG** chạy `docker compose -p lvp-apps … --remove-orphans` — gỡ luôn container chamcong/kehoach (sự cố sáng 28/12/2026: `deploy-ls.sh` tắt cả chamcong và kehoach).
- **KHÔNG** chạy `docker compose -p lvp-apps down`, và **KHÔNG** `up -d` không chỉ định service — luôn ghi rõ service của mình kèm `--no-deps`
  (`deploy-ls.sh`: `up -d --no-deps ls-api accounts-admin caddy`; Postgres dùng chung chỉ `up -d --no-recreate postgres-apps`).
- App khác bật lại bằng lệnh vận hành của chính nó, vd `CHAMCONG_SHA=<commit> docker compose -p lvp-apps -f compose.yml -f compose.chamcong.yml up -d --no-deps chamcong-api chamcong-sync`.
- Test `server/test/deploy-scripts.test.js` (N) chặn tái phát trong `server/deploy/`.

## Ai ghi vào đâu
| | Bản cũ `neo-era.github.io/lighting-survey` | Bản mới `khaosat.lavipco.com` |
|---|---|---|
| Ghi | Google Sheet (Apps Script) | Postgres riêng (`lighting_survey`, bảng `ws_rows`) |
| Đọc | Sheet | Postgres |
| Dữ liệu bên kia | **không thấy** dòng nhập ở bản mới | thấy dòng bản cũ sau **≤ 5 phút** (+ độ trễ CSV công bố của Google, thường ≤ 5 phút) |
| ID dòng mới | như cũ (`Q1_2026…`, `SC_001`, `BT_2026_005`…) | `M-` + UUID (không bao giờ trùng) |

Cột trên máy chủ: `nguon` (`sheet` = nhập từ bản cũ, `app` = ghi ở bản mới), `nhap_luc`, `created_at`, `updated_at`; khoá `id_dong` = cột `ID`.
Tra cứu: view `dong_du_lieu` (bang, ID, nguon, nhap_luc, …).

## Job nhập bổ sung `sheet-import` (Sheet → máy chủ, một chiều)
- Container riêng `sheet-import` (mạng `egress` + `apps`), chạy bởi `lvp-apps-sheet-import.timer` mỗi 5 phút. **ls-api không có mạng ra ngoài.**
- Đọc Sheet bằng **CSV công bố** (theo gid; tab chưa công bố → gviz theo tên). Không bao giờ đọc TaiKhoan, LichSu, VaiTro, NhomNguoiDung, Setting, Phan quyen, ApiKeys.
- **Chỉ thêm** dòng có ID **chưa từng biết** (`nguon='sheet'`). **Không xoá, không ghi đè.**
- Bảng `sheet_anh_chup`: ảnh chụp từng dòng Sheet lần nhập/chấp nhận gần nhất (theo ID; ID trùng: `ID#2`…).
  - ID đã biết mà máy chủ không còn (đã xoá / đổi ID ở bản mới) → **không thêm lại**.
  - Bản mới sửa dòng gốc Sheet → **không** phải xung đột. Chỉ khi **chính Sheet đổi** so với ảnh chụp → `sheet_xung_dot` (kèm Sheet lúc nhập, Sheet bây giờ, máy chủ hiện tại; cờ "máy chủ đã sửa").
  - Dòng không ID: ảnh chụp khoá theo chữ ký nội dung (`(trống)#<băm>`, trùng thì `#2`…). Bản mới sửa → không báo; Sheet đổi nội dung → 1 mục chờ xem.
    Mục dòng không ID **không có "Lấy theo Sheet"** (không biết nó ứng với trụ nào trên máy chủ → tránh trùng trụ): chỉ "Bỏ qua"; cần thì nhập tay ở bản mới hoặc bổ sung ID trên Sheet.
  - ⇒ Báo người dùng: **sửa/xoá ở app cũ không tự sang app mới** (chỉ hiện trong màn hình xem của quản trị).
- Lỗi → tab đó **không đổi gì**, mã thoát: `4` (không đọc được / CSV không dựng lại trùng byte / ô ngoài cột / tiêu đề khác), `6` (Sheet mất cột ID / Sheet trống mà máy chủ còn dòng từ Sheet).
- Ảnh Drive của dòng mới được tải về `/img/` ngay sau khi nhập.
- Tab không có cột ID (hiện nay: `DiaBan`, `OffsetPresets` có `id` thường — vẫn dùng được; danh sách thật in ở mỗi lần chạy `no_id`): **không nhập bổ sung**, không tự thêm cột vào Sheet — cần anh duyệt.

Kiểm:
```bash
systemctl list-timers lvp-apps-sheet-import.timer
journalctl -u lvp-apps-sheet-import --since -1h | tail -20        # "sheet-import: N dòng mới, … mã 0"
systemctl --failed | grep sheet-import                             # mã 4/6 → unit failed
sudo systemctl start lvp-apps-sheet-import.service                 # chạy ngay 1 lần
```
⚠ **Khi anh khoá chia sẻ Sheet** (bỏ "ai có link cũng xem") CSV công bố/gviz sẽ không đọc được → chuyển job sang **Sheets API + service account**
(`values.get` `UNFORMATTED_VALUE`, chia sẻ Sheet cho email service account quyền **Xem**; khoá JSON vào `secrets/ls_sheets_sa.json`).

### ⚠ Phú Nhuận — sửa ô A1 trước khi mở cho Phú Nhuận
Tab `PhuNhuan` trên Sheet có ô **A1 trống** (ID thật nằm ở cột A không tiêu đề; cột "ID" ở cuối hầu như trống) → hiện chỉ 33 dòng có ảnh chụp theo ID,
còn lại khoá theo nội dung. **Anh sửa A1 = "ID" trên Sheet** (sửa Sheet — anh tự làm), rồi trên máy chủ nạp lại riêng tab này
— báo em làm, giữ nguyên dòng `nguon='app'`; lần sync đầu sau đó khởi tạo ảnh chụp theo ID. Chưa sửa thì chưa mở bản mới cho Phú Nhuận.

## "Dữ liệu từ bản cũ cần xem" (quản trị viên)
☰ → mục **Bản máy chủ** → **Dữ liệu từ bản cũ cần xem** (số đỏ = số mục chờ). Mỗi mục so từng cột Máy chủ ↔ Sheet:
- **Lấy theo Sheet**: ghi nội dung Sheet vào máy chủ (dòng không ID / đã xoá ở bản mới: thêm lại). Có cảnh báo vàng khi máy chủ đã sửa dòng (sẽ bị ghi đè). ID trùng `ID#2`: sửa đúng lần xuất hiện thứ 2; không tìm thấy → từ chối, không ghi.
- **Giữ bản máy chủ**: bỏ qua thay đổi ở Sheet. Nếu Sheet sửa tiếp dòng đó → mở lại chờ xem.
Mọi lựa chọn ghi nhật ký `LichSu` (`xung_dot_lay_sheet` / `xung_dot_giu_may_chu`).

## Đường lùi (≤ 5 phút)
`bash scripts/rollback-khaosat.sh` → khaosat trả 302 về link cũ (giữ đường dẫn + `?view=&m=`). Dữ liệu máy chủ giữ nguyên.
Bật lại: `bash scripts/rollback-khaosat.sh --undo`. Dòng chỉ có ở máy chủ (`nguon='app'`) không tự sang Sheet — xem `dong_du_lieu`.

## Ra ngoài của bản mới (ghi sổ)
- ls-api: **không** mạng egress → không gọi Google (kiểm thêm ở mã: mọi URL Google bị từ chối), không gửi được SMTP, không `upload_to_github`.
- Hẹn giờ GAS trên máy chủ **tắt** (SCHEDULER off) khi song song: báo cáo ngày/tháng vẫn do bản cũ gửi, tránh gửi 2 lần.
- Muốn gửi thư từ bản mới: anh cấp App Password → mở `EGRESS_SMTP=1` + thêm ls-api vào egress có chặn tên miền Google (ghi sổ).

## Tài khoản — quản trị tập trung (`lvp_accounts`, xem `server/accounts/README.md`)
- Tài khoản bản mới **không** chép từ tab TaiKhoan của Sheet. Quản trị tạo ở **https://taikhoan.lavipco.com**, gán quyền khaosat
  (vai trò / nhóm / địa bàn); người dùng nhận mật khẩu tạm, đổi ở lần đăng nhập đầu. Mật khẩu ở bản cũ **không** dùng cho bản mới.
- Tab TaiKhoan của khaosat trên máy chủ = CSDL `lvp_accounts` (1 nguồn): màn hình "Quản lý người dùng" trong khaosat vẫn dùng được, ghi về cùng CSDL.
- Vai trò/nhóm (VaiTro, NhomNguoiDung) do khaosat quản lý như cũ.
- Quản trị đầu tiên: `maivulam` (mật khẩu tạm trong `tai-khoan-quan-tri.txt`, thư mục Chuyen-app-may-chu trên Office-JD). Tài khoản thử `thu.maychu` (khaosat admin).
- Khoá / đặt lại mật khẩu ở app quản trị có hiệu lực ngay ở khaosat (phiên cũ bị đăng xuất).
- **taikhoan cấp tài khoản cho MỌI app** (`docs/accounts-tich-hop.md`).
  - Thẻ **Ứng dụng**: danh mục app gồm mã, địa chỉ, trạng thái Bật/Chưa nối/Tắt, vai trò, nhóm/địa bàn, URL quay về. khaosat giữ danh mục từ ls-api. kehoach và chamcong đã đăng ký sẵn ở trạng thái **Chưa nối**.
  - Thẻ **Người dùng**: cấp hoặc thu hồi quyền từng app; lọc theo app; Excel có cột quyền từng app; nhật ký ghi rõ app.
- **Đăng nhập dùng chung cho app trên máy chủ:**
  - API nội bộ `http://accounts-admin:3101/internal/auth/{login,whoami,change-password,exchange}`, chỉ trong mạng apps, Caddy không chuyển tiếp. Mỗi app một khoá `secrets/acc_apps/acc_app_<ma>_key`.
  - Token ký riêng theo app. Khoá tài khoản hoặc bỏ quyền làm token mọi app vô hiệu.
  - Trang đăng nhập chung `https://taikhoan.lavipco.com/dang-nhap?app=<ma>&quay_ve=<URL đã đăng ký>` cấp mã một lần (2 phút).
  - kehoach hiện **chưa nối** (app vẫn dùng tài khoản riêng của nó). Nối là việc của phiên kehoach theo mục 6 tài liệu.
- Người có quyền ở hơn một app chỉ sửa được mật khẩu, trạng thái hay tên ở **taikhoan**. Quản trị trong một app (vd admin khaosat) chỉ đổi được quyền ở app đó.

## Quên mật khẩu / khôi phục mật khẩu (taikhoan)
- Người dùng tự lấy lại: "Quên mật khẩu?" ở trang đăng nhập → link 30 phút gửi tới email tài khoản (`/dat-lai-mk?ma=…`). Thư do **acc-mailer** gửi (mạng apps+egress, không CSDL); accounts-admin vẫn không ra Internet.
- Bật gửi thư: điền `secrets/acc_smtp_user` (địa chỉ Gmail) + `secrets/acc_smtp_app_password` (mật khẩu ứng dụng 16 ký tự), rồi `docker compose -p lvp-apps up -d --no-deps --force-recreate acc-mailer`. Chưa điền → trang quản trị báo "Chưa cấu hình gửi mail", nhật ký ghi `quen_mk_chua_gui`.
- Dự phòng (không email / quản trị duy nhất quên mật khẩu): trên Office-JD chạy `khoi-phuc-mat-khau.ps1` (thư mục Chuyen-app-may-chu), nhập tên đăng nhập, gõ CO → tệp `mat-khau-tam-<tên>.txt` mở bằng Notepad.
- Lệnh gốc trên máy chủ: `docker compose -p lvp-apps exec -T accounts-admin node tools/accounts-reset.js --user <tên> --out /tmp/x` (mật khẩu chỉ vào tệp, không in; thêm `--mo-khoa` để mở khoá).
- Đăng nhập bằng mật khẩu tạm → đổi ngay → **xoá** tệp mat-khau-tam-*.txt. Mọi lần đặt lại đều ghi nhật ký (`quen_mk`, `dat_lai_mk` — ai: "hệ thống (lệnh)").

## Việc sau (chưa làm)
- [ ] ls-api đang dùng chuỗi kết nối toàn quyền vào `lvp_accounts` — chuyển sang role Postgres hạn chế (chỉ các bảng/lệnh ls-api cần).
