# PHƯƠNG ÁN DỰ PHÒNG — CHUYỂN HẲN khaosat (tắt ghi bản cũ) — CHỈ LÀM KHI ANH LÂM RA LỆNH

> ⚠ **Mặc định hiện nay là CHẠY SONG SONG LÂU DÀI** (xem `SONG-SONG.md`): bản cũ GitHub Pages + Sheet + Apps Script chạy nguyên,
> không đóng băng, không chuyển hướng. Tài liệu này chỉ dùng khi anh ra lệnh **chuyển hẳn**. Khi đó, thêm vào trước bước 2:
> chạy job sheet-import lần cuối (`sudo systemctl start lvp-apps-sheet-import.service`), xử lý hết "Dữ liệu từ bản cũ cần xem",
> rồi dừng job (`sudo systemctl disable --now lvp-apps-sheet-import.timer`). Bước 4 (nạp lại toàn bộ) thay bằng đối chiếu:
> số dòng `nguon='sheet'` mỗi tab = số dòng có ID trên Sheet. Dòng `nguon='app'` (nhập ở bản mới) phải GIỮ — KHÔNG chạy `--replace`.

# Runbook chuyển hẳn khaosat — Google Sheet + Apps Script → máy chủ LAVIPCO (Postgres)

Theo `docs/design-migrate-server.md` (GĐ3–GĐ4). Chạy **ngoài giờ khảo sát** (gợi ý 21:00–23:00, không phải ngày có đoàn đi khảo sát).
Mọi lệnh chạy trên `cstm-srv1` bằng user `lvpadmin`, thư mục `/opt/lvp-apps`. **Không đụng `/opt/cstm`.**
Ký hiệu: ⏸ = **ĐIỂM DỪNG — chờ anh Lâm duyệt** mới làm tiếp. ⏱ = thời gian ước tính.

Biến dùng chung (dán 1 lần đầu phiên):
```bash
cd /opt/lvp-apps
H=https://khaosat.lavipco.com
BOOK=1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4
PUB=2PACX-1vRjBdN5epr38kL2jLituPUC4wJO_Ohr_AsFpzaZh6Azxxs_gkzGT5s3JiZ1uFkNQFP5epR2U_wYT6wT
dc() { docker compose -p lvp-apps "$@"; }
SHA=<commit đã duyệt, vd ccb35cb>       # ⏸ anh chốt ở D0 — mọi bước dùng đúng commit này
GAS_URL=<URL /exec Apps Script cũ>       # = KHAOSAT_GAS_URL trong index.html trên main
```

---

## 0. Điều kiện trước (làm trước ngày cắt, không gấp)

| # | Việc | Kiểm | Đạt khi |
|---|---|---|---|
| 0.1 | Gắn NAS `/srv/cstm-backup` (fstab) | `mountpoint /srv/cstm-backup` | "is a mountpoint" |
| 0.2 | Sao lưu thật lên NAS chạy được | `bash scripts/backup.sh` | in `OK /srv/cstm-backup/lvp-apps/<ngày>` |
| 0.3 | Thử khôi phục | `bash scripts/restore-test.sh` | dòng cuối `KHÔI PHỤC: ĐẠT` |
| 0.4 | Anh chép `PASSWORD_PEPPER`, `AUTH_HMAC_KEY` (Script Properties) vào `secrets/ls_password_pepper`, `secrets/ls_auth_hmac_key` (600) | `stat -c '%a %s' secrets/ls_password_pepper secrets/ls_auth_hmac_key` | `600`, kích thước > 0, KHÁC khoá thử |
| 0.5 | Chốt cách chép tab nhạy cảm (TaiKhoan, LichSu, VaiTro, NhomNguoiDung, Setting) — Sheets API `UNFORMATTED_VALUE` qua tài khoản của anh, tải về máy chủ bằng `--json-dir`, không qua link công khai | — | anh duyệt cách làm |
| 0.6 | CanGiuoc (file Sheet riêng): anh chia sẻ / đưa ID → thêm vào `PUB_KEYS` + manifest | — | có ID |
| 0.7 | SMTP App Password `secrets/ls_smtp_password`; mở cổng 465: `EGRESS_SMTP=1 sudo /usr/local/sbin/lvp-apps-egress-fw.sh` | gửi thử 1 thư | thư đến |
| 0.8 | Bản thử đã ổn ≥ 3 ngày trên điện thoại (anh + 1–2 người khảo sát) | — | anh xác nhận |
| 0.9 | Báo người dùng giờ cắt + link mới (Zalo nhóm) — **anh gửi** | — | đã gửi |

