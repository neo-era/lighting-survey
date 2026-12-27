// ĐÓNG BĂNG Apps Script khi cắt chuyển — anh Lâm dán NGUYÊN đoạn thân hàm dưới vào ĐẦU doPost(e) của gas-khaosat.js
// trên Apps Script (dòng đầu tiên trong doPost, trước try), Deploy → New version (giữ URL).
//   Script Property WRITE_FROZEN = 1      → bật đóng băng (chỉ cho đọc + đăng nhập)
//   Script Property WRITE_FROZEN_KEY = …  → khoá riêng (chỉ anh biết) để đường lùi đẩy ngược full_update/delete_row
// Gỡ cờ WRITE_FROZEN thì đoạn này không làm gì (vô hại, có thể để lại).
function _freezeGuard(e) {
  var p = PropertiesService.getScriptProperties();
  if (p.getProperty('WRITE_FROZEN') !== '1') return null;
  var d = {}; try { d = JSON.parse(e.postData.contents) || {}; } catch (x) {}
  var a = String(d.action || '');
  var READ = ['ping', 'login', 'whoami', 'list_dia_ban', 'list_presets', 'list_roads', 'list_su_co', 'list_bao_tri', 'list_nhiem_vu'];
  if (READ.indexOf(a) >= 0) return null;
  var k = p.getProperty('WRITE_FROZEN_KEY') || '';
  if (k && String(d.freezeKey || '') === k && (a === 'full_update' || a === 'delete_row')) return null;   // đẩy ngược khi quay lui
  return ContentService.createTextOutput(JSON.stringify({ status: 'error', code: 'frozen',
    message: 'Hệ thống đang chuyển sang máy chủ mới — tạm dừng lưu. Mở https://khaosat.lavipco.com' })).setMimeType(ContentService.MimeType.JSON);
}
// Dòng dán vào đầu doPost(e):   var _fz = _freezeGuard(e); if (_fz) return _fz;
