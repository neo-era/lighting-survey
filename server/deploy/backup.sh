#!/usr/bin/env bash
# Sao lưu khu app lvp-apps: CSDL (pg_dump từng DB), ảnh + file (volume ls_images, ls_files), chứng chỉ Caddy, cấu hình.
#   backup.sh                  → ghi vào NAS /srv/cstm-backup (TỪ CHỐI nếu NAS chưa gắn)
#   backup.sh --test-dir DIR   → chế độ thử: ghi vào thư mục cục bộ DIR (để kiểm khôi phục), không xoá bản cũ
#
# Báo TRƯỢT thật (lỗi thật 28/12 07:49: Input/output error trên NAS khi đọc/ghi ls_images.tgz):
#   - mọi bước kiểm mã thoát (set -euo pipefail + trap EXIT); danh sách DB lấy riêng, không nuốt lỗi trong `for $(…)`
#   - mỗi .dump kiểm bằng pg_restore -l; ghi xong → sync → `sha256sum -c SHA256SUMS` ngay trong thư mục đích
#     + đọc lại từng tệp KHÔNG qua bộ đệm (O_DIRECT, khi đích là NFS) so với SHA256SUMS
#   - mọi tệp mong đợi phải có mặt, không rỗng, và có đúng 1 dòng trong SHA256SUMS
#   - lỗi → in "TRƯỢT ở bước: …", đổi tên thư mục thành <ngày>_LOI, thoát mã ≠ 0 (systemd báo failed);
#     KHÔNG xoá bản cũ nào khi lỗi. Xoá bản > 30 ngày chỉ khi bản này ĐẠT, chỉ thư mục tên YYYY-MM-DD_HHMM
#     (không đụng *_LOI, chamcong/, …).
set -euo pipefail
umask 077   # bản sao chứa băm mật khẩu + bí mật: chỉ chủ (lvpadmin) đọc
cd "${LVP_BASE:-/opt/lvp-apps}"
P=lvp-apps
ALPINE=alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
NAS=${LVP_BACKUP_NAS:-/srv/cstm-backup}
if [ "${1:-}" = "--test-dir" ]; then
  ROOT="${2:?thiếu thư mục}"; TEST=1; mkdir -p "$ROOT"
else
  ROOT=$NAS/lvp-apps; TEST=0
  mountpoint -q "$NAS" || { echo "NAS chua gan $NAS — KHONG sao luu" >&2; exit 3; }
fi

