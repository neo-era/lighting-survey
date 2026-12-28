// Trang đăng nhập chung: ?app=<mã>&quay_ve=<URL của app đã đăng ký>. Thành công → về quay_ve kèm ?ma=<mã một lần>.
'use strict';
const $ = s => document.querySelector(s);
const qs = new URLSearchParams(location.search), APP = qs.get('app') || '', QUAY_VE = qs.get('quay_ve') || '';
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch (e) { /* */ }
  return { ok: r.ok, j };
}
(async () => {
  const r = await fetch('sso/app?app=' + encodeURIComponent(APP) + '&quay_ve=' + encodeURIComponent(QUAY_VE));
  let j = {}; try { j = await r.json(); } catch (e) { /* */ }
  if (!r.ok || j.status !== 'ok') { $('#eLoi').textContent = j.message || 'Lỗi ' + r.status; $('#loi').hidden = false; return; }
  $('#appTen').textContent = j.app.ten; $('#fSso').hidden = false;
  $('#lnkQuen').href = 'quen-mk?app=' + encodeURIComponent(APP) + '&quay_ve=' + encodeURIComponent(QUAY_VE);
})();
$('#fSso').addEventListener('submit', async e => {
  e.preventDefault(); $('#eSso').textContent = '';
  const f = new FormData(e.target), body = { app: APP, quay_ve: QUAY_VE, ten: f.get('ten'), matKhau: f.get('matKhau') };
  if (!$('#doiMk').hidden) {
    if (f.get('matKhauMoi') !== f.get('lai')) { $('#eSso').textContent = 'Hai lần nhập không khớp'; return; }
    body.matKhauMoi = f.get('matKhauMoi');
  }
  const { ok, j } = await post('sso/login', body);
  if (ok && j.status === 'ok' && j.chuyen) { location.assign(j.chuyen); return; }
  if (j.status === 'must_change_password') { $('#doiMk').hidden = false; $('#eSso').textContent = j.message; return; }
  $('#eSso').textContent = j.message || 'Không đăng nhập được';
});