⏸ **D0 — anh duyệt ngày giờ cắt.** Không qua được 0.1–0.4 thì KHÔNG cắt.

---

## 1. Chuẩn bị đêm cắt (T−30 phút) ⏱ 10 phút

```bash
git -C apps/lighting-survey fetch -q origin server-migration && git -C apps/lighting-survey cat-file -e $SHA^{commit} && git -C apps/lighting-survey log --oneline -1 $SHA
bash /tmp/lvp-smoke.sh before-cutover >/dev/null 2>&1; grep -cE '^✘' /tmp/smoke-before-cutover.log   # mốc smoke CSTM
bash scripts/backup.sh                       # bản sao trước cắt (CSDL bản thử)
```
Đạt: commit đúng bản đã duyệt; sao lưu `OK`; ghi lại số mục trượt smoke (hiện 13, đều sẵn có).

## 2. Xả hàng đợi trên máy người dùng → đóng băng ghi Apps Script ⏱ 20 phút

### 2a. Xả hàng đợi (T−20 phút) — anh tự gửi tin
Trụ đã kéo chưa bấm "Cập nhật", trụ viền đỏ (chưa lưu) chỉ nằm trên điện thoại — phải đẩy lên Sheet TRƯỚC khi đóng băng.
Tin nhắn mẫu (Zalo nhóm khảo sát):
> 📢 **[Khảo sát chiếu sáng] Tối nay {giờ} hệ thống chuyển sang máy chủ mới khaosat.lavipco.com.**
> Trước **{giờ − 5 phút}** mọi người làm giúp:
> 1. Mở app, vào ☰ → bấm **"Cập nhật"** nếu đang có trụ đã kéo (số trên nút > 0).
> 2. Đợi thanh dưới báo **"✓ Đã lưu"**; trên bản đồ **không còn trụ viền đỏ nét đứt**.
> 3. Đóng app. Từ {giờ} đến khi có tin báo xong (~1 giờ) **không nhập liệu**.
> Ai thấy "⚠ Chưa lưu được" sau giờ đó: chụp màn hình gửi nhóm, sau khi chuyển xong **nhập lại trên app mới** khaosat.lavipco.com.

Đạt: hết giờ hẹn, không ai báo còn trụ chưa lưu; nhật ký `LichSu` không có thao tác mới trong 5 phút cuối.

⏸ **D1 — anh duyệt đóng băng** (từ đây người dùng bản cũ không lưu được).

### 2b. Đóng băng (anh làm trong Apps Script + Google Sheet)
1. Dán hàm `_freezeGuard` trong `server/deploy/gas-freeze-guard.js` vào cuối `gas-khaosat.js` trên Apps Script; dòng đầu tiên trong `doPost(e)` thêm `var _fz = _freezeGuard(e); if (_fz) return _fz;`.
2. Deploy → Manage deployments → Edit → **New version** (giữ URL).
3. Project Settings → Script Properties: `WRITE_FROZEN` = `1`; `WRITE_FROZEN_KEY` = chuỗi ngẫu nhiên ≥ 24 ký tự (anh giữ, ghi vào `secrets/ls_gas_freeze_key` 600 — chỉ dùng khi quay lui).
4. Triggers (đồng hồ bên trái) → xoá `dailyBackup`, `sendDailyReport`, `sendMonthlyReport`. **Kiểm: trang Triggers trống.**
5. Google Sheet `khaosat` → Chia sẻ: mọi người đang là **Người chỉnh sửa → Người xem** (giữ chủ sở hữu = tài khoản chạy Apps Script; Apps Script chạy bằng quyền chủ sở hữu nên đường lùi vẫn ghi được). File CanGiuoc làm tương tự.

Kiểm:
- Gửi `full_update` vào `$GAS_URL` (không freezeKey) → `"code":"frozen"`; gửi `login` → vẫn trả phiên.
- Mở Sheet bằng **1 tài khoản biên tập cũ** (hoặc nhờ 1 người) → không sửa được ô nào.
- Ghi lại **giờ đóng băng**.

