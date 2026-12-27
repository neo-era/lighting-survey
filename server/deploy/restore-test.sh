#!/usr/bin/env bash
# Chứng minh sao lưu khôi phục được: sao lưu vào thư mục tạm → khôi phục CSDL vào DB tạm + giải nén ảnh
# → so số hàng / số ảnh với bản đang chạy → DỌN SẠCH (DB tạm + thư mục tạm). Không đụng dữ liệu thật.
set -euo pipefail
cd /opt/lvp-apps
P=lvp-apps; DB=lighting_survey; TMPDB=ls_restore_test
T=$(mktemp -d /tmp/lvp-restore.XXXX)
cleanup() { docker compose -p $P exec -T postgres-apps psql -U postgres -qc "DROP DATABASE IF EXISTS $TMPDB" </dev/null >/dev/null 2>&1 || true; rm -rf "$T"; }
trap cleanup EXIT
psql_() { docker compose -p $P exec -T postgres-apps psql -U postgres -Atc "$2" "$1" </dev/null; }
# --from DIR: kiểm 1 bản sao CÓ SẴN (vd bản NAS đêm qua), không tạo bản mới
if [ "${1:-}" = "--from" ]; then D="${2:?thiếu thư mục bản sao}/"; echo "bản sao: $D"
else bash /opt/lvp-apps/scripts/backup.sh --test-dir "$T" | tail -1; D=$(ls -d "$T"/*/ | head -1); fi
( cd "$D" && sha256sum -c --quiet SHA256SUMS ) && echo "checksum: khớp"
docker compose -p $P exec -T postgres-apps psql -U postgres -qc "DROP DATABASE IF EXISTS $TMPDB" -c "CREATE DATABASE $TMPDB" </dev/null
docker compose -p $P exec -T postgres-apps pg_restore -U postgres -d $TMPDB --no-owner < "$D/$DB.dump"
live=$(psql_ $DB "select count(*) from ws_rows")
rest=$(psql_ $TMPDB "select count(*) from ws_rows")
liveh=$(psql_ $DB "select md5(string_agg(book_id||gid||r||vals::text, '' order by book_id,gid,r)) from ws_rows")
resth=$(psql_ $TMPDB "select md5(string_agg(book_id||gid||r||vals::text, '' order by book_id,gid,r)) from ws_rows")
# so với bản NAS: CSDL đang chạy có thể đã có thêm dòng sau giờ sao lưu → chỉ yêu cầu khớp khi kiểm bản vừa tạo
[ "${1:-}" = "--from" ] && { echo "ws_rows: đang chạy=$live khôi phục=$rest (bản cũ hơn: chỉ cần khôi phục ≈ đang chạy)"; FROM=1; } || FROM=0
echo "ws_rows: đang chạy=$live khôi phục=$rest  md5 $([ "$liveh" = "$resth" ] && echo khớp || echo LỆCH)"
mkdir -p "$T/img"; tar xzf "$D/ls_images.tgz" -C "$T/img"
li=$(docker run --rm -v ${P}_ls_images:/d:ro alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c 'find /d -type f | wc -l')
ri=$(find "$T/img" -type f | wc -l)
echo "ảnh: đang chạy=$li khôi phục=$ri"
if [ $FROM = 1 ]; then
  [ "$rest" -gt 0 ] && [ "$ri" -gt 0 ] && [ "$rest" -le "$live" ] && [ "$ri" -le "$li" ] && echo "KHÔI PHỤC (bản có sẵn): ĐẠT" || { echo "KHÔI PHỤC: TRƯỢT"; exit 1; }
else
  [ "$live" = "$rest" ] && [ "$liveh" = "$resth" ] && [ "$li" = "$ri" ] && echo "KHÔI PHỤC: ĐẠT" || { echo "KHÔI PHỤC: TRƯỢT"; exit 1; }
fi
