#!/usr/bin/env bash
# Sao lưu khu app lvp-apps: CSDL (pg_dump từng DB), ảnh + file (volume ls_images, ls_files), chứng chỉ Caddy, cấu hình.
#   backup.sh                  → ghi vào NAS /srv/cstm-backup (TỪ CHỐI nếu NAS chưa gắn)
#   backup.sh --test-dir DIR   → chế độ thử: ghi vào thư mục cục bộ DIR (để kiểm khôi phục), không xoá bản cũ
set -euo pipefail
umask 077   # bản sao chứa băm mật khẩu + bí mật: chỉ chủ (lvpadmin) đọc
cd "${LVP_BASE:-/opt/lvp-apps}"
P=lvp-apps
if [ "${1:-}" = "--test-dir" ]; then
  ROOT="${2:?thiếu thư mục}"; TEST=1; mkdir -p "$ROOT"
else
  ROOT=/srv/cstm-backup/lvp-apps; TEST=0
  mountpoint -q /srv/cstm-backup || { echo "NAS chua gan /srv/cstm-backup — KHONG sao luu" >&2; exit 3; }
fi
D=$ROOT/$(date +%F_%H%M); mkdir -p "$D"; chmod 700 "$D"
for db in $(docker compose -p $P exec -T postgres-apps psql -U postgres -Atc "select datname from pg_database where not datistemplate and datname<>'postgres'" </dev/null); do
  docker compose -p $P exec -T postgres-apps pg_dump -U postgres -Fc "$db" </dev/null > "$D/$db.dump"
done
# ls_files: KHÔNG đóng gói sensitive-json (tab nhạy cảm tạm lúc cắt chuyển) và _rollback.
# Chạy dưới User=lvpadmin (timer) — không cần sudo: đọc volume + secrets (uid 70/0, 600) qua container root,
# rồi trả quyền sở hữu tệp ra cho người chạy để sha256sum / khôi phục đọc được.
ME="$(id -u):$(id -g)"
for v in caddy_data ls_images ls_files; do
  docker volume inspect ${P}_$v >/dev/null 2>&1 || { echo "bỏ qua volume $v (chưa có)"; continue; }
  docker run --rm -v ${P}_$v:/d:ro -v "$D":/o alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c "tar czf /o/$v.tgz --exclude=./sensitive-json --exclude=./_rollback -C /d . && chown $ME /o/$v.tgz"
done
docker run --rm -v "$PWD":/s:ro -v "$D":/o alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c "tar czf /o/secrets.tgz -C /s secrets caddy compose.yml && chown $ME /o/secrets.tgz && chmod 600 /o/secrets.tgz"
( cd "$D" && sha256sum * > SHA256SUMS )
# NAS có ACL kế thừa (bỏ qua umask) → ép quyền: chỉ chủ đọc/ghi
chmod 600 "$D"/*; chmod 700 "$D"
command -v setfacl >/dev/null && setfacl -b "$D" "$D"/* 2>/dev/null || true
[ $TEST = 0 ] && find "$ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +30 -exec rm -rf {} +
echo "OK $D"
