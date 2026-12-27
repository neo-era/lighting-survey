// Quản trị tài khoản LAVIPCO — giao diện. Đường dẫn tương đối (chạy được cả dưới đường dẫn con).
'use strict';
const $ = s => document.querySelector(s);
let CSRF = '', ME = null, APPS = [], APPS_P = null, USERS = [], CUR = null;
const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(method, url, body) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: Object.assign({ 'content-type': 'application/json' }, CSRF ? { 'x-csrf-token': CSRF } : {}), body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) { /* */ }
  if (r.status === 401 && url !== 'api/login') { show('vLogin'); throw new Error(j.message || 'Cần đăng nhập'); }
  if (j.status === 'must_change_password') { show('vPw'); throw new Error(j.message); }
  if (!r.ok || j.status === 'error' || j.status === 'forbidden') throw new Error(j.message || ('Lỗi ' + r.status));
  return j;
}
function show(id) { for (const v of ['vLogin', 'vPw', 'vMain']) $('#' + v).hidden = v !== id; $('#btnLogout').hidden = id === 'vLogin'; }
async function boot() {
  try { const m = await api('GET', 'api/me'); CSRF = m.csrf; ME = m.user; $('#who').textContent = ME.ten_dang_nhap; if (ME.buoc_doi_mk) return show('vPw'); show('vMain'); loadApps().catch(() => {}); await load(); }
  catch (e) { if ($('#vPw').hidden) show('vLogin'); }
}
$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault(); $('#eLogin').textContent = '';
  const f = new FormData(e.target);
  try { await api('POST', 'api/login', { username: f.get('username'), password: f.get('password') }); e.target.reset(); boot(); }
  catch (er) { $('#eLogin').textContent = er.message; }
});
$('#fPw').addEventListener('submit', async e => {
  e.preventDefault(); $('#ePw').textContent = '';
  const f = new FormData(e.target);
  if (f.get('newPassword') !== f.get('again')) { $('#ePw').textContent = 'Hai lần nhập không khớp'; return; }
  try { await api('POST', 'api/me/password', { current: f.get('current'), newPassword: f.get('newPassword') }); e.target.reset(); alert('Đã đổi mật khẩu.'); boot(); }
  catch (er) { $('#ePw').textContent = er.message; }
});
$('#btnLogout').onclick = async () => { try { await api('POST', 'api/logout'); } catch (e) { /* */ } CSRF = ''; show('vLogin'); };
$('#btnMyPw').onclick = () => show('vPw');
// danh mục app có thể chậm (ls-api bận) → tải song song với danh sách; hộp thoại người dùng chờ nó xong mới vẽ ô quyền
function loadApps() { return (APPS_P = api('GET', 'api/apps').then(r => { APPS = r.apps; return APPS; }).catch(e => { APPS_P = null; throw e; })); }
let qT; $('#q').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(load, 250); });
async function load() {
  USERS = (await api('GET', 'api/users?q=' + encodeURIComponent($('#q').value.trim()))).users;
  $('#count').textContent = USERS.length + ' người dùng';
  $('#list').innerHTML = USERS.map((u, i) => `<div class="u" data-i="${i}"><b>${esc(u.ten_dang_nhap)}</b><span>${esc(u.ho_ten)}</span>
    <span class="muted">${esc(u.don_vi)}</span>${u.trang_thai === 'khoa' ? '<span class="tag khoa">Khoá</span>' : ''}${u.buoc_doi_mk ? '<span class="tag doi">Chờ đổi MK</span>' : ''}
    ${u.quyen.map(q => `<span class="tag">${esc(q.ung_dung)}: ${esc(q.vai_tro)}</span>`).join('')}</div>`).join('');
  for (const el of document.querySelectorAll('#list .u')) el.onclick = () => openUser(USERS[+el.dataset.i]);
}
$('#btnNew').onclick = () => openUser(null);
function appBox(a, q) {
  const m = a.meta || {}, has = !!q;
  if (a.ma === 'taikhoan') return `<div class="app" data-app="taikhoan"><h4><label><input type="checkbox" class="on" ${has ? 'checked' : ''}> ${esc(a.ten)}</label></h4><input type="hidden" class="vai" value="quan_tri"></div>`;
  if (!m.roles) return `<div class="app"><h4>${esc(a.ten)}</h4><p class="err">Chưa lấy được danh mục vai trò (ls-api).</p></div>`;
  const nhom = (q && q.nhom ? q.nhom.split(',') : []), vung = (q && q.vung ? q.vung.split(',') : []);
  return `<div class="app" data-app="${esc(a.ma)}"><h4><label><input type="checkbox" class="on" ${has ? 'checked' : ''}> ${esc(a.ten)}</label></h4>
    <label>Vai trò <select class="vai">${m.roles.map(r => `<option value="${esc(r.ma)}" ${q && q.vai_tro === r.ma ? 'selected' : ''}>${esc(r.ten)} (${esc(r.ma)})</option>`).join('')}</select></label>
    ${m.groups && m.groups.length ? `<div class="muted">Nhóm</div><div class="chk">${m.groups.map(g => `<label><input type="checkbox" class="nhom" value="${esc(g.ma)}" ${nhom.includes(g.ma) ? 'checked' : ''}>${esc(g.ten)}</label>`).join('')}</div>` : ''}
    <div class="muted">Địa bàn</div><div class="chk"><label><input type="checkbox" class="vung" value="*" ${vung.includes('*') ? 'checked' : ''}><b>Tất cả</b></label>
    ${m.diaBan.map(d => `<label><input type="checkbox" class="vung" value="${esc(d)}" ${vung.includes(d) ? 'checked' : ''}>${esc(d)}</label>`).join('')}</div></div>`;
}
function readApps() {
  return [...document.querySelectorAll('#apps .app[data-app]')].map(el => ({ ung_dung: el.dataset.app, on: el.querySelector('.on').checked, vai_tro: el.querySelector('.vai').value,
    nhom: [...el.querySelectorAll('.nhom:checked')].map(x => x.value).join(','), vung: [...el.querySelectorAll('.vung:checked')].map(x => x.value).join(',') }));
}
async function openUser(u) {
  try { await (APPS_P || loadApps()); } catch (e) { /* vẽ phần còn lại, báo lỗi ở ô quyền */ }
  CUR = u; const f = $('#fUser'); f.reset(); $('#eUser').textContent = '';
  $('#dTitle').textContent = u ? 'Sửa: ' + u.ten_dang_nhap : 'Thêm người dùng';
  for (const k of ['ten_dang_nhap', 'ho_ten', 'email', 'so_dien_thoai', 'don_vi', 'chuc_vu', 'het_han', 'ghi_chu']) f.elements[k].value = u ? (u[k] || '') : '';
  f.elements.ten_dang_nhap.readOnly = !!u;
  $('#apps').innerHTML = APPS.map(a => appBox(a, u ? u.quyen.find(q => q.ung_dung === a.ma) : null)).join('');
  $('#acts').innerHTML = u ? `${u.trang_thai === 'khoa' ? '<button type="button" id="aUnlock">Mở khoá</button>' : '<button type="button" class="warn" id="aLock">Khoá</button>'}
    <button type="button" class="ghost" id="aReset">Đặt lại mật khẩu</button><button type="button" class="ghost" id="aLog">Nhật ký</button><button type="button" class="danger" id="aDel">Xoá</button>
    <span class="muted">Tạo ${esc((u.tao_luc || '').slice(0, 10))} bởi ${esc(u.tao_boi)} · đăng nhập cuối ${esc(u.dang_nhap_cuoi ? new Date(u.dang_nhap_cuoi).toLocaleString('vi-VN') : '—')}</span>` : '';
  if (u) {
    $('#aLock') && ($('#aLock').onclick = () => act(() => api('POST', `api/users/${u.id}/lock`, { ly_do: prompt('Lý do khoá (tuỳ chọn):') || '' })));
    $('#aUnlock') && ($('#aUnlock').onclick = () => act(() => api('POST', `api/users/${u.id}/unlock`)));
    $('#aReset').onclick = () => confirm('Đặt lại mật khẩu cho ' + u.ten_dang_nhap + '? Mọi phiên đăng nhập của họ sẽ bị đăng xuất.') && act(async () => { const r = await api('POST', `api/users/${u.id}/reset-password`); showPw(r.mat_khau_tam); });
    $('#aLog').onclick = () => openLog(u.ten_dang_nhap);
    $('#aDel').onclick = () => {
      const x = u.dang_nhap_cuoi ? prompt('Tài khoản đã từng đăng nhập — nên KHOÁ. Muốn xoá hẳn, gõ lại tên đăng nhập:') : (confirm('Xoá ' + u.ten_dang_nhap + '?') ? '' : null);
      if (x === null) return; act(async () => { await api('DELETE', `api/users/${u.id}` + (x ? '?xacNhan=' + encodeURIComponent(x) : '')); $('#dUser').close(); });
    };
  }
  $('#dUser').showModal();
}
async function act(fn) { try { await fn(); await load(); if (CUR) { const n = USERS.find(x => x.id === CUR.id); if (n && $('#dUser').open) openUser(n); } } catch (e) { $('#eUser').textContent = e.message; } }
$('#btnClose').onclick = () => $('#dUser').close();
$('#fUser').addEventListener('submit', async e => {
  e.preventDefault(); $('#eUser').textContent = '';
  const f = e.target, body = {}; for (const k of ['ho_ten', 'email', 'so_dien_thoai', 'don_vi', 'chuc_vu', 'het_han', 'ghi_chu']) body[k] = f.elements[k].value;
  const apps = readApps();
  try {
    if (!CUR) {
      body.ten_dang_nhap = f.elements.ten_dang_nhap.value.trim();
      body.quyen = apps.filter(a => a.on).map(a => ({ ung_dung: a.ung_dung, vai_tro: a.vai_tro, nhom: a.nhom, vung: a.vung }));
      const r = await api('POST', 'api/users', body); $('#dUser').close(); await load(); showPw(r.mat_khau_tam);
    } else {
      await api('PUT', `api/users/${CUR.id}`, body);
      for (const a of apps) {
        const had = CUR.quyen.find(q => q.ung_dung === a.ung_dung);
        if (a.on && (!had || had.vai_tro !== a.vai_tro || had.nhom !== a.nhom || had.vung !== a.vung)) await api('PUT', `api/users/${CUR.id}/apps/${a.ung_dung}`, a);
        if (!a.on && had) await api('DELETE', `api/users/${CUR.id}/apps/${a.ung_dung}`);
      }
      $('#dUser').close(); await load();
    }
  } catch (er) { $('#eUser').textContent = er.message; }
});
function showPw(p) { $('#tmpPw').textContent = p; $('#dPw').showModal(); }
$('#btnCopy').onclick = () => navigator.clipboard && navigator.clipboard.writeText($('#tmpPw').textContent);
$('#btnPwOk').onclick = () => { $('#tmpPw').textContent = ''; $('#dPw').close(); };
async function openLog(who) {
  const r = await api('GET', 'api/log?limit=300' + (who ? '&doiTuong=' + encodeURIComponent(who) : ''));
  $('#logList').innerHTML = r.items.map(x => `<div>${esc(new Date(x.luc).toLocaleString('vi-VN'))} · <b>${esc(x.ai)}</b> · ${esc(x.viec)} · ${esc(x.doi_tuong)} <span class="muted">${esc(JSON.stringify(x.chi_tiet))}</span></div>`).join('') || 'Chưa có.';
  $('#dLog').showModal();
}
$('#btnLog').onclick = () => openLog('');
$('#btnLogClose').onclick = () => $('#dLog').close();
boot();