## 3. Ghi mốc cắt chuyển ⏱ 1 phút

```bash
date -Is > apps/ls-cutover-at && cat apps/ls-cutover-at     # MỐC: mọi thay đổi trên máy chủ sau mốc này sẽ được đẩy ngược nếu quay lui
chmod 644 apps/ls-cutover-at
```
Đạt: tệp có 1 dòng ISO có múi `+07:00`. **Thiếu tệp này thì `rollback-khaosat.sh --export` từ chối chạy** (cố ý).

## 4. Xuất lần cuối + nạp vào bảng thật ⏱ 15–25 phút

```bash
dc stop ls-api
# 4a. tab dữ liệu + tab công khai (CSV công bố / gviz), theo GIÁ TRỊ, đối chiếu từng byte
dc run --rm --no-deps -T ls-api node tools/import-sheet.mjs --manifest tools/main-sheets.json --book $BOOK --name khaosat \
  --pub-key $PUB --gviz --replace --skip 'Trang tính3,rà soát ĐK' --json-dir /data/files/sensitive-json \
  --report /data/files/doi-chieu-cutover.md </dev/null 2>&1 | tail -3
dc run --rm --no-deps -T ls-api cat /data/files/doi-chieu-cutover.md </dev/null
```
- `--json-dir` chứa TaiKhoan/LichSu/VaiTro/NhomNguoiDung/Setting lấy bằng cách đã duyệt ở 0.5 (Sheets API, có kiểu).
- CanGiuoc (khi 0.6 xong — file Sheet riêng, ID `<CG_ID>`, khoá công bố `<CG_PUB>`; manifest `tools/cangiuoc-sheets.json` lấy bằng get_spreadsheet như tab chính):
  ```bash
  dc run --rm --no-deps -T ls-api node tools/import-sheet.mjs --manifest tools/cangiuoc-sheets.json --book <CG_ID> --name CanGiuoc \
    --pub-key <CG_PUB> --gviz --replace --report /data/files/doi-chieu-cangiuoc.md </dev/null 2>&1 | tail -3
  ```
- Ảnh mới từ lần nạp thử: `dc run --rm --no-deps -T ls-api node tools/fetch-images.mjs` (chỉ tải ảnh chưa có; ⏱ vài phút).

**Tiêu chí đạt (bắt buộc cả 4):** dòng cuối `KHỚP 100 %`; bảng đối chiếu mọi tab `khớp` ở cả 3 cột (CSV trùng byte, giá trị+hiển thị, CSV từ CSDL); số hàng TaiKhoan = số hàng anh thấy trên Sheet; số ảnh trên máy chủ ≥ số URL ảnh khác rỗng.
Xong (đạt hay không) → **xoá ngay tab nhạy cảm tạm**:
```bash
docker run --rm -v lvp-apps_ls_files:/d alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e rm -rf /d/sensitive-json
docker run --rm -v lvp-apps_ls_files:/d:ro alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e ls /d   # không còn sensitive-json
```
(`backup.sh` cũng loại `sensitive-json` khỏi bản sao ls_files.)
Lệch bất kỳ → giao dịch tự huỷ, CSDL không đổi → dừng, báo anh (bản cũ vẫn đóng băng: xem mục 8 để mở lại).

## 5. Bật chế độ chạy thật ⏱ 5 phút

```bash
bash apps/lighting-survey/server/deploy/deploy-ls.sh $SHA prod > /tmp/ls-deploy-cutover.log 2>&1; tail -3 /tmp/ls-deploy-cutover.log
dc ps ls-api --format '{{.Status}} {{.Image}}'
grep -nE 'AUTH_MODE|SCHEDULER|image: lvp/ls-api' compose.yml
```
Đạt: `ls-api` Up (healthy), `AUTH_MODE: "on"`, `SCHEDULER: "on"`, `image: lvp/ls-api:$SHA` (đúng commit D0); dải "bản thử" không còn trên giao diện.
(Bước này dùng khoá thật 0.4 → mật khẩu cũ đăng nhập được.)

## 6. Kiểm sau cắt ⏱ 10 phút

