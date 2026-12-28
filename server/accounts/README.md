# Tài khoản dùng chung LAVIPCO — `lvp_accounts` + app quản trị `taikhoan.lavipco.com`

## Mục tiêu
Một nơi duy nhất lưu và quản lý người dùng cho các app trên máy chủ LAVIPCO. Quản trị viên tạo tài khoản, phân quyền theo từng app.
App đầu tiên dùng: **Lighting Survey** (`khaosat.lavipco.com`). Tab `TaiKhoan` của Google Sheet **không** được chép (không đi qua link công khai);
tài khoản trên bản máy chủ do quản trị cấp mới.

## CSDL `lvp_accounts` (postgres-apps, user riêng `lvp_accounts`, mật khẩu `secrets/lvp_accounts_db_password`)
| Bảng | Nội dung |
|---|---|
| `nguoi_dung` | `id` uuid · `ten_dang_nhap` (citext, duy nhất không phân biệt hoa thường, `[A-Za-z0-9._-]{2,40}`) · `ho_ten`, `email`, `so_dien_thoai`, `don_vi`, `chuc_vu` · `trang_thai` `hoat_dong`/`khoa` · `het_han` · `buoc_doi_mk` · `mat_khau_bam` + `thuat_toan` · `phien_ban` (tăng = đăng xuất mọi máy) · `tao_luc/tao_boi`, `sua_luc/sua_boi`, `dang_nhap_cuoi`, `ghi_chu` |
| `ung_dung` | `khaosat`, `taikhoan` (app quản trị) — thêm app mới bằng 1 dòng |
| `quyen_ung_dung` | (`nguoi_dung_id`, `ung_dung`) duy nhất · `vai_tro` · `nhom` · `vung` (địa bàn, `*` = tất cả). `taikhoan` chỉ có vai trò `quan_tri` |
| `nhat_ky` | ai · lúc · việc · đối tượng · chi tiết jsonb · IP — **không bao giờ** chứa mật khẩu/băm |
| `phien_quan_tri` | phiên đăng nhập app quản trị (chỉ lưu **băm** token) + mã CSRF |
| `phien_ban_du_lieu` | số tăng mỗi lần đổi người dùng/quyền → ls-api nạp lại |

Migration: `server/accounts/sql/*.sql` (chạy khi ls-api / accounts-admin khởi động, chạy lặp không sao).

## Mật khẩu
- Định dạng đúng như `gas-khaosat.js` (`_hashPassword`/`_verifyPassword`): `pbkdf2sha256$10000$<salt 16>$<base64>` — SHA-256 lặp 10 000 lần trên
  `mật khẩu + PASSWORD_PEPPER + salt`; pepper hiện **rỗng** (Apps Script không có `PASSWORD_PEPPER`; máy chủ đọc `secrets/ls_password_pepper`).
  → ls-api xác thực được mà không sửa mã GAS. Cột `thuat_toan` để nâng cấp sau.
- App quản trị: ≥ 8 ký tự, có chữ và số. Tạo mới / đặt lại → mật khẩu tạm 12 ký tự hiện **1 lần**, `buoc_doi_mk = true` (cột L "Đổi MK" của khaosat).

## Nối Lighting Survey (1 nguồn, 2 chiều)
`ls-api` có `ACCOUNTS_DATABASE_URL_FILE` → tab `TaiKhoan` (12 cột) mà `gas-khaosat.js` đọc/ghi **là** CSDL này:
- Đầu mỗi yêu cầu: `phien_ban_du_lieu` đổi → nạp lại tab từ `nguoi_dung ⋈ quyen_ung_dung(khaosat)`, xoá cache hồ sơ.
- Cuối yêu cầu: so ảnh chụp đầu yêu cầu → ghi về CSDL **chỉ cột đã đổi** (đổi MK, đăng nhập cuối, khoá/mở, phiên, tạo/sửa/xoá trong màn hình
  "Quản lý người dùng" có sẵn của khaosat). Xoá ở khaosat = bỏ quyền `khaosat`. Không ghi `ws_rows`.
- Lần đầu: dòng TaiKhoan cũ trong `ws_rows` (tài khoản thử) chuyển 1 lần vào CSDL rồi xoá khỏi `ws_rows`.

| Cột TaiKhoan | Lấy từ |
|---|---|
| A Tên đăng nhập, B Mật khẩu, C Họ tên | `ten_dang_nhap`, `mat_khau_bam`, `ho_ten` |
| D Vai trò, E Vùng, F Nhóm | `quyen_ung_dung(khaosat)`: `vai_tro`, `vung`, `nhom` |
| G Trạng thái, H Hết hạn, I Đăng nhập cuối, J Phiên, K UID, L Đổi MK | `trang_thai`, `het_han`, `dang_nhap_cuoi`, `phien_ban`, `id`, `buoc_doi_mk` |

