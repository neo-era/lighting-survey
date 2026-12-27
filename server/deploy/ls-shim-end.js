// Sau script chính (chỉ bản máy chủ khaosat.lavipco.com — chạy SONG SONG với bản cũ).
// 1) Ảnh Google Drive cũ → ảnh đã tải về máy chủ (/img/<id>.jpg)
(function () {
  var orig = window._migrateDriveUrl;
  window._migrateDriveUrl = function (url) {
    if (!url || typeof url !== 'string') return url;
    var m = url.match(/lh3\.googleusercontent\.com\/d\/([\w-]+)/) || url.match(/drive\.google\.com\/uc\?export=view&id=([\w-]+)/) || url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/);
    if (m) return '/img/' + m[1] + '.jpg';
    return orig ? orig(url) : url;
  };
})();

// 2) ID do bản mới sinh: "M-" + UUID — không bao giờ trùng ID của Sheet (Q1_2026…, SC_001…)
function __lsNewId() {
  if (window.crypto && crypto.randomUUID) return 'M-' + crypto.randomUUID();
  var h = ''; var a = new Uint8Array(16); crypto.getRandomValues(a); a[6] = (a[6] & 15) | 64; a[8] = (a[8] & 63) | 128;
  for (var i = 0; i < 16; i++) h += (a[i] + 256).toString(16).slice(1);
  return 'M-' + h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}
try { if (typeof generateId === 'function') generateId = __lsNewId; } catch (e) { /* bản app không có generateId */ }

