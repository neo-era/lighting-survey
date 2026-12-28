# Khôi phục mật khẩu tài khoản LAVIPCO (taikhoan.lavipco.com) — lệnh DỰ PHÒNG khi không dùng được "Quên mật khẩu?"
# (chưa có email / chưa cấu hình gửi mail / quản trị viên duy nhất quên mật khẩu).
# Chạy trên máy Office-JD: chuột phải → Run with PowerShell  (hoặc: powershell -ExecutionPolicy Bypass -File khoi-phuc-mat-khau.ps1)
# Việc làm: ssh lên cstm-srv1 → đặt mật khẩu TẠM ngẫu nhiên (buộc đổi khi đăng nhập, đăng xuất mọi app, mở khoá đếm sai, ghi nhật ký)
# → chép tệp mật khẩu về CÙNG thư mục này (mat-khau-tam-<tên>.txt) → xoá bản trên máy chủ → mở bằng Notepad.
# Mật khẩu không hiện trên màn hình. XOÁ tệp mat-khau-tam-*.txt sau khi đã đăng nhập & đổi mật khẩu.
$ErrorActionPreference = 'Stop'
$Key = Join-Path $env:USERPROFILE '.ssh\cstm_edge_ed25519'
$Srv = 'lvpadmin@192.168.1.143'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path

$ten = (Read-Host 'Tên đăng nhập cần đặt lại mật khẩu').Trim()
if ($ten -notmatch '^[A-Za-z0-9._-]{2,40}$') { Write-Host 'Tên đăng nhập không hợp lệ (chữ không dấu, số, . _ -).' -ForegroundColor Red; Read-Host 'Enter để đóng'; exit 2 }
$mk = ''
if ((Read-Host 'Nếu tài khoản đang bị KHOÁ thì mở khoá luôn? (c/k, mặc định k)') -match '^[cCyY]') { $mk = '--mo-khoa' }
$ok = Read-Host "Đặt mật khẩu tạm mới cho '$ten'? Người này sẽ bị đăng xuất khỏi mọi app. Gõ CO để tiếp tục"
if ($ok -ne 'CO') { Write-Host 'Đã huỷ, không đổi gì.'; Read-Host 'Enter để đóng'; exit 0 }

$id = [guid]::NewGuid().ToString('N').Substring(0, 12)
$rHelper = "/tmp/lvp-khoi-phuc-$id.sh"; $rOut = "/tmp/lvp-mk-$id.txt"
$local = Join-Path $Dir "mat-khau-tam-$ten.txt"
$helper = @'
#!/usr/bin/env bash
set -euo pipefail
ten="$1"; mk="${2:-}"; out="$3"
[[ "$ten" =~ ^[A-Za-z0-9._-]{2,40}$ ]] || { echo "Tên không hợp lệ" >&2; exit 2; }
umask 077
cd /opt/lvp-apps
docker compose -p lvp-apps exec -T accounts-admin sh -c 'f=/tmp/mk-$$.txt; node tools/accounts-reset.js --user "$1" --out "$f" $2 >&2 || exit 1; cat "$f"; rm -f "$f"' sh "$ten" "$mk" > "$out" </dev/null
'@
$tmp = Join-Path $env:TEMP "lvp-khoi-phuc-$id.sh"
[IO.File]::WriteAllText($tmp, ($helper -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding $false))
try {
  & scp -q -i $Key $tmp "${Srv}:$rHelper"; if ($LASTEXITCODE) { throw 'Không chép được lên máy chủ (scp).' }
  & ssh -i $Key $Srv "bash $rHelper '$ten' '$mk' $rOut"; if ($LASTEXITCODE) { throw 'Lệnh đặt lại trên máy chủ báo lỗi (xem dòng phía trên).' }
  & scp -q -i $Key "${Srv}:$rOut" $local; if ($LASTEXITCODE) { throw 'Không chép được tệp mật khẩu về máy.' }
  Write-Host "Xong. Mật khẩu tạm ở tệp: $local" -ForegroundColor Green
  Write-Host 'Đăng nhập bằng mật khẩu tạm → đặt mật khẩu mới ngay → XOÁ tệp này.' -ForegroundColor Yellow
  Start-Process notepad.exe $local
} catch {
  Write-Host ("LỖI: " + $_.Exception.Message) -ForegroundColor Red
} finally {
  & ssh -i $Key $Srv "rm -f $rHelper $rOut" 2>$null
  Remove-Item $tmp -ErrorAction SilentlyContinue
}
Read-Host 'Enter để đóng'
