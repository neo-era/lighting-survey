// Trang đặt lại mật khẩu từ link trong email: /dat-lai-mk?ma=<mã>. Mã bị gỡ khỏi thanh địa chỉ ngay khi mở.
'use strict';
const $ = s => document.querySelector(s);
const MA = new URLSearchParams(location.search).get('ma') || '';
try { history.replaceState(null, '', location.pathname); } catch (e) { /* */ }
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let j = {}; try { j = await r.json(); } catch (e) { /* */ }
  return { ok: r.ok, j, code: r.status };
}
const fail = m => { $('#fDat').hidden = true; $('#eLoi').textContent = m; $('#loi').hidden = false; };
(async () => {
  if (!MA) return fail('Thiếu mã trong đường link.');
  const { ok, j, code } = await post('quen-mk/kiem', { ma: MA });
  if (!ok || j.status !== 'ok') return fail(j.message || ('Lỗi ' + code));
  $('#ten').textContent = j.ten; $('#uHidden').value = j.ten; $('#fDat').hidden = false;
})();
$('#fDat').addEventListener('submit', async e => {
  e.preventDefault(); $('#eDat').textContent = '';
  const f = new FormData(e.target);
  if (f.get('matKhauMoi') !== f.get('lai')) { $('#eDat').textContent = 'Hai lần nhập không khớp'; return; }
  const { ok, j, code } = await post('quen-mk/dat', { ma: MA, matKhauMoi: f.get('matKhauMoi') });
  if (ok && j.status === 'ok') { $('#fDat').hidden = true; $('#xong').hidden = false; return; }
  if (j.status === 'invalid') return fail(j.message);
  $('#eDat').textContent = j.message || ('Lỗi ' + code);
});
