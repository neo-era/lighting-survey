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
echo "  CSDL lighting_survey sẵn sàng"

echo "== image ls-api"
docker build -q -f "$A/server/Dockerfile" --build-arg REVISION="$SHA" -t "lvp/ls-api:$SHA" -t lvp/ls-api:current "$A" >/dev/null
echo "  lvp/ls-api:$SHA"

echo "== compose"
python3 - "$MODE" "$SHA" <<'PY'
import sys, re
mode, sha = sys.argv[1], sys.argv[2]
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
    secrets: [ls_database_url, ls_auth_hmac_key, ls_password_pepper, ls_sheet_sync_key]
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
''' % (sha, 'on' if mode == 'prod' else 'off', sha)
# ghim image theo digest (mục 10) — đổi digest = sửa có chủ đích
PIN = {'caddy:2': 'caddy:2@sha256:ba5419d52b77fc3e52d78418342ed27f009d9d36dbae790d12a5dfbbde1b4ab7',
       'postgres:16-alpine': 'postgres:16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93'}
for k, v in PIN.items(): s = re.sub(r'image: ' + re.escape(k) + r'(@sha256:[0-9a-f]+)?\n', 'image: ' + v + '\n', s)
s = re.sub(r'  ls-api:\n(?:    .*\n|      .*\n)+', '', s)                       # thay khối cũ nếu có
s = re.sub(r'  sheet-import:\n(?:    .*\n|      .*\n)+', '', s)
s = s.replace('\nsecrets:\n', '\n' + svc + 'secrets:\n', 1)
for name in ['ls_database_url', 'ls_auth_hmac_key', 'ls_password_pepper', 'ls_sheet_sync_key']:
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
	handle_path /img/* {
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
s = re.sub(r'https://khaosat\.lavipco\.com:8443 \{.*?\n\}\n', blk, s, flags=re.S)
open(p, 'w').write(s)
PY
docker run --rm -v "$B/caddy:/etc/caddy:ro" "$(grep -oE 'caddy:2@sha256:[0-9a-f]{64}' $B/compose.yml | head -1)" caddy validate --config /etc/caddy/Caddyfile 2>&1 | tail -1

echo "== khởi động"
docker compose -p lvp-apps up -d --remove-orphans 2>&1 | grep -v -E 'Running|Pulling' || true
sleep 6
docker compose -p lvp-apps exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null 2>&1 | tail -1
docker compose -p lvp-apps ps --format '{{.Service}} {{.Status}}'
