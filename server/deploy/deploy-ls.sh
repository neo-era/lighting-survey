#!/usr/bin/env bash
# Triển khai ls-api + giao diện khaosat vào khu app /opt/lvp-apps (KHÔNG đụng /opt/cstm)
#   deploy-ls.sh <nhánh | commit đã duyệt> [parallel|trial|prod]
#   parallel (mặc định): chạy SONG SONG bản cũ — ls-api chỉ mạng apps (không ra Internet, không gọi Google),
#     job sheet-import (mạng egress) mỗi 5 phút nhập bổ sung dòng mới từ Sheet; hẹn giờ GAS tắt (bản cũ vẫn gửi báo cáo).
set -euo pipefail
REF=${1:-server-migration}; MODE=${2:-parallel}
B=/opt/lvp-apps; A=$B/apps/lighting-survey
cd "$B"
if [ ! -d "$A/.git" ]; then git clone -q https://github.com/neo-era/lighting-survey.git "$A"; fi
if [[ "$REF" =~ ^[0-9a-f]{7,40}$ ]]; then   # commit đã duyệt (CUTOVER.md mục 5) — phải nằm trên nhánh server-migration
  git -C "$A" fetch -q origin server-migration && git -C "$A" checkout -q -f "$REF"
else git -C "$A" fetch -q origin "$REF" && git -C "$A" checkout -q -f FETCH_HEAD; fi
SHA=$(git -C "$A" rev-parse --short HEAD); echo "== nguồn @ $SHA"

echo "== bí mật"
gen() { [ -f "secrets/$1" ] || { openssl rand -hex 32 > "secrets/$1"; echo "  tạo $1"; }; chmod 600 "secrets/$1"; }
gen ls_db_password
if [ "$MODE" != prod ]; then gen ls_auth_hmac_key; gen ls_password_pepper; fi   # chưa có khoá thật của GAS → khoá tạm (tài khoản thử)
gen ls_sheet_sync_key                                                              # khoá job sheet-import ↔ ls-api /internal
gen acc_token_secret                                                               # khoá gốc ký token đăng nhập chung (dẫn xuất riêng theo app)
ACC_APPS="${ACC_APPS:-khaosat kehoach chamcong}"                                   # mỗi app 1 khoá API nội bộ (docs/accounts-tich-hop.md)
install -d -m 700 secrets/acc_apps; for a in $ACC_APPS; do gen "acc_apps/acc_app_${a}_key"; done
gen ls_accounts_meta_key                                                           # khoá CHỈ ĐỌC danh mục khaosat cho accounts-admin
gen lvp_accounts_db_password                                                       # CSDL tài khoản dùng chung lvp_accounts
gen acc_mailer_key                                                                 # accounts-admin ↔ acc-mailer (bộ gửi mail "Quên mật khẩu?")
for f in acc_smtp_user acc_smtp_app_password; do                                   # Gmail gửi thư: anh Lâm tự điền (để trống = chưa gửi mail)
  [ -f "secrets/$f" ] || { : > "secrets/$f"; echo "  tạo $f (rỗng — cần điền)"; }; chmod 600 "secrets/$f"
done
APW=$(cat secrets/lvp_accounts_db_password)
echo "postgres://lvp_accounts:$APW@postgres-apps:5432/lvp_accounts" > secrets/ls_accounts_database_url; chmod 600 secrets/ls_accounts_database_url
PW=$(cat secrets/ls_db_password)
echo "postgres://lighting_survey:$PW@postgres-apps:5432/lighting_survey" > secrets/ls_database_url; chmod 600 secrets/ls_database_url

echo "== CSDL"
docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -v ON_ERROR_STOP=1 -q <<SQL >/dev/null
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lighting_survey') THEN CREATE ROLE lighting_survey LOGIN PASSWORD '$PW';
  ELSE ALTER ROLE lighting_survey PASSWORD '$PW'; END IF;
END \$\$;
SQL
docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='lighting_survey'" </dev/null | grep -q 1 \
  || docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -c "CREATE DATABASE lighting_survey OWNER lighting_survey" </dev/null >/dev/null
docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -v ON_ERROR_STOP=1 -q <<SQL >/dev/null
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lvp_accounts') THEN CREATE ROLE lvp_accounts LOGIN PASSWORD '$APW';
  ELSE ALTER ROLE lvp_accounts PASSWORD '$APW'; END IF;
END \$\$;
SQL
docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='lvp_accounts'" </dev/null | grep -q 1 \
  || docker compose -p lvp-apps exec -T postgres-apps psql -U postgres -c "CREATE DATABASE lvp_accounts OWNER lvp_accounts" </dev/null >/dev/null
echo "  CSDL lvp_accounts sẵn sàng"
echo "  CSDL lighting_survey sẵn sàng"