// 3) "Dữ liệu từ bản cũ cần xem" (bảng sheet_xung_dot) — chỉ quản trị viên
var __xd = { items: [] };
function __xdEsc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function __xdPost(body) {
  return fetch(KHAOSAT_GAS_URL, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
}
function __xdIsAdmin() { try { return typeof hasPerm === 'function' && hasPerm('quan_tri'); } catch (e) { return false; } }
function __xdDiff(it) {
  // 3 bản: Sheet lúc nhập (cũ) · Sheet bây giờ (mới) · máy chủ hiện tại — chỉ hiện cột có khác
  var h = it.tieu_de || [], s = it.dong_sheet || [], o = it.dong_sheet_cu, m = it.dong_may_chu;
  var n = Math.max(h.length, s.length, o ? o.length : 0, m ? m.length : 0), out = [];
  for (var j = 0; j < n; j++) {
    var b = s[j] || '', a = o ? (o[j] || '') : null, c = m ? (m[j] || '') : null;
    var khac = (a !== null && a !== b) || (c !== null && c !== b) || (a === null && c === null && b !== '');
    if (!khac) continue;
    out.push('<tr><td>' + __xdEsc(h[j] || ('Cột ' + (j + 1))) + '</td><td>' + (a === null ? '<i>—</i>' : __xdEsc(a)) + '</td><td><b>' + __xdEsc(b) + '</b></td><td>' +
      (c === null ? '<i>' + (it.ly_do === 'da_xoa_tren_may_chu' ? 'đã xoá ở bản mới' : '—') + '</i>' : __xdEsc(c)) + '</td></tr>');
  }
  var warn = it.may_chu_da_sua ? '<div class="xd-w">⚠ Máy chủ đã sửa dòng này sau lần nhập — "Lấy theo Sheet" sẽ GHI ĐÈ chỉnh sửa ở máy chủ.</div>' : '';
  return warn + '<table class="xd-t"><tr><th>Cột</th><th>Sheet lúc nhập</th><th>Sheet bây giờ</th><th>Máy chủ hiện tại</th></tr>' + out.join('') + '</table>';
}
function __xdRender() {
  var box = document.getElementById('xdList'); if (!box) return;
  if (!__xd.items.length) { box.innerHTML = '<p style="color:var(--muted,#64748b)">Không có dữ liệu nào chờ xem. 👍</p>'; return; }
  box.innerHTML = __xd.items.map(function (it) {
    var noId = it.ly_do === 'khong_id' || /^\(trống\)#/.test(String(it.id)), xoa = it.ly_do === 'da_xoa_tren_may_chu';
    var tieuDe = noId ? 'Dòng <b>không có ID</b> trên Sheet' : 'ID <b>' + __xdEsc(it.id) + '</b> — ' + (xoa ? 'bản cũ sửa dòng mà bản mới đã xoá' : 'Sheet đã sửa');
    return '<div class="xd-it"><div class="xd-h"><b>' + __xdEsc(it.bang) + '</b> · ' + tieuDe +
      ' · <span style="color:#64748b">' + __xdEsc(new Date(it.luc).toLocaleString('vi-VN')) + '</span></div>' + __xdDiff(it) +
      '<div class="xd-b">' + (noId ? '<div class="xd-w">Dòng không có ID: không tự thêm/ghi theo Sheet để tránh trùng trụ. Cần thì nhập tay ở bản mới hoặc bổ sung ID trên Sheet.</div>'
        : '<button class="btn btn-sm btn-primary" onclick="__xdResolve(' + it.stt + ',\'lay_sheet\')">' + (xoa ? 'Thêm lại theo Sheet' : 'Lấy theo Sheet') + '</button> ') +
      '<button class="btn btn-sm btn-outline-secondary" onclick="__xdResolve(' + it.stt + ',\'giu_may_chu\')">' + (noId || xoa ? 'Bỏ qua' : 'Giữ bản máy chủ') + '</button></div></div>';
  }).join('');
}
function __xdLoad() {
  var box = document.getElementById('xdList'); if (box) box.innerHTML = 'Đang tải…';
  return __xdPost({ action: 'list_sheet_xung_dot' }).then(function (r) {
    if (r.status !== 'ok') { if (box) box.textContent = r.message || r.status; return; }
    __xd.items = r.items || []; __xdRender(); __xdBadge();
  }).catch(function (e) { if (box) box.textContent = 'Lỗi: ' + e.message; });
}
function __xdResolve(stt, choice) {
  var it = __xd.items.find(function (x) { return x.stt === stt; });
  var q = choice === 'lay_sheet' ? 'Ghi nội dung Sheet vào máy chủ cho ' + (it ? it.bang + ' / ' + it.id : '') + '?' : 'Giữ nguyên bản trên máy chủ (bỏ qua thay đổi ở Sheet)?';
  if (!confirm(q)) return;
  __xdPost({ action: 'resolve_sheet_xung_dot', stt: stt, choice: choice }).then(function (r) {
    if (r.status !== 'ok') { alert(r.message || r.status); return; }
    __xd.items = __xd.items.filter(function (x) { return x.stt !== stt; }); __xdRender(); __xdBadge();
  });
}
function openSheetXungDot() {
  try { if (typeof closeControlsModal === 'function') closeControlsModal(); } catch (e) {}
  var o = document.getElementById('xdOverlay');
  if (!o) {
    o = document.createElement('div'); o.id = 'xdOverlay';
    o.innerHTML = '<style>#xdOverlay{position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,.45);display:flex;align-items:flex-start;justify-content:center;padding:24px 8px;overflow:auto}' +
      '#xdOverlay .xd-p{background:var(--card,#fff);color:var(--text,#0f172a);border-radius:12px;max-width:760px;width:100%;padding:16px}' +
      '#xdOverlay .xd-it{border:1px solid #cbd5e1;border-radius:8px;padding:8px;margin:8px 0}#xdOverlay .xd-t{width:100%;font-size:13px;margin:6px 0;border-collapse:collapse}' +
      '#xdOverlay .xd-w{background:#fef3c7;color:#92400e;border-radius:6px;padding:4px 8px;font-size:13px;margin:4px 0}' +
      '#xdOverlay .xd-t td,#xdOverlay .xd-t th{border-bottom:1px solid #e2e8f0;padding:2px 6px;vertical-align:top;word-break:break-word}</style>' +
      '<div class="xd-p"><div style="display:flex;justify-content:space-between;align-items:center"><h5 style="margin:0">Dữ liệu từ bản cũ cần xem</h5>' +
      '<button class="btn btn-sm btn-light" onclick="document.getElementById(\'xdOverlay\').style.display=\'none\'">Đóng</button></div>' +
      '<p style="font-size:13px;margin:6px 0">Bản cũ (Google Sheet) có dòng khác với máy chủ, hoặc dòng không có ID. Máy chủ <b>không tự ghi đè</b> — anh chọn cho từng dòng. Mọi lựa chọn được ghi nhật ký.</p>' +
      '<div id="xdList"></div></div>';
    document.body.appendChild(o);
  }
  o.style.display = 'flex'; __xdLoad();
}
function __xdBadge() { var b = document.getElementById('xdBadge'); if (b) { b.textContent = __xd.items.length; b.style.display = __xd.items.length ? '' : 'none'; } }
// Nút trong ☰ (chỉ quản trị) — chờ giao diện + đăng nhập
(function () {
  var tries = 0;
  var t = setInterval(function () {
    if (++tries > 600) return clearInterval(t);
    if (document.getElementById('btnSheetXungDot') || !__xdIsAdmin()) return;
    var body = document.querySelector('#controlsModal .modal-body'); if (!body) return;
    var sec = document.createElement('div'); sec.className = 'ctrl-section';
    sec.innerHTML = '<div class="ctrl-title">Bản máy chủ</div><button id="btnSheetXungDot" class="ctrl-btn outline" style="width:100%" onclick="openSheetXungDot()">' +
      'Dữ liệu từ bản cũ cần xem <span id="xdBadge" class="badge badge-danger" style="display:none">0</span></button>';
    body.appendChild(sec);
    __xdPost({ action: 'list_sheet_xung_dot' }).then(function (r) { if (r.status === 'ok') { __xd.items = r.items || []; __xdBadge(); } }).catch(function () {});
  }, 1000);
})();
