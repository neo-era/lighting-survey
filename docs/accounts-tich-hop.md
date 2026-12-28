# Nối app vào tài khoản chung (taikhoan.lavipco.com)

Mọi app trên máy chủ LAVIPCO (khu `/opt/lvp-apps`) dùng **một nguồn tài khoản**: CSDL `lvp_accounts`, quản trị tại
<https://taikhoan.lavipco.com>. App không tự giữ mật khẩu. Nó hỏi máy chủ tài khoản: người này là ai, có quyền ở app mình không, vai trò, nhóm và địa bàn gì.

Mã: `server/accounts-admin/apps-sso.js` (máy chủ), `server/accounts/client/index.js` (thư viện mẫu). Test: `server/test/accounts-sso.test.js`.

## 1. Đăng ký app (quản trị hệ thống, ở taikhoan → thẻ **Ứng dụng**)

| Trường | Ý nghĩa |
|---|---|
| Mã | `^[a-z][a-z0-9_]{1,30}$`, trùng tên khoá và tên miền con, vd `kehoach` |
| Địa chỉ | `https://kehoach.lavipco.com` |
| Trạng thái | **Bật**: đăng nhập được. **Chưa nối**: đã đăng ký, cấp quyền trước được, nhưng API từ chối. **Tắt**: chặn hẳn, token cũ cũng vô hiệu |
| Vai trò | mỗi dòng `mã \| tên \| qt` (`qt` = vai trò quản trị của app). Mã giữ đúng hoa/thường như app dùng (vd chamcong: `TruongDonVi`) |
| Nhóm, địa bàn | bật "Dùng nhóm" / "Dùng địa bàn" rồi liệt kê. khaosat lấy danh mục từ app khaosat (ls-api), không sửa ở đây |
| URL quay về | tiền tố `https://…/` được phép quay về sau trang đăng nhập chung (mặc định = địa chỉ app) |

Cấp quyền: thẻ **Người dùng** → mở người dùng → tích app, chọn vai trò, nhóm, địa bàn. Lọc danh sách theo app; Excel có một cột quyền cho mỗi app.

## 2. Khoá app (mỗi app một khoá riêng)

Trên cstm-srv1 (`deploy-ls.sh` tự sinh khoá cho app đã biết; app mới thêm tên vào `ACC_APPS` rồi chạy lại):
```
/opt/lvp-apps/secrets/acc_apps/acc_app_<ma>_key     # 600, chỉ lvpadmin đọc
```
- accounts-admin gắn cả thư mục này **chỉ đọc**.
- App chỉ gắn **tệp của mình** làm Docker secret: `secrets: [acc_app_<ma>_key]` → `/run/secrets/acc_app_<ma>_key`.
- Thẻ Ứng dụng hiện "có khoá app / chưa có khoá app".
- Đổi khoá: ghi giá trị mới vào tệp (`openssl rand -hex 32`) rồi khởi động lại container app. accounts-admin đọc tệp mỗi lần gọi nên không cần khởi động lại.

## 3. API nội bộ (chỉ trong mạng Docker `apps`)

Địa chỉ `http://accounts-admin:3101`. Cổng này **không** qua Caddy, từ Internet không gọi được. Mọi lệnh là `POST` JSON có header `x-app-key: <khoá app>` và trường `"app": "<mã>"`.

| Lệnh | Thân | Kết quả |
|---|---|---|
| `/internal/auth/login` | `{app, ten, matKhau, ip?}` | `{status:'ok', token, het_han_giay, user}` · `must_change_password` · 401 sai MK **hoặc** không có quyền app (cùng mã, cùng thông báo — không lộ mật khẩu đúng; vẫn đếm vào chặn dò) · 403 `locked` · 429 chặn dò |
| `/internal/auth/change-password` | `{app, ten, matKhau, matKhauMoi, ip?}` | như login (đổi xong cấp token luôn). Mật khẩu mới ≥ 8 ký tự, có chữ và số |
| `/internal/auth/whoami` | `{app, token}` | `{status:'ok', user}` hoặc 401 `token_invalid` |
| `/internal/auth/user-status` | `{app, ten}` | `{status, vai_tro}` — `status`: `ok` · `locked` (khoá/hết hạn) · `no_access` (không có quyền app này) · `not_found` · `must_change` (buộc đổi MK); `vai_tro` chỉ có khi `ok`. Không trả gì khác. 429 `rate_limited` khi quá `USER_STATUS_MAX_PER_MIN` (mặc định 600/phút/app) |
| `/internal/auth/exchange` | `{app, ma}` | đổi mã một lần (từ trang đăng nhập chung) lấy token · 400 mã đã dùng/hết hạn/không thuộc app · 403 `no_access` (quyền bị thu hồi sau khi cấp mã) |