STEP="khởi tạo"; D=""
fail() {   # $1 = mã thoát
  local rc=${1:-1}; trap - EXIT
  echo "SAO LƯU TRƯỢT ở bước: $STEP (mã $rc)" >&2
  if [ -n "$D" ] && [ -d "$D" ]; then
    chmod 600 "$D"/* 2>/dev/null || true; chmod 700 "$D" 2>/dev/null || true   # bản dở cũng chứa bí mật
    local L="${D}_LOI" n=1
    while [ -e "$L" ]; do L="${D}_LOI$n"; n=$((n+1)); done
    if mv "$D" "$L"; then echo "bản lỗi để lại (KHÔNG dùng để khôi phục): $L" >&2
    else echo "không đổi tên được $D → $L — bản này LỖI, KHÔNG dùng" >&2; fi
  fi
  echo "TRƯỢT ${D:-$ROOT}"
  exit "$rc"
}
trap 'rc=$?; [ $rc = 0 ] || fail $rc' EXIT   # set -e dừng ở lỗi đầu tiên → EXIT → fail
die() { echo "LỖI: $*" >&2; exit 1; }

STEP="tạo thư mục"
D=$ROOT/$(date +%F_%H%M)
[ -e "$D" ] && D=$ROOT/$(date +%F_%H%M%S)
mkdir "$D"; chmod 700 "$D"
EXPECT=()

STEP="liệt kê CSDL"
DBS=$(docker compose -p $P exec -T postgres-apps psql -U postgres -Atc "select datname from pg_database where not datistemplate and datname<>'postgres' order by 1" </dev/null)
[ -n "$DBS" ] || die "không lấy được danh sách CSDL"
grep -qx lighting_survey <<<"$DBS" || die "thiếu CSDL lighting_survey trong danh sách"
for db in $DBS; do
  STEP="pg_dump $db"
  docker compose -p $P exec -T postgres-apps pg_dump -U postgres -Fc "$db" </dev/null > "$D/$db.dump"
  STEP="kiểm $db.dump (pg_restore -l)"
  docker compose -p $P exec -T postgres-apps pg_restore -l < "$D/$db.dump" >/dev/null
  EXPECT+=("$db.dump")
done

# ls_files: KHÔNG đóng gói sensitive-json (tab nhạy cảm tạm lúc cắt chuyển) và _rollback.
# Chạy dưới User=lvpadmin (timer) — không cần sudo: đọc volume + secrets (uid 70/0, 600) qua container root,
# rồi trả quyền sở hữu tệp ra cho người chạy để sha256sum / khôi phục đọc được.
ME="$(id -u):$(id -g)"
for v in caddy_data ls_images ls_files; do
  STEP="kiểm volume $v"
  docker volume inspect ${P}_$v >/dev/null 2>&1 || { echo "bỏ qua volume $v (chưa có)"; continue; }
  STEP="tar $v.tgz"
  docker run --rm -v ${P}_$v:/d:ro -v "$D":/o $ALPINE sh -c "set -e; tar czf /o/$v.tgz --exclude=./sensitive-json --exclude=./_rollback -C /d . && chown $ME /o/$v.tgz"
  EXPECT+=("$v.tgz")
done
STEP="tar secrets.tgz"
docker run --rm -v "$PWD":/s:ro -v "$D":/o $ALPINE sh -c "set -e; tar czf /o/secrets.tgz -C /s secrets caddy compose.yml && chown $ME /o/secrets.tgz && chmod 600 /o/secrets.tgz"
EXPECT+=("secrets.tgz")

STEP="sha256sum (lập SHA256SUMS)"
( cd "$D" && sha256sum -- "${EXPECT[@]}" > SHA256SUMS )
STEP="đặt quyền"
# NAS có ACL kế thừa (bỏ qua umask) → ép quyền: chỉ chủ đọc/ghi
chmod 600 "$D"/*; chmod 700 "$D"
if command -v setfacl >/dev/null; then setfacl -b "$D" "$D"/* 2>/dev/null || true; fi
STEP="sync xuống đích"
sync -f "$D/SHA256SUMS" 2>/dev/null || sync

STEP="kiểm đủ tệp"
for f in "${EXPECT[@]}"; do
  [ -s "$D/$f" ] || die "thiếu hoặc rỗng: $f"
  [ "$(awk -v f="$f" '{n=$2; sub(/^\*/,"",n)} n==f{c++} END{print c+0}' "$D/SHA256SUMS")" = 1 ] || die "SHA256SUMS không có đúng 1 dòng cho $f"
done
[ "$(wc -l < "$D/SHA256SUMS")" = "${#EXPECT[@]}" ] || die "SHA256SUMS có dòng thừa"
STEP="sha256sum -c SHA256SUMS trên đích"
( cd "$D" && sha256sum -c --quiet --strict SHA256SUMS )
if [ "$(stat -f -c %T "$D")" = nfs ]; then
  STEP="đọc lại không qua bộ đệm (O_DIRECT) từ NAS"
  while read -r h f; do f=${f#\*}
    got=$(dd if="$D/$f" iflag=direct bs=1M status=none | sha256sum | cut -d' ' -f1)
    [ "$got" = "$h" ] || die "đọc lại từ NAS lệch băm: $f"
  done < "$D/SHA256SUMS"
fi

if [ $TEST = 0 ]; then
  STEP="xoá bản > 30 ngày (chỉ bản ĐẠT)"
  find "$ROOT" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
       -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4,6}' -mtime +30 -exec rm -rf {} +
fi
trap - EXIT
echo "OK $D (${#EXPECT[@]} tệp, sha256 khớp)"