echo "== image ls-api"
docker build -q -f "$A/server/Dockerfile" --build-arg REVISION="$SHA" -t "lvp/ls-api:$SHA" -t lvp/ls-api:current "$A" >/dev/null
echo "  lvp/ls-api:$SHA"

echo "== compose"
ORIGINS="https://taikhoan.lavipco.com"; [ "${TAIKHOAN_TAM:-0}" = 1 ] && ORIGINS="$ORIGINS,https://khaosat.lavipco.com"
python3 - "$MODE" "$SHA" "$ORIGINS" <<'PY'
import sys, re
mode, sha, origins = sys.argv[1], sys.argv[2], sys.argv[3]
p = '/opt/lvp-apps/compose.yml'; s = open(p).read()
svc = '''  ls-api:
    <<: *hard
    image: lvp/ls-api:%s
    environment:
      TZ: Asia/Ho_Chi_Minh
      DATABASE_URL_FILE: /run/secrets/ls_database_url
      AUTH_HMAC_KEY_FILE: /run/secrets/ls_auth_hmac_key
      PASSWORD_PEPPER_FILE: /run/secrets/ls_password_pepper
      IMAGE_DIR: /data/images
      FILE_DIR: /data/files
      PUBLIC_BASE_URL: https://khaosat.lavipco.com
      PUB_KEYS: 2PACX-1vRjBdN5epr38kL2jLituPUC4wJO_Ohr_AsFpzaZh6Azxxs_gkzGT5s3JiZ1uFkNQFP5epR2U_wYT6wT=1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4,2PACX-1vRzNnhFDaoZgyX-jqCUuVkq0NsdqasekQd53CoaI3racianUs--NgA1ZWjkz1wKRoFrhmUuOaO2_7xA=1u1KIDPX5INt-9bI6EDK-K6VKSCJAoey7drElKW3rLS0
      SCHEDULER: "%s"
      AUTH_MODE: "on"
      GAS_LOG: "1"
      SHEET_SYNC_KEY_FILE: /run/secrets/ls_sheet_sync_key
      ACCOUNTS_DATABASE_URL_FILE: /run/secrets/ls_accounts_database_url   # tab TaiKhoan = CSDL lvp_accounts
      ACCOUNTS_META_KEY_FILE: /run/secrets/ls_accounts_meta_key
    secrets: [ls_database_url, ls_auth_hmac_key, ls_password_pepper, ls_sheet_sync_key, ls_accounts_database_url, ls_accounts_meta_key]
    volumes: ["ls_images:/data/images", "ls_files:/data/files"]
    tmpfs: [/tmp]
    networks: [apps]                # KHÔNG egress: ls-api không gọi Google/Internet (GitHub, SMTP: ghi sổ, chưa mở)
    depends_on: [postgres-apps]
    mem_limit: 768m
    cpus: 1.0
    read_only: true
    cap_drop: [ALL]
  sheet-import:
    <<: *hard
    image: lvp/ls-api:%s
    profiles: ["job"]               # không chạy thường trực — systemd timer lvp-apps-sheet-import gọi mỗi 5 phút
    restart: "no"
    command: ["node", "tools/sheet-sync.js"]
    environment:
      TZ: Asia/Ho_Chi_Minh
      LS_API_URL: http://ls-api:3000
      SHEET_SYNC_KEY_FILE: /run/secrets/ls_sheet_sync_key
      DATABASE_URL_FILE: /run/secrets/ls_database_url
      IMAGE_DIR: /data/images
      PUB_KEYS: 2PACX-1vRjBdN5epr38kL2jLituPUC4wJO_Ohr_AsFpzaZh6Azxxs_gkzGT5s3JiZ1uFkNQFP5epR2U_wYT6wT=1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4
    secrets: [ls_sheet_sync_key, ls_database_url]
    volumes: ["ls_images:/data/images"]
    tmpfs: [/tmp]
    networks: [apps, egress]        # egress: chỉ để đọc Sheet công bố + tải ảnh Drive của dòng mới
    depends_on: [ls-api]
    mem_limit: 384m
    cpus: 0.5
    read_only: true
    cap_drop: [ALL]
  accounts-admin:
    <<: *hard
    image: lvp/ls-api:%s
    command: ["node", "accounts-admin/main.js"]
    environment:
      TZ: Asia/Ho_Chi_Minh
      PORT: "3100"
      ACCOUNTS_DATABASE_URL_FILE: /run/secrets/ls_accounts_database_url
      PASSWORD_PEPPER_FILE: /run/secrets/ls_password_pepper
      ACCOUNTS_META_KEY_FILE: /run/secrets/ls_accounts_meta_key   # chỉ đọc danh mục — không giữ khoá job sheet-import
      ACC_TOKEN_SECRET_FILE: /run/secrets/acc_token_secret
      ACC_APP_KEYS_DIR: /run/acc-apps
      INTERNAL_PORT: "3101"                                      # API đăng nhập nội bộ — chỉ mạng apps, Caddy KHÔNG chuyển tiếp
      LS_API_URL: http://ls-api:3000
      ALLOWED_ORIGINS: "%s"
      PUBLIC_URL: https://taikhoan.lavipco.com
      MAILER_URL: http://acc-mailer:3102                         # gửi mail qua acc-mailer — accounts-admin vẫn KHÔNG ra Internet
      ACC_MAILER_KEY_FILE: /run/secrets/acc_mailer_key
    secrets: [ls_accounts_database_url, ls_password_pepper, ls_accounts_meta_key, acc_token_secret, acc_mailer_key]
    volumes: ["./secrets/acc_apps:/run/acc-apps:ro"]
    tmpfs: [/tmp]
    networks: [apps]                # KHÔNG egress
    depends_on: [postgres-apps]
    mem_limit: 256m
    cpus: 0.5
    read_only: true
    cap_drop: [ALL]
    healthcheck: { test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3100/healthz"], interval: 30s }
  acc-mailer:
    <<: *hard
    image: lvp/ls-api:%s
    command: ["node", "accounts/mailer.js"]   # chỉ thư "đặt lại mật khẩu"; KHÔNG có quyền CSDL
    environment:
      TZ: Asia/Ho_Chi_Minh
      PORT: "3102"
      PUBLIC_URL: https://taikhoan.lavipco.com
      ACC_MAILER_KEY_FILE: /run/secrets/acc_mailer_key
      SMTP_USER_FILE: /run/secrets/acc_smtp_user
      SMTP_APP_PASSWORD_FILE: /run/secrets/acc_smtp_app_password
    secrets: [acc_mailer_key, acc_smtp_user, acc_smtp_app_password]
    tmpfs: [/tmp]
    networks: [apps, egress]        # egress: chỉ để tới smtp.gmail.com:465 (LVP-EGRESS chặn LAN/CSTM)
    mem_limit: 128m
    cpus: 0.25
    read_only: true
    cap_drop: [ALL]
    healthcheck: { test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3102/healthz"], interval: 60s }
''' % (sha, 'on' if mode == 'prod' else 'off', sha, sha, origins, sha)
# ghim image theo digest (mục 10) — đổi digest = sửa có chủ đích
PIN = {'caddy:2': 'caddy:2@sha256:ba5419d52b77fc3e52d78418342ed27f009d9d36dbae790d12a5dfbbde1b4ab7',
       'postgres:16-alpine': 'postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93'}