`user = {id, ten_dang_nhap, ho_ten, email, don_vi, chuc_vu, ung_dung, vai_tro, quan_tri, nhom[], vung[]}`. `vung` có thể là `['*']` = mọi địa bàn.

Quy tắc máy chủ tài khoản đảm bảo:
- Chỉ trả người **có quyền ở đúng app đó**.
- Khoá, hết hạn và buộc đổi mật khẩu áp ở mọi lệnh.
- Chặn dò: 5 lần sai mỗi tên (dùng chung với trang quản trị), 100 lần mỗi IP nếu app gửi `ip` của người dùng.
- Token ký bằng khoá **dẫn xuất riêng theo app** và ghi mã app → token của app A đưa cho app B bị từ chối.
- Token gắn số phiên của người dùng. Khoá tài khoản, đặt lại hay đổi mật khẩu, bỏ quyền app thì mọi token cũ ở **mọi app** hết hiệu lực ngay ở lần `whoami` tiếp theo.
- Hạn token 12 giờ.

**App phải gọi `whoami` ở mỗi yêu cầu cần quyền.** Có thể nhớ kết quả tối đa 60 giây. Đừng tự giải mã token.

### Hỏi trạng thái người dùng (`user-status`)
Dùng khi app giữ một **liên kết/uỷ quyền do người dùng cấp** và cần biết người cấp còn được dùng app không, mà không có token của họ
(vd kehoach: liên kết HĐ do người cấp tạo). Luật giống `whoami`, áp cho **đúng app gọi**:
- Khoá app chỉ hỏi được về app của chính nó (khoá app A với `app:'B'` → 401). Người chỉ có quyền app khác → `no_access` (không lộ khoá/hết hạn ở app khác).
- Đổi mật khẩu **không** đổi trạng thái (khác `whoami`: token gắn phiên). Mở khoá → lại `ok` ngay.
- Nhật ký gọn: `hoi_trang_thai` mỗi (app, tên, kết quả) tối đa 1 dòng / 10 phút; `hoi_trang_thai_bi_chan` khi bị giới hạn tần suất.
- App nên nhớ kết quả ≤ 60 s. taikhoan không trả lời (mạng, 5xx, 429) → app tự dự phòng, **không** coi là `ok`
  (thư viện mẫu `tk.userStatus(ten)` ném `TaiKhoanError` trong các trường hợp đó).

## 4. Trang đăng nhập chung (tuỳ chọn)

Thay vì tự làm form đăng nhập:
1. App chuyển người dùng tới `https://taikhoan.lavipco.com/dang-nhap?app=<ma>&quay_ve=<URL của app>`.
   - `quay_ve` phải khớp một tiền tố "URL quay về" đã đăng ký. URL lạ (miền khác, `http://`, có tài khoản trong URL…) bị chặn ngay trên trang.
   - Phần đường dẫn của `quay_ve` không được chứa `\`, `//`, `%2F%2F` (kể cả `/%2F`) hay `%5C`, không phân biệt hoa/thường → 400. Query (`?…`) không bị xét.
   - ⚠ **App đích không được tự chuyển hướng tiếp theo đường dẫn nhận về** (vd đọc `req.path`/tham số rồi `redirect()` tới đó).
     taikhoan chỉ bảo đảm URL quay về thuộc app; nếu app lại chuyển tiếp theo đường dẫn, kẻ xấu có thể dựng `quay_ve` dẫn người dùng ra miền lạ.
     Sau khi đổi mã, app chuyển về một trang cố định của mình (hoặc chỉ đường dẫn tương đối đã kiểm trong danh sách trang của app).
2. Người dùng đăng nhập (nếu mật khẩu tạm thì đổi ngay tại đó). Trang chuyển về `quay_ve?ma=<mã một lần>`.
3. Máy chủ app gọi `/internal/auth/exchange {app, ma}` lấy `token` + `user`. Mã chỉ dùng **1 lần**, hết hạn sau **2 phút**, chỉ đổi được ở đúng app. App khác đem mã đến đổi → 400 và mã **vẫn còn** cho app chủ (app khác không đốt được mã).
4. App tự giữ token trong phiên của mình (cookie HttpOnly của app).