```bash
curl -s -o /dev/null -w '%{http_code}\n' $H/                                   # 200
for t in TaiKhoan LichSu Setting VaiTro; do curl -s -o /dev/null -w "$t %{http_code}\n" $H/api/csv/$t; done   # đều 403
curl -s -X POST $H/api/gas -d '{"action":"full_update","sheet":"Hung","id":"x","tenTru":"x"}' | head -c 120; echo   # auth_required
mkdir -p /tmp/k4 /tmp/k4out && chmod 777 /tmp/k4 /tmp/k4out && cp apps/lighting-survey/server/deploy/k4-browser.mjs /tmp/k4/
timeout 900 docker run --rm --ipc=host -v $PWD/secrets/ls_trial_admin_password:/run/pw:ro -v /tmp/k4out:/out -v /tmp/k4:/k \
  mcr.microsoft.com/playwright:v1.57.0-noble sh -c "cd /k && npm i -s playwright@1.57.0 >/dev/null 2>&1 && node k4-browser.mjs" | tail -5
# K4: tải Hung, thêm/sửa/xoá, DXF, ảnh; K5 không gọi Google.
# Tài khoản kiểm "thu.maychu": nạp ở mục 4 KHÔNG có (TaiKhoan thật). Anh tạo tạm trong Quản lý người dùng (vai trò admin,
# mật khẩu mới ghi vào secrets/ls_trial_admin_password). K4 thêm rồi xoá 1 trụ thử "K4_TEST_*" trên tab Hung.
# Kiểm xong: anh XOÁ tài khoản thu.maychu (Quản lý người dùng → Xoá) và xoá secrets/ls_trial_admin_password.
# Nhật ký LichSu của thu.maychu (login, edit/delete K4_TEST_*) GIỮ NGUYÊN — nhật ký không sửa tay; ghi vào sổ bàn giao
# "dòng LichSu của thu.maychu ngày … là kiểm thử cắt chuyển". KHÔNG chạy tools/trial-account.mjs ở bản thật (nó tự từ chối).
bash /tmp/lvp-smoke.sh after-cutover >/dev/null 2>&1
diff <(grep -E '^✘' /tmp/smoke-before-cutover.log | cut -c1-12) <(grep -E '^✘' /tmp/smoke-after-cutover.log | cut -c1-12) && echo "smoke: không trượt mới"
curl -s -o /dev/null -w 'cstm %{http_code}\n' https://cstm.lavipco.com/        # 200
```
Anh đăng nhập bằng **tài khoản thật** trên điện thoại, mở 1 địa bàn, sửa 1 trụ, chụp 1 ảnh.
Đạt: tất cả như chú thích; smoke không trượt mới; anh xác nhận trên điện thoại.

⏸ **D2 — anh duyệt mở cho mọi người.** Chưa đạt → quay lui (mục 8).

## 7. Chuyển hướng GitHub Pages ⏱ 5 phút

```bash
cd /tmp && rm -rf ghp && git clone -q https://github.com/neo-era/lighting-survey.git ghp && cd ghp
git show origin/server-migration:redirect/index.html > index.html
git show origin/server-migration:redirect/404.html   > 404.html
git commit -qam "Chuyển hướng sang khaosat.lavipco.com" && git push -q origin main   # ⏸ chỉ khi anh đã duyệt D2
```
Kiểm (sau ~1–3 phút Pages build): mở `https://neo-era.github.io/lighting-survey/?view=Hung&m=Q_1` → về `https://khaosat.lavipco.com/?view=Hung&m=Q_1`; quét 1 mã QR trụ.
Anh báo nhóm Zalo đã xong.

## 8. Quay lui (bất kỳ lúc nào sau bước 3) ⏱ chuyển hướng ≤ 5 phút; đẩy ngược 5–20 phút

⏸ **anh quyết định quay lui.** Thứ tự quan trọng: Apps Script **vẫn đóng băng** tới khi đẩy ngược + đối chiếu xong.

```bash
# 8.1 khaosat → 302 về bản cũ + xuất thay đổi kể từ apps/ls-cutover-at (từ chối nếu thiếu tệp mốc)
bash scripts/rollback-khaosat.sh --export
TS=$(ls -t rollback | head -1); ls rollback/$TS            # changes.json + <tab>.upsert.csv / .delete.csv
```
8.2 Nếu đã làm bước 7: `git revert` commit chuyển hướng trên `main` (Pages về bản cũ) — ⏸ anh duyệt push.