for k, v in PIN.items(): s = re.sub(r'image: ' + re.escape(k) + r'(@sha256:[0-9a-f]+)?\n', 'image: ' + v + '\n', s)
s = re.sub(r'  ls-api:\n(?:    .*\n|      .*\n)+', '', s)                       # thay khối cũ nếu có
s = re.sub(r'  sheet-import:\n(?:    .*\n|      .*\n)+', '', s)
s = re.sub(r'  accounts-admin:\n(?:    .*\n|      .*\n)+', '', s)
s = re.sub(r'  acc-mailer:\n(?:    .*\n|      .*\n)+', '', s)
s = s.replace('\nsecrets:\n', '\n' + svc + 'secrets:\n', 1)
for name in ['ls_database_url', 'ls_auth_hmac_key', 'ls_password_pepper', 'ls_sheet_sync_key', 'ls_accounts_database_url', 'ls_accounts_meta_key', 'acc_token_secret', 'acc_mailer_key', 'acc_smtp_user', 'acc_smtp_app_password']:
    if name + ':' not in s.split('\nsecrets:\n', 1)[1]:
        s = s.replace('\nsecrets:\n', '\nsecrets:\n  %s: { file: ./secrets/%s }\n' % (name, name), 1)
if 'lvp-egress' not in s:
    s = s.replace('  egress: {}', '  egress: { driver_opts: { com.docker.network.bridge.name: lvp-egress } }', 1)
if 'ls_images: {}' not in s:
    s = s.replace('pg_apps: {} }', 'pg_apps: {}, ls_images: {}, ls_files: {} }', 1)
if '"ls_images:/srv/img:ro"' not in s:
    s = s.replace('"caddy_config:/config"]', '"caddy_config:/config", "ls_images:/srv/img:ro"]', 1)
open(p, 'w').write(s)
PY
docker compose -p lvp-apps config -q && echo "  compose OK"
for v in ls_images ls_files; do docker volume create "lvp-apps_$v" >/dev/null; done
docker run --rm -v lvp-apps_ls_images:/a -v lvp-apps_ls_files:/b alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e chown 1000:1000 /a /b   # ls-api chạy user node (1000)

