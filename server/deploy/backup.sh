#!/usr/bin/env bash
# Sao lưu khu app lvp-apps: CSDL (pg_dump từng DB), ảnh + file (volume ls_images, ls_files), chứng chỉ Caddy, cấu hình.
#   backup.sh                  → ghi vào NAS /srv/cstm-backup (TỪ CHỐI nếu NAS chưa gắn)
#   backup.sh --test-dir DIR   → chế độ thử: ghi vào thư mục cục bộ DIR (để kiểm khôi phục), không xoá bản cũ
set -euo pipefail
cd /opt/lvp-apps
P=lvp-apps
if [ "${1:-}" = "--test-dir" ]; then
  ROOT="${2:?thiếu thư mục}"; TEST=1; mkdir -p "$ROOT"
else
  ROOT=/srv/cstm-backup/lvp-apps; TEST=0
  mountpoint -q /srv/cstm-backup || { echo "NAS chua gan /srv/cstm-backup — KHONG sao luu" >&2; exit 3; }
fi
D=$ROOT/$(date +%F_%H%M); mkdir -p "$D"
for db in $(docker compose -p $P exec -T postgres-apps psql -U postgres -Atc "select datname from pg_database where not datistemplate and datname<>'postgres'" </dev/null); do
  docker compose -p $P exec -T postgres-apps pg_dump -U postgres -Fc "$db" </dev/null > "$D/$db.dump"
done
for v in caddy_data ls_images ls_files; do
  docker volume inspect ${P}_$v >/dev/null 2>&1 || { echo "bỏ qua volume $v (chưa có)"; continue; }
  docker run --rm -v ${P}_$v:/d:ro -v "$D":/o alpine tar czf /o/$v.tgz -C /d .
done
tar czf "$D/secrets.tgz" secrets caddy compose.yml
chmod 600 "$D/secrets.tgz"
( cd "$D" && sha256sum * > SHA256SUMS )
[ $TEST = 0 ] && find "$ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +30 -exec rm -rf {} +
echo "OK $D"
