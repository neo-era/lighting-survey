#!/usr/bin/env bash
# ĐƯỜNG LÙI khaosat.lavipco.com → bản cũ GitHub Pages (Apps Script + Sheet).
#   rollback-khaosat.sh                      : làm thật cho khaosat (CẦN anh Lâm duyệt)
#   rollback-khaosat.sh --site ADDR --no-export : chỉ đổi khối Caddy ADDR (dùng để đo trên khối thử)
#   rollback-khaosat.sh --undo [--site ADDR] : trả khối Caddy về như trước lần lùi gần nhất
# Bước 1 (≤ 5 phút): Caddy trả 302 → https://neo-era.github.io/lighting-survey{uri} (giữ ?view=&m=).
# Bước 2: xuất thay đổi kể từ mốc chuyển (/opt/lvp-apps/apps/ls-cutover-at) → /opt/lvp-apps/rollback/<giờ>/
#         để đẩy ngược về Sheet (batch_import / cập nhật từ Excel) TRƯỚC khi mở ghi lại Apps Script.
set -euo pipefail
B=/opt/lvp-apps; CF=$B/caddy/Caddyfile
SITE=khaosat.lavipco.com; EXPORT=1; UNDO=0
while [ $# -gt 0 ]; do case "$1" in --site) SITE=$2; shift 2;; --no-export) EXPORT=0; shift;; --undo) UNDO=1; shift;; *) echo "?? $1"; exit 2;; esac; done
TS=$(date +%Y%m%d-%H%M%S); t0=$(date +%s.%N); SK=${SITE//[^A-Za-z0-9.]/_}
validate_reload() {
  docker run --rm -v "$B/caddy:/etc/caddy:ro" caddy:2 caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { echo "Caddyfile LỖI — trả lại bản trước"; cp "$1" "$CF"; exit 4; }
  docker compose -p lvp-apps exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null >/dev/null
}
if [ $UNDO = 1 ]; then
  BK=$(ls -t $CF.bak-rollback-*-"$SK" 2>/dev/null | head -1); [ -n "$BK" ] || { echo "không có bản để trả"; exit 3; }
  cp "$CF" "$CF.bak-undo-$TS"; cp "$BK" "$CF"; validate_reload "$CF.bak-undo-$TS"; echo "ĐÃ TRẢ khối $SITE từ $BK"; exit 0
fi
cp "$CF" "$CF.bak-rollback-$TS-$SK"
python3 - "$CF" "$SITE" <<'PY'
import sys
p, site = sys.argv[1], sys.argv[2]
s = open(p).read()
i = s.find(site + ' {')
if i < 0: sys.exit('không thấy khối ' + site)
j = s.index('{', i); d = 0; k = j
while True:
    if s[k] == '{': d += 1
    elif s[k] == '}':
        d -= 1
        if d == 0: break
    k += 1
body = "{\n\t# ĐƯỜNG LÙI — về bản cũ GitHub Pages\n\tredir https://neo-era.github.io/lighting-survey{uri} 302\n}"
open(p, 'w').write(s[:j] + body + s[k + 1:])
PY
validate_reload "$CF.bak-rollback-$TS-$SK"
t1=$(date +%s.%N)
echo "BƯỚC 1 xong: $SITE → 302 GitHub Pages sau $(python3 -c "print(round($t1-$t0,1))") giây (bản Caddy cũ: $CF.bak-rollback-$TS-$SK)"
if [ $EXPORT = 1 ]; then
  SINCE=$(cat $B/apps/ls-cutover-at 2>/dev/null) || { echo "THIẾU mốc chuyển $B/apps/ls-cutover-at — xuất toàn bộ thay đổi"; SINCE=1970-01-01T00:00:00Z; }
  OUT=$B/rollback/$TS; mkdir -p "$OUT"
  docker compose -p lvp-apps exec -T ls-api node tools/export-changes.js --since "$SINCE" --out /data/files/_rollback/$TS </dev/null
  docker run --rm -v lvp-apps_ls_files:/d:ro -v "$OUT":/o alpine sh -c "cp -r /d/_rollback/$TS/. /o/"
  echo "BƯỚC 2 xong: thay đổi từ $SINCE → $OUT (changes.json + <tab>.upsert.csv / .delete.csv)"
  echo "Tiếp theo (tay): đẩy các file này về Sheet, kiểm số, rồi mới mở ghi lại Apps Script."
fi
