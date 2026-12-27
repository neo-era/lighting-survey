# Runbook cắt chuyển khaosat — Google Sheet + Apps Script → máy chủ LAVIPCO (Postgres)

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
git -C apps/lighting-survey fetch -q origin server-migration && git -C apps/lighting-survey log --oneline -1 FETCH_HEAD
bash /tmp/lvp-smoke.sh before-cutover >/dev/null 2>&1; grep -cE '^✘' /tmp/smoke-before-cutover.log   # mốc smoke CSTM
bash scripts/backup.sh                       # bản sao trước cắt (CSDL bản thử)
```
Đạt: commit đúng bản đã duyệt; sao lưu `OK`; ghi lại số mục trượt smoke (hiện 13, đều sẵn có).

## 2. Đóng băng ghi Apps Script ⏱ 5 phút

⏸ **D1 — anh duyệt đóng băng** (từ đây người dùng bản cũ không lưu được).

Cách đóng băng (anh làm trong Apps Script, không cần đổi URL):
1. Dán đoạn sau vào ĐẦU hàm `doPost(e)` trong `gas-khaosat.js` trên Apps Script:
   ```javascript
   var _fz = PropertiesService.getScriptProperties().getProperty('WRITE_FROZEN');
   if (_fz === '1') { var _a = ''; try { _a = JSON.parse(e.postData.contents).action || ''; } catch (x) {}
     if (['login','whoami','ping','list_dia_ban','list_presets','list_roads','list_su_co','list_bao_tri','list_nhiem_vu'].indexOf(_a) < 0)
       return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: 'Hệ thống đang chuyển sang máy chủ mới — tạm dừng lưu. Mở https://khaosat.lavipco.com' })).setMimeType(ContentService.MimeType.JSON); }
   ```
2. Deploy → Manage deployments → Edit → **New version** (giữ URL).
3. Project Settings → Script Properties → thêm `WRITE_FROZEN` = `1`.
4. Tắt trigger GAS `dailyBackup`, `sendDailyReport`, `sendMonthlyReport` (Triggers → xoá) — tránh gửi thư 2 nơi.

Kiểm (từ máy bất kỳ): gửi `full_update` vào URL GAS cũ → nhận "tạm dừng lưu". Ghi **giờ đóng băng**.

## 3. Ghi mốc cắt chuyển ⏱ 1 phút

```bash
date -Is > apps/ls-cutover-at && cat apps/ls-cutover-at     # MỐC: mọi thay đổi trên máy chủ sau mốc này sẽ được đẩy ngược nếu quay lui
chmod 644 apps/ls-cutover-at
```
Đạt: tệp có 1 dòng ISO có múi `+07:00`. **Thiếu tệp này thì `rollback-khaosat.sh` từ chối chạy** (cố ý).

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
- Ảnh mới từ lần nạp thử: `dc run --rm --no-deps -T ls-api node tools/fetch-images.mjs` (chỉ tải ảnh chưa có; ⏱ vài phút).

**Tiêu chí đạt (bắt buộc cả 4):** dòng cuối `KHỚP 100 %`; bảng đối chiếu mọi tab `khớp` ở cả 3 cột (CSV trùng byte, giá trị+hiển thị, CSV từ CSDL); số hàng TaiKhoan = số hàng anh thấy trên Sheet; số ảnh trên máy chủ ≥ số URL ảnh khác rỗng.
Lệch bất kỳ → giao dịch tự huỷ, CSDL không đổi → dừng, báo anh (bản cũ vẫn đóng băng: xem mục 8 để mở lại).

## 5. Bật chế độ chạy thật ⏱ 5 phút

```bash
bash apps/lighting-survey/server/deploy/deploy-ls.sh server-migration prod > /tmp/ls-deploy-cutover.log 2>&1; tail -3 /tmp/ls-deploy-cutover.log
dc ps ls-api --format '{{.Status}} {{.Image}}'
grep -nE 'AUTH_MODE|SCHEDULER|image: lvp/ls-api' compose.yml
```
Đạt: `ls-api` Up (healthy), `AUTH_MODE: "on"`, `SCHEDULER: "on"`, image = commit đã duyệt; dải "bản thử" không còn trên giao diện.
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
# Tài khoản kiểm: anh tạo tạm "thu.maychu" (admin) trong Quản lý người dùng, mật khẩu ghi vào secrets/ls_trial_admin_password;
# kiểm xong anh XOÁ tài khoản đó. KHÔNG chạy tools/trial-account.mjs ở bản thật (nó tự từ chối khi TaiKhoan có tài khoản thật).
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

## 8. Quay lui (bất kỳ lúc nào sau bước 3) ⏱ ≤ 5 phút phần chuyển hướng

⏸ **anh quyết định quay lui.**
```bash
bash scripts/rollback-khaosat.sh          # 1) khaosat → 302 neo-era.github.io/lighting-survey{uri}  2) xuất thay đổi kể từ apps/ls-cutover-at
ls rollback/                               # changes.json + <tab>.upsert.csv / <tab>.delete.csv
```
Rồi theo thứ tự:
1. Nếu đã làm bước 7: `git revert` commit chuyển hướng trên `main` (Pages về bản cũ).
2. Đẩy thay đổi về Sheet: mỗi `<tab>.upsert.csv` → app bản cũ, chức năng "Cập nhật từ Excel"/`batch_import`; mỗi dòng trong `<tab>.delete.csv` → xoá trên Sheet. Đối chiếu số dòng từng tab với CSDL.
3. Mở ghi Apps Script: xoá Script Property `WRITE_FROZEN` (giữ đoạn mã — vô hại khi không có cờ); tạo lại 3 trigger (`setupDailyBackupTrigger`, `setupDailyReportTrigger`, `setupMonthlyReportTrigger`).
4. Trên máy chủ: `SCHEDULER` về `off` (deploy-ls.sh … trial) để không gửi thư 2 nơi.

Đã đo trên khối thử: đổi Caddy 1,0 s; 302 giữ đường dẫn + `?view=&m=`; `--undo` trả lại được.
Trả khaosat về máy chủ mới sau khi sửa: `bash scripts/rollback-khaosat.sh --undo`.

## 9. Sau cắt (GĐ4) — song song ≥ 7 ngày

- Bản cũ chỉ xem (cờ `WRITE_FROZEN` giữ nguyên). Mỗi sáng: `journalctl -u lvp-apps-backup --since today | tail -2` (OK), `dc logs --since 24h ls-api | grep -c LỖI`.
- ⏸ **D3 — anh duyệt tắt hẳn ghi GAS** và khoá chia sẻ Sheet (bỏ "ai có link cũng xem").
- Xoá tệp mốc chỉ khi đã qua D3: `rm apps/ls-cutover-at`.

| Tổng thời gian dự kiến (không tính chờ duyệt) | 1–1,5 giờ |
|---|---|
| Thời gian người dùng không lưu được (bước 2 → 6) | ~45 phút |
