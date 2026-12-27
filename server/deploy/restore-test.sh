#!/usr/bin/env bash
# Chứng minh sao lưu khôi phục được: sao lưu vào thư mục tạm → khôi phục CSDL vào DB tạm + giải nén ảnh
# → so số hàng / số ảnh với bản đang chạy → DỌN SẠCH (DB tạm + thư mục tạm). Không đụng dữ liệu thật.
set -euo pipefail
cd /opt/lvp-apps
P=lvp-apps; DB=lighting_survey; TMPDB=ls_restore_test; ADB=lvp_accounts; ATMP=lvp_accounts_restore_test
T=$(mktemp -d /tmp/lvp-restore.XXXX)
cleanup() { for x in $TMPDB $ATMP; do docker compose -p $P exec -T postgres-apps psql -U postgres -qc "DROP DATABASE IF EXISTS $x" </dev/null >/dev/null 2>&1 || true; done; rm -rf "$T"; }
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
# CSDL tài khoản dùng chung (nếu có trong bản sao)
AOK=1
if [ -f "$D/$ADB.dump" ]; then
  docker compose -p $P exec -T postgres-apps psql -U postgres -qc "DROP DATABASE IF EXISTS $ATMP" -c "CREATE DATABASE $ATMP" </dev/null
  docker compose -p $P exec -T postgres-apps pg_restore -U postgres -d $ATMP --no-owner < "$D/$ADB.dump"
  aq="select (select count(*) from nguoi_dung)||'/'||(select count(*) from quyen_ung_dung)||'/'||(select count(*) from nhat_ky)"
  ah="select md5(coalesce(string_agg(id::text||ten_dang_nhap||mat_khau_bam||trang_thai||phien_ban, '' order by id),''))||md5(coalesce((select string_agg(nguoi_dung_id::text||ung_dung||vai_tro||vung||nhom, '' order by nguoi_dung_id,ung_dung) from quyen_ung_dung),'')) from nguoi_dung"
  al=$(psql_ $ADB "$aq"); ar=$(psql_ $ATMP "$aq"); alh=$(psql_ $ADB "$ah"); arh=$(psql_ $ATMP "$ah")
  echo "tài khoản (người dùng/quyền/nhật ký): đang chạy=$al khôi phục=$ar  md5 $([ "$alh" = "$arh" ] && echo khớp || echo LỆCH)"
  an=$(echo "$ar" | cut -d/ -f1)
  if [ "${1:-}" = "--from" ]; then [ "$an" -gt 0 ] || AOK=0; else [ "$alh" = "$arh" ] || AOK=0; fi
elif docker compose -p $P exec -T postgres-apps psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$ADB'" </dev/null | grep -q 1; then
  echo "THIẾU $ADB.dump trong bản sao"; AOK=0
fi
mkdir -p "$T/img"; tar xzf "$D/ls_images.tgz" -C "$T/img"
li=$(docker run --rm -v ${P}_ls_images:/d:ro alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c 'find /d -type f | wc -l')
ri=$(find "$T/img" -type f | wc -l)
echo "ảnh: đang chạy=$li khôi phục=$ri"
if [ $FROM = 1 ]; then
  [ "$AOK" = 1 ] && [ "$rest" -gt 0 ] && [ "$ri" -gt 0 ] && [ "$rest" -le "$live" ] && [ "$ri" -le "$li" ] && echo "KHÔI PHỤC (bản có sẵn): ĐẠT" || { echo "KHÔI PHỤC: TRƯỢT"; exit 1; }
else
  [ "$AOK" = 1 ] && [ "$live" = "$rest" ] && [ "$liveh" = "$resth" ] && [ "$li" = "$ri" ] && echo "KHÔI PHỤC: ĐẠT" || { echo "KHÔI PHỤC: TRƯỢT"; exit 1; }
fi
