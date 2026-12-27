#!/usr/bin/env bash
# ĐƯỜNG LÙI khaosat.lavipco.com. Mặc định đang CHẠY SONG SONG: bản cũ (GitHub Pages + Sheet) vẫn chạy nguyên,
# nên quay lui CHỈ LÀ tắt khối Caddy của khaosat → 302 về link cũ (≤ 5 phút). Dữ liệu máy chủ giữ nguyên.
#   rollback-khaosat.sh                       : khaosat → 302 https://neo-era.github.io/lighting-survey{uri}
#   rollback-khaosat.sh --undo                : bật lại bản máy chủ (trả khối Caddy như trước lần lùi gần nhất)
#   rollback-khaosat.sh --site ADDR           : làm trên khối khác (đo thử)
#   rollback-khaosat.sh --export [--since ISO]: CHỈ dùng trong phương án CHUYỂN HẲN (CHUYEN-HAN-du-phong.md):
#        thêm bước xuất thay đổi kể từ tệp mốc apps/ls-cutover-at (từ chối nếu thiếu mốc).
set -euo pipefail
B=${LVP_BASE:-/opt/lvp-apps}; CF=$B/caddy/Caddyfile
SITE=https://khaosat.lavipco.com:8443; EXPORT=0; UNDO=0; SINCE_ARG=
# cùng digest với compose.yml (mục 10)
CADDY_IMG=$(grep -oE -m1 'caddy:2@sha256:[0-9a-f]{64}' $B/compose.yml || true); [ -n "$CADDY_IMG" ] || { echo "compose.yml chưa ghim digest caddy — dừng"; exit 5; }
while [ $# -gt 0 ]; do case "$1" in --site) SITE=$2; shift 2;; --no-export) EXPORT=0; shift;; --export) EXPORT=1; shift;; --undo) UNDO=1; shift;; --since) SINCE_ARG=$2; shift 2;; *) echo "?? $1"; exit 2;; esac; done
TS=$(date +%Y%m%d-%H%M%S); t0=$(date +%s.%N); SK=${SITE//[^A-Za-z0-9.]/_}
validate_reload() {
  docker run --rm -v "$B/caddy:/etc/caddy:ro" "$CADDY_IMG" caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { echo "Caddyfile LỖI — trả lại bản trước"; cp "$1" "$CF"; exit 4; }
  docker compose -p lvp-apps exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null >/dev/null
}
if [ $UNDO = 1 ]; then
  BK=$(ls -t $CF.bak-rollback-*-"$SK" 2>/dev/null | head -1); [ -n "$BK" ] || { echo "không có bản để trả"; exit 3; }
  cp "$CF" "$CF.bak-undo-$TS"; cp "$BK" "$CF"; validate_reload "$CF.bak-undo-$TS"; echo "ĐÃ TRẢ khối $SITE từ $BK"; exit 0
fi
if [ $EXPORT = 1 ]; then
  if [ -n "$SINCE_ARG" ]; then SINCE=$SINCE_ARG
  elif [ -s $B/apps/ls-cutover-at ]; then SINCE=$(cat $B/apps/ls-cutover-at)
  else echo "THIẾU tệp mốc $B/apps/ls-cutover-at — DỪNG (không xuất toàn bộ). Ghi mốc hoặc chạy lại với --since <ISO>." >&2; exit 6; fi
  date -d "$SINCE" >/dev/null 2>&1 || { echo "Mốc không hợp lệ: $SINCE" >&2; exit 6; }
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
# giữ các dòng "import …" của khối (vd chi_tls_alpn — chứng chỉ TLS-ALPN) để HTTPS vẫn chạy
imports = [l.strip() for l in s[j + 1:k].splitlines() if l.strip().startswith('import ')]
body = "{\n" + "".join("\t" + l + "\n" for l in imports) + "\t# ĐƯỜNG LÙI — về bản cũ GitHub Pages\n\tredir https://neo-era.github.io/lighting-survey{uri} 302\n}"
open(p, 'w').write(s[:j] + body + s[k + 1:])
PY
validate_reload "$CF.bak-rollback-$TS-$SK"
t1=$(date +%s.%N)
echo "BƯỚC 1 xong: $SITE → 302 GitHub Pages sau $(python3 -c "print(round($t1-$t0,1))") giây (bản Caddy cũ: $CF.bak-rollback-$TS-$SK)"
if [ $EXPORT = 1 ]; then
  OUT=$B/rollback/$TS; mkdir -p "$OUT"
  docker compose -p lvp-apps exec -T ls-api node tools/export-changes.js --since "$SINCE" --out /data/files/_rollback/$TS </dev/null
  docker run --rm -v lvp-apps_ls_files:/d:ro -v "$OUT":/o alpine@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e sh -c "cp -r /d/_rollback/$TS/. /o/"
  echo "BƯỚC 2 xong: thay đổi từ $SINCE → $OUT (changes.json + <tab>.upsert.csv / .delete.csv)"
  echo "Tiếp theo (tay): đẩy các file này về Sheet, kiểm số, rồi mới mở ghi lại Apps Script."
fi