echo "== script vận hành"
install -m 755 "$A/server/deploy/backup.sh" "$B/scripts/backup.sh"
install -m 755 "$A/server/deploy/restore-test.sh" "$B/scripts/restore-test.sh"
install -m 755 "$A/server/deploy/rollback-khaosat.sh" "$B/scripts/rollback-khaosat.sh"
sudo install -m 755 "$A/server/deploy/egress-fw.sh" /usr/local/sbin/lvp-apps-egress-fw.sh && sudo /usr/local/sbin/lvp-apps-egress-fw.sh
if [ "$MODE" = parallel ]; then   # job nhập bổ sung Sheet → máy chủ mỗi 5 phút
  sudo install -m 644 "$A/server/deploy/lvp-apps-sheet-import.service" "$A/server/deploy/lvp-apps-sheet-import.timer" /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now lvp-apps-sheet-import.timer >/dev/null && echo "  timer sheet-import: $(systemctl is-active lvp-apps-sheet-import.timer)"
fi

echo "== giao diện"
bash "$A/server/deploy/build-frontend.sh" "$A" "$B/site/khaosat" "$MODE"

echo "== Caddy"
python3 - <<'PY'
import re
p = '/opt/lvp-apps/caddy/Caddyfile'; s = open(p).read()
blk = '''https://khaosat.lavipco.com:8443 {
	import chi_tls_alpn
	request_body {
		max_size 60MB
	}
	encode zstd gzip
	handle /api/* {
		reverse_proxy ls-api:3000
	}
%TAM%	handle_path /img/* {
		root * /srv/img
		header Cache-Control "public, max-age=2592000"
		file_server
	}
	handle {
		root * /srv/site/khaosat
		@html path / /index.html *.html /sw.js
		header @html Cache-Control "no-cache"
		try_files {path} /index.html
		file_server
	}
}
'''
import os, socket
# app quản trị tài khoản: đường dẫn TẠM trên khaosat chỉ khi TAIKHOAN_TAM=1 (kiểm thử khi chưa có DNS taikhoan)
tam = '\thandle_path /__taikhoan/* {\n\t\treverse_proxy accounts-admin:3100\n\t}\n' if os.environ.get('TAIKHOAN_TAM') == '1' else ''
blk = blk.replace('%TAM%', tam)
s = re.sub(r'https://khaosat\.lavipco\.com:8443 \{.*?\n\}\n', blk, s, flags=re.S)
# taikhoan.lavipco.com: chỉ thêm khối khi bản ghi DNS đã trỏ về VPS (không có DNS thì Caddy xin chứng chỉ thất bại lặp lại)
try: dns_ok = socket.gethostbyname('taikhoan.lavipco.com') == '162.4.176.62'
except Exception: dns_ok = False
tk = '''https://taikhoan.lavipco.com:8443 {
	import chi_tls_alpn
	encode zstd gzip
	reverse_proxy accounts-admin:3100
}
'''
s = re.sub(r'https://taikhoan\.lavipco\.com:8443 \{.*?\n\}\n', '', s, flags=re.S)
if dns_ok: s = s.rstrip('\n') + '\n\n' + tk
print('  taikhoan.lavipco.com:', 'có khối Caddy' if dns_ok else 'CHƯA có DNS → chưa thêm khối', '| đường tạm /__taikhoan/:', 'BẬT' if tam else 'tắt')
open(p, 'w').write(s)
PY
docker run --rm -v "$B/caddy:/etc/caddy:ro" "$(grep -oE 'caddy:2@sha256:[0-9a-f]{64}' $B/compose.yml | head -1)" caddy validate --config /etc/caddy/Caddyfile 2>&1 | tail -1

echo "== khởi động"
# ⚠ Khu /opt/lvp-apps dùng chung (chamcong, kehoach… khai ở compose.<app>.yml riêng): KHÔNG --remove-orphans,
#   KHÔNG "up" không chỉ định service — sẽ gỡ/khởi động lại container app khác (sự cố 28/12/2026). Xem SONG-SONG.md.
docker compose -p lvp-apps up -d --no-recreate postgres-apps 2>&1 | grep -v -E 'Running|Pulling' || true   # CSDL dùng chung: chỉ bật nếu đang tắt, không tạo lại
docker compose -p lvp-apps up -d --no-deps ls-api accounts-admin acc-mailer caddy 2>&1 | grep -v -E 'Running|Pulling' || true
sleep 6
docker compose -p lvp-apps exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null 2>&1 | tail -1
docker compose -p lvp-apps ps --format '{{.Service}} {{.Status}}'