Vai trò/nhóm/địa bàn vẫn định nghĩa ở `VaiTro`/`NhomNguoiDung`/`DiaBan` của khaosat; app quản trị lấy danh mục qua `ls-api /internal/khaosat-meta`.

## App quản trị `server/accounts-admin/` (cùng image `lvp/ls-api:<sha>`, `node accounts-admin/main.js`, cổng 3100)
- Chỉ người có quyền `taikhoan/quan_tri` đang hoạt động. Quản trị đầu tiên `maivulam` (mật khẩu tạm trong `tai-khoan-quan-tri.txt` trên Office-JD, buộc đổi).
- Danh sách + tìm; tạo / sửa / khoá / mở khoá / đặt lại mật khẩu (mật khẩu tạm hiện 1 lần) / xoá (đã từng đăng nhập → gõ lại tên; khuyên khoá);
  gán quyền theo app; nhật ký; xuất Excel. Dùng tốt trên điện thoại.
- Bảo mật: cookie `lvp_tk` HttpOnly + Secure + SameSite=Strict, phiên 8 giờ (chỉ lưu băm); lệnh ghi cần `X-CSRF-Token` + `Origin` đúng;
  5 lần sai / tên / 15 phút, 20 / IP → 429; quản trị có mật khẩu tạm chỉ được đổi mật khẩu; không tự khoá/xoá mình, không bỏ quản trị viên cuối;
  CSP `default-src 'self'`, `X-Frame-Options DENY`; không trả băm mật khẩu.
- Triển khai: service `accounts-admin` (mạng `apps`, không egress, read_only, cap_drop ALL, 256 MB / 0,5 CPU, image theo commit);
  Caddy `https://taikhoan.lavipco.com:8443` (deploy tự thêm khối khi DNS trỏ về VPS). Đường tạm `TAIKHOAN_TAM=1` → `khaosat.lavipco.com/__taikhoan/` (chỉ để kiểm khi chưa có DNS).
- Sao lưu: `backup.sh` dump mọi CSDL (gồm `lvp_accounts`); `restore-test.sh` khôi phục + so người dùng/quyền/nhật ký (md5).

## Ranh giới khaosat ↔ quản trị hệ thống (bản sửa sau kiểm độc lập)
- Người có quyền ở app **khác** khaosat (vd quản trị taikhoan) do quản trị hệ thống quản lý. Từ khaosat chỉ được: đổi quyền khaosat (vai trò/vùng/nhóm), ghi đăng nhập cuối; chính người đó tự đổi mật khẩu (`change_credentials`, GAS đã kiểm mật khẩu hiện tại). Mọi đổi mật khẩu/trạng thái/tên/họ tên/hết hạn/phiên, xoá, hay tạo trùng tên → `tkApply` ném `ACC_DENY`, worker nạp lại RAM và trả "Tài khoản này do quản trị hệ thống quản lý — sửa tại taikhoan.lavipco.com". (Lỗi thật: admin khaosat đặt lại MK quản trị taikhoan rồi vào taikhoan được, lách cả chặn "quản trị cuối".) Test A6.
- Chính sách mật khẩu (≥ 8, có chữ và số) áp cho mọi mật khẩu đặt từ khaosat (tạo / đặt lại / tự đổi) — kiểm trước khi chạy GAS. Test A7.
- App quản trị: bộ đếm chặn dò ở bảng `dang_nhap_sai` (bền qua khởi động lại, ≤ 50 000 dòng, cửa sổ 15 phút): 5 lần/tên, 100 lần/IP (văn phòng chung IP). Danh mục khaosat đọc bằng khoá chỉ đọc riêng `ls_accounts_meta_key` (header `x-meta-key`), không giữ khoá job sheet-import. Tìm kiếm thoát `%` `_`. Test B8.
- Danh mục khaosat: chờ ls-api tối đa 25 s (ls-api tuần tự, job nhập Sheet chiếm 35–60 s); không lấy được → bản tốt gần nhất trong `danh_muc_tam`. Test B9.

## Cấp tài khoản cho mọi app + đăng nhập dùng chung
Danh mục app (`ung_dung`: địa chỉ, trạng thái bat/chua_noi/tat, vai trò, nhóm/địa bàn, URL quay về; migration 004). API nội bộ cổng 3101 và trang `/dang-nhap` ở `accounts-admin/apps-sso.js`. Thư viện mẫu `accounts/client/`. Hướng dẫn nối app: `docs/accounts-tich-hop.md`. Test `test/accounts-sso.test.js` (C1–C9; C9 = `user-status`).
