// Trang "Quên mật khẩu": gửi yêu cầu — máy chủ luôn trả cùng một thông báo (không lộ tài khoản có hay không).
'use strict';
const $ = s => document.querySelector(s);
const qs = new URLSearchParams(location.search);
if (qs.get('app') && qs.get('quay_ve')) $('#back').href = 'dang-nhap?app=' + encodeURIComponent(qs.get('app')) + '&quay_ve=' + encodeURIComponent(qs.get('quay_ve'));
$('#fQuen').addEventListener('submit', async e => {
  e.preventDefault(); $('#eQuen').textContent = ''; $('#okQuen').hidden = true;
  const btn = e.target.querySelector('button'); btn.disabled = true;
  try {
    const r = await fetch('quen-mk/yeu-cau', { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ten: new FormData(e.target).get('ten') }) });
    let j = {}; try { j = await r.json(); } catch (er) { /* */ }
    if (r.ok && j.status === 'ok') { $('#okQuen').textContent = j.message; $('#okQuen').hidden = false; }
    else $('#eQuen').textContent = j.message || ('Lỗi ' + r.status);
  } catch (er) { $('#eQuen').textContent = 'Không kết nối được máy chủ.'; }
  finally { setTimeout(() => { btn.disabled = false; }, 5000); }
});
