#!/usr/bin/env bash
# Dựng giao diện cho máy chủ từ repo (KHÔNG sửa repo): build-frontend.sh <repo> <thư-mục-ra> [trial|parallel]
#   parallel (mặc định khi chạy song song): dòng nhỏ "Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ"
#   trial: băng rôn đỏ "BẢN THỬ" (chỉ dùng khi thử nghiệm, dữ liệu không thật)
set -euo pipefail
REPO=$1; OUT=$2; MODE=${3:-}
rm -rf "$OUT.tmp"; mkdir -p "$OUT.tmp"
( cd "$REPO" && git ls-files -z | grep -zv -E '^(server/|tests/|tools/|docs/|\.github/|gas-khaosat\.js$|.*\.md$)' | xargs -0 cp --parents -t "$OUT.tmp" )
cp "$REPO/server/deploy/ls-shim.js" "$REPO/server/deploy/ls-shim-end.js" "$OUT.tmp/"
F="$OUT.tmp/index.html"
grep -q "const KHAOSAT_GAS_URL = 'https://script.google.com" "$F"
sed -i "s#const KHAOSAT_GAS_URL = 'https://script.google.com[^']*'#const KHAOSAT_GAS_URL = '/api/gas'#" "$F"
sed -i '0,/<head>/s##<head>\n    <script src="ls-shim.js"></script>#' "$F"
# Service worker: /api/* luôn lấy mới (trước đây CSV/GAS ở tên miền Google nên SW bỏ qua; nay cùng tên miền
# mà rơi vào nhánh cache-first cuối → đọc CSV cũ sau khi lưu)
SW="$OUT.tmp/sw.js"
grep -q "if (url.includes('docs.google.com') || url.includes('script.google.com')) {" "$SW"
sed -i "s#if (url.includes('docs.google.com') || url.includes('script.google.com')) {#if (url.includes('docs.google.com') || url.includes('script.google.com') || new URL(url).pathname.startsWith('/api/')) {#" "$SW"
grep -q "pathname.startsWith('/api/')" "$SW"
BANNER=''
if [ "$MODE" = parallel ]; then
  BANNER='<div id="lsServerNote" style="position:fixed;left:0;right:0;bottom:0;z-index:100000;background:rgba(15,23,42,.72);color:#fff;font:500 11px system-ui;text-align:center;padding:2px 6px;pointer-events:none">Bản máy chủ — dữ liệu nhập ở đây không hiện ở bản cũ</div>'
elif [ "$MODE" = trial ]; then
  BANNER='<div id="lsTrialBanner" style="position:fixed;left:0;right:0;bottom:0;z-index:100000;background:#b91c1c;color:#fff;font:600 13px system-ui;text-align:center;padding:4px 8px;pointer-events:none">BẢN THỬ — dữ liệu không lưu thật (máy chủ LAVIPCO)</div>'
fi
python3 - "$F" "$BANNER" <<'PY'
import sys
p, banner = sys.argv[1], sys.argv[2]
s = open(p, encoding='utf-8').read()
i = s.rfind('</body>')
s = s[:i] + banner + '\n<script src="ls-shim-end.js"></script>\n' + s[i:]
open(p, 'w', encoding='utf-8').write(s)
PY
grep -q '/api/gas' "$F" && ! grep -q "script.google.com/macros" "$F"
rm -rf "$OUT.old"; [ -d "$OUT" ] && mv "$OUT" "$OUT.old"; mv "$OUT.tmp" "$OUT"
echo "giao diện: $OUT ($(cd "$REPO" && git rev-parse --short HEAD))"