8.3 Đẩy ngược về Sheet **trong lúc còn đóng băng** (freezeKey chỉ mở full_update/delete_row cho công cụ này):
```bash
# anh ghi mật khẩu admin Apps Script vào tệp tạm (600), công cụ không in ra
dc run --rm --no-deps -T -v $PWD/secrets/ls_gas_admin_pw:/run/pw:ro -v $PWD/secrets/ls_gas_freeze_key:/run/fk:ro ls-api \
  node tools/push-back-gas.js --dir /data/files/_rollback/$TS --gas-url "$GAS_URL" --user <admin> \
  --pass-file /run/pw --freeze-key-file /run/fk --pub-key $PUB </dev/null
```
- Chạy `--dry-run` trước để xem số lệnh. Dòng "LÀM TAY tab …" (SuCo, BaoTri, NhiemVu, DuongVe, DiaBan, TaiKhoan…) → anh dán tay từ `<tab>.upsert.csv` / xoá theo `<tab>.delete.csv` trên Sheet (đang ở chế độ chỉ xem với người khác, chủ sở hữu vẫn sửa được).
- **Đối chiếu (bắt buộc):** công cụ in `KHỚP <tab>: Sheet N dòng / CSDL N` cho từng tab trụ đã đổi — số dòng bằng nhau, đủ ID đã đẩy, không còn ID đã xoá. CSV công bố trễ tới ~5 phút: `LỆCH` thì đợi rồi chạy lại với `--verify-only`. Còn LỆCH sau 15 phút → dừng, báo anh, KHÔNG gỡ cờ.

8.4 Chỉ khi 8.3 KHỚP hết — mở lại bản cũ:
1. Script Properties: xoá `WRITE_FROZEN` và `WRITE_FROZEN_KEY` (đoạn guard để lại — vô hại khi không có cờ).
2. Chạy lại 3 hàm tạo trigger: `setupDailyBackupTrigger`, `setupDailyReportTrigger`, `setupMonthlyReportTrigger`; kiểm trang Triggers có đủ 3.
3. Sheet → Chia sẻ: trả lại quyền chỉnh sửa như trước bước 2b.5.
4. Máy chủ ngừng việc hẹn giờ (không gửi thư 2 nơi) — chỉ đổi biến, không triển khai lại:
   ```bash
   sed -i 's/^      SCHEDULER: "on"$/      SCHEDULER: "off"/' compose.yml && grep -n SCHEDULER compose.yml
   dc up -d ls-api && dc ps ls-api --format '{{.Status}}'
   ```
5. Anh báo nhóm Zalo: dùng lại link cũ.

Đã đo trên khối thử: đổi Caddy 1,0 s; 302 giữ đường dẫn + `?view=&m=`; diễn tập trên bản sao Caddyfile thật giữ `import chi_tls_alpn`.
Trả khaosat về máy chủ mới sau khi sửa: `bash scripts/rollback-khaosat.sh --undo`.

## 9. Sau cắt (GĐ4) — song song ≥ 7 ngày

- **Sáng hôm sau (bắt buộc):** kiểm bản sao NAS thật của đêm cắt khôi phục được:
  ```bash
  journalctl -u lvp-apps-backup --since yesterday | tail -2                     # OK /srv/cstm-backup/lvp-apps/<ngày_giờ>
  bash scripts/restore-test.sh --from "$(ls -d /srv/cstm-backup/lvp-apps/*/ | tail -1)"   # → KHÔI PHỤC (bản có sẵn): ĐẠT
  ```
- Bản cũ chỉ xem (cờ `WRITE_FROZEN` giữ nguyên). Mỗi sáng: `journalctl -u lvp-apps-backup --since today | tail -2` (OK), `dc logs --since 24h ls-api | grep -c LỖI`.
- ⏸ **D3 — anh duyệt tắt hẳn ghi GAS** và khoá chia sẻ Sheet (bỏ "ai có link cũng xem").
- Xoá tệp mốc chỉ khi đã qua D3: `rm apps/ls-cutover-at`.

| Tổng thời gian dự kiến (không tính chờ duyệt) | 1–1,5 giờ |
|---|---|
| Thời gian người dùng không lưu được (bước 2b → 6) | ~45 phút |