## 5. Thư viện mẫu (Node)

```js
const { createClient } = require('./taikhoan-client');          // chép server/accounts/client/index.js
const tk = createClient({ app: 'kehoach', keyFile: '/run/secrets/acc_app_kehoach_key' });

// form đăng nhập của app
const r = await tk.login(ten, matKhau, { ip: req.ip });
if (r.status === 'ok') setSession(r.token);                      // r.user.vai_tro, r.user.vung …
else if (r.status === 'must_change_password') showChangePassword(); // → tk.changePassword(ten, matKhau, moi)
else showError(r.message);                                       // thông báo tiếng Việt sẵn

// mỗi yêu cầu cần quyền
const me = await tk.whoami(sessionToken);                        // null → về trang đăng nhập

// liên kết do người khác cấp (không có token của họ)
const st = await tk.userStatus(nguoiCap);                        // st.status === 'ok' mới cho dùng; lỗi → TaiKhoanError
if (!me) return redirect(tk.loginUrl('https://kehoach.lavipco.com/vao'));

// trang /vao (sau đăng nhập chung)
const x = await tk.exchange(req.query.ma);                       // x.status === 'ok' → setSession(x.token)
```

compose của app (mẫu):
```yaml
  kehoach:
    networks: [apps]                       # cùng mạng với accounts-admin
    environment:
      TAIKHOAN_INTERNAL_URL: http://accounts-admin:3101
      TAIKHOAN_APP_KEY_FILE: /run/secrets/acc_app_kehoach_key
    secrets: [acc_app_kehoach_key]
secrets:
  acc_app_kehoach_key: { file: ./secrets/acc_apps/acc_app_kehoach_key }
```

## 6. App Apps Script cũ chuyển lên máy chủ

Theo skill *chuyen-app-len-may-chu-lavipco*:
1. Đăng ký app ở thẻ Ứng dụng, trạng thái **Chưa nối**. Khai báo vai trò **đúng mã** app cũ dùng (cột vai trò trong sheet tài khoản cũ).
2. Bỏ sheet tài khoản và mật khẩu của app cũ khỏi phần chép sang máy chủ. **Không chép mật khẩu cũ.** Mật khẩu cũ đi qua Apps Script thường là mã hoá yếu hoặc ở dạng rõ.
3. Trong mã app (bản máy chủ), thay hàm đăng nhập / kiểm phiên của Apps Script bằng `tk.login` / `tk.whoami`. Vai trò, nhóm, địa bàn lấy từ `user`, không đọc sheet tài khoản nữa.
4. Tạo tài khoản ở taikhoan (mật khẩu tạm, buộc đổi lần đầu), cấp quyền app. Bật app (**Bật**). Kiểm: người không có quyền bị từ chối; khoá ở taikhoan thì app đăng xuất người đó ở lần gọi tiếp theo.
5. Nếu app tự có màn hình quản lý người dùng: bỏ, hoặc chỉ cho đổi quyền **trong app đó**.
   - Người có quyền ở app khác do quản trị hệ thống quản lý. App không được đổi mật khẩu, khoá, đổi tên hay xoá họ.
   - Luật này đã áp cho khaosat (`ACC_DENY` trong `accounts/lib.js`).

Ngoại lệ đang chạy: **khaosat** giữ cách cũ. Tab `TaiKhoan` của gas-khaosat.js được ánh xạ hai chiều với `lvp_accounts` (`accounts/README.md`), không qua API này.

## 7. Kiểm khi nối app mới (đưa vào sổ bàn giao)

- [ ] App ở trạng thái Bật; có tệp khoá; container app chỉ gắn tệp khoá của nó.
- [ ] Đăng nhập đúng: vai trò, địa bàn hiển thị đúng; người không có quyền app → "Sai tên đăng nhập hoặc mật khẩu." (cố ý giống sai MK; xem lý do ở nhật ký `dang_nhap_sai`, `ly_do = khong_co_quyen_app`).
- [ ] Khoá tài khoản ở taikhoan → app đăng xuất ngay ở lần gọi kế; mở khoá phải đăng nhập lại.
- [ ] Token app khác đưa vào bị từ chối; gọi `/internal/auth/*` từ Internet không được.
- [ ] (Nếu dùng trang chung) `quay_ve` lạ bị chặn (kể cả `%2F%2F`, `\`); mã dùng 2 lần bị từ chối; app không tự chuyển hướng theo đường dẫn nhận về.
