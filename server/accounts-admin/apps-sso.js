// Danh mục app + chuẩn đăng nhập dùng chung cho các app trên máy chủ LAVIPCO.
//  - Danh mục app (màn hình "Ứng dụng"): mã, tên, địa chỉ, trạng thái, vai trò, nhóm/địa bàn, URL quay về.
//  - API NỘI BỘ (cổng riêng, chỉ mạng apps, Caddy không chuyển tiếp): /internal/auth/{login,whoami,exchange,change-password,user-status}.
//    Mỗi app một khoá riêng (tệp acc_app_<ma>_key); token ký bằng khoá dẫn xuất theo app → không dùng chéo app;
//    token gắn phien_ban người dùng → khoá/đặt lại mật khẩu/bỏ quyền là mọi token cũ hết hiệu lực.
//  - Trang đăng nhập chung /dang-nhap?app=&quay_ve= → mã một lần (2 phút) → app đổi lấy token qua /internal/auth/exchange.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_RX = /^[a-z][a-z0-9_]{1,30}$/, ROLE_RX = /^[A-Za-z0-9_]{1,30}$/;
const TOKEN_TTL_S = 12 * 3600, CODE_TTL = '2 minutes';
const STATES = ['bat', 'tat', 'chua_noi'];
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const b64 = b => Buffer.from(b).toString('base64url');
const safeEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

function appRowPublic(r, extra) {
  return { ma: r.ma, ten: r.ten, dia_chi: r.dia_chi, trang_thai: r.trang_thai, vai_tro: r.vai_tro, dung_nhom: r.dung_nhom, dung_vung: r.dung_vung,
    nguon_danh_muc: r.nguon_danh_muc, nhom: r.nhom, vung: r.vung, quay_ve: r.quay_ve, ghi_chu: r.ghi_chu, sua_luc: r.sua_luc, sua_boi: r.sua_boi, ...(extra || {}) };
}

// Kiểm & chuẩn hoá cấu hình app nhập từ màn hình "Ứng dụng"
function cleanAppConfig(b, existing) {
  const out = {};
  const str = (k, max) => { if (b[k] === undefined) return; const v = String(b[k] || '').trim(); if (v.length > max) throw new Error(k + ' quá dài'); out[k] = v; };
  str('ten', 120); str('ghi_chu', 500);
  if (b.dia_chi !== undefined) {
    const v = String(b.dia_chi || '').trim();
    if (v) { let u; try { u = new URL(v); } catch (e) { throw new Error('Địa chỉ app không hợp lệ'); } if (u.protocol !== 'https:') throw new Error('Địa chỉ app phải là https://'); out.dia_chi = u.origin; }
    else out.dia_chi = '';
  }
  if (b.trang_thai !== undefined) { if (!STATES.includes(b.trang_thai)) throw new Error('Trạng thái: bat | tat | chua_noi'); out.trang_thai = b.trang_thai; }
  if (b.vai_tro !== undefined) {
    if (!Array.isArray(b.vai_tro) || b.vai_tro.length > 50) throw new Error('Danh sách vai trò không hợp lệ');
    const seen = new Set();
    out.vai_tro = b.vai_tro.map(x => {
      const ma = String((x || {}).ma || '').trim(); if (!ROLE_RX.test(ma)) throw new Error('Mã vai trò chỉ chữ không dấu, số, _ (≤30): ' + ma);
      if (seen.has(ma)) throw new Error('Trùng mã vai trò: ' + ma); seen.add(ma);
      return { ma, ten: String(x.ten || ma).trim().slice(0, 80), quan_tri: !!x.quan_tri };
    });
  }
  for (const k of ['dung_nhom', 'dung_vung']) if (b[k] !== undefined) out[k] = !!b[k];
  if (b.nhom !== undefined) {
    if (!Array.isArray(b.nhom) || b.nhom.length > 500) throw new Error('Danh sách nhóm không hợp lệ');
    out.nhom = b.nhom.map(x => { const ma = String((x || {}).ma || '').trim(); if (!/^[A-Za-z0-9._-]{1,40}$/.test(ma)) throw new Error('Mã nhóm không hợp lệ: ' + ma); return { ma, ten: String(x.ten || ma).trim().slice(0, 80) }; });
  }
  if (b.vung !== undefined) {
    if (!Array.isArray(b.vung) || b.vung.length > 500) throw new Error('Danh sách địa bàn không hợp lệ');
    out.vung = [...new Set(b.vung.map(x => String(x || '').trim()).filter(Boolean))];
    for (const v of out.vung) if (v.length > 60 || v.includes(',') || v === '*') throw new Error('Địa bàn không hợp lệ: ' + v);
  }
  if (b.quay_ve !== undefined) {
    if (!Array.isArray(b.quay_ve) || b.quay_ve.length > 20) throw new Error('Danh sách URL quay về không hợp lệ');
    out.quay_ve = b.quay_ve.map(x => String(x || '').trim()).filter(Boolean).map(v => {
      let u; try { u = new URL(v); } catch (e) { throw new Error('URL quay về không hợp lệ: ' + v); }
      if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) throw new Error('URL quay về phải là https://…/ không có ?, #, tài khoản: ' + v);
      return u.origin + (u.pathname.endsWith('/') ? u.pathname : u.pathname + '/');
    });
  }
  if (b.nguon_danh_muc !== undefined && (!existing || b.nguon_danh_muc !== existing.nguon_danh_muc)) throw new Error('Nguồn danh mục không đổi được ở đây');
  if (existing && existing.ma === 'taikhoan') for (const k of ['trang_thai', 'vai_tro', 'dung_nhom', 'dung_vung', 'nhom', 'vung']) if (k in out) throw new Error('App taikhoan chỉ sửa được tên, địa chỉ, ghi chú');
  if (existing && existing.nguon_danh_muc === 'ls-api') for (const k of ['vai_tro', 'nhom', 'vung', 'dung_nhom', 'dung_vung']) if (k in out) throw new Error('Danh mục khaosat lấy từ app khaosat (ls-api) — sửa ở khaosat');
  return out;
}

// URL quay về có thuộc app không: cùng origin + cùng tiền tố đường dẫn với 1 mục trong quay_ve (mặc định địa chỉ app)
function allowedReturn(appRow, url) {
  let u; try { u = new URL(String(url || '')); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  // Phần đường dẫn (sau host, trước ?/#): cấm '\', '//', '%2F%2F', '%5C' (không phân biệt hoa/thường), kể cả ghép '/%2F' — app đích
  // có thể giải mã/chuẩn hoá đường dẫn rồi tự chuyển hướng ra ngoài. Xét chuỗi gốc (URL() tự đổi '\' thành '/') đã giải %2F/%5C.
  const rawPath = String(url).replace(/^\s*https:\/\/[^/?#\\]*/i, '').split(/[?#]/)[0].replace(/%2f/gi, '/').replace(/%5c/gi, '\\');
  if (/\\|\/\//.test(rawPath) || /\/\//.test(u.pathname)) return false;
  const list = (appRow.quay_ve && appRow.quay_ve.length) ? appRow.quay_ve : (appRow.dia_chi ? [appRow.dia_chi + '/'] : []);
  return list.some(p => { let q; try { q = new URL(p); } catch (e) { return false; } return q.origin === u.origin && u.pathname.startsWith(q.pathname); });
}

function setup(app, iapp, ctx) {
  const { pool, acc, fkey, failCount, failAdd, failClear, khaosatMeta, log, tx, origins, ipOf } = ctx;
  const keyDir = () => ctx.keyDir || process.env.ACC_APP_KEYS_DIR || '/run/acc-apps';
  const appKeyOf = ma => { if (!APP_RX.test(ma)) return ''; const f = path.join(keyDir(), 'acc_app_' + ma + '_key'); try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return ''; } };
  const tokenSecret = () => ctx.tokenSecret || acc.readSecret('ACC_TOKEN_SECRET', '');
  const appSignKey = ma => crypto.createHmac('sha256', tokenSecret()).update('lvp-app-token:' + ma).digest();

  const getApp = async ma => APP_RX.test(String(ma || '')) ? (await pool.query('SELECT * FROM ung_dung WHERE ma=$1', [ma])).rows[0] : null;
  async function metaOf(a) {
    if (a.nguon_danh_muc === 'ls-api') return await khaosatMeta();
    return { roles: a.vai_tro || [], groups: a.dung_nhom ? (a.nhom || []) : [], diaBan: a.dung_vung ? (a.vung || []) : null };
  }
  ctx.metaOf = metaOf; ctx.getApp = getApp;

  // ── kiểm quyền 1 app khi cấp (dùng chung cho màn hình người dùng) ──
  ctx.checkQuyen = async (ma, b) => {
    const a = await getApp(ma); if (!a) throw new Error('Không có app ' + ma);
    let vai = String(b.vai_tro || '').trim(); const nhom = String(b.nhom || '').trim(), vung = String(b.vung || '').trim();
    if (a.nguon_danh_muc === 'ls-api' || ma === 'taikhoan') vai = vai.toLowerCase();
    if (ma === 'taikhoan') { if (vai !== 'quan_tri') throw new Error('App quản trị chỉ có vai trò quan_tri'); return { vai_tro: vai, nhom: '', vung: '' }; }
    const m = await metaOf(a);
    if (!m) throw new Error('Không lấy được danh mục vai trò ' + ma + ' — thử lại sau');
    if (!m.roles.some(r => r.ma === vai)) throw new Error('Vai trò ' + ma + ' không có: ' + (vai || '(trống)'));
    const ng = nhom ? nhom.split(',').map(s => s.trim()).filter(Boolean) : [];
    if (ng.length && !(m.groups || []).length) throw new Error('App ' + ma + ' không dùng nhóm');
    for (const g of ng) if (!m.groups.some(x => x.ma === g)) throw new Error('Nhóm không có: ' + g);
    const vb = vung ? vung.split(',').map(s => s.trim()).filter(Boolean) : [];
    if (vb.length && !m.diaBan) throw new Error('App ' + ma + ' không dùng địa bàn');
    for (const v of vb) if (v !== '*' && !m.diaBan.includes(v)) throw new Error('Địa bàn không có: ' + v);
    return { vai_tro: vai, nhom: ng.join(','), vung: vb.join(',') };
  };

  // ── màn hình "Ứng dụng" (quản trị hệ thống = quản trị taikhoan; preHandler /api đã kiểm phiên + CSRF) ──
  app.get('/api/apps', async () => {
    const rows = (await pool.query('SELECT * FROM ung_dung ORDER BY (ma = \'taikhoan\') DESC, ma')).rows;
    const out = [];
    for (const r of rows) out.push(appRowPublic(r, { meta: await metaOf(r), co_khoa: r.ma !== 'taikhoan' && !!appKeyOf(r.ma) }));
    return { status: 'ok', apps: out };
  });
  app.post('/api/apps', async (req, rep) => {
    const b = req.body || {}, ma = String(b.ma || '').trim();
    if (!APP_RX.test(ma)) return rep.code(400).send({ status: 'error', message: 'Mã app: chữ thường không dấu, số, _ (2–31 ký tự), bắt đầu bằng chữ' });
    if (await getApp(ma)) return rep.code(409).send({ status: 'error', message: 'Đã có app ' + ma });
    let f; try { f = cleanAppConfig(b, null); } catch (e) { return rep.code(400).send({ status: 'error', message: e.message }); }
    if (!f.ten) return rep.code(400).send({ status: 'error', message: 'Cần tên app' });
    await tx(async c => {
      await c.query(`INSERT INTO ung_dung(ma, ten, dia_chi, trang_thai, vai_tro, dung_nhom, dung_vung, nhom, vung, quay_ve, ghi_chu, sua_boi)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [ma, f.ten, f.dia_chi || '', f.trang_thai || 'chua_noi', JSON.stringify(f.vai_tro || []), !!f.dung_nhom, !!f.dung_vung,
        JSON.stringify(f.nhom || []), JSON.stringify(f.vung || []), JSON.stringify(f.quay_ve || (f.dia_chi ? [f.dia_chi + '/'] : [])), f.ghi_chu || '', req.admin.ten_dang_nhap]);
      await log(c, req.admin.ten_dang_nhap, 'tao_app', ma, { ung_dung: ma, ...f }, ipOf(req));
    });
    return { status: 'ok', app: appRowPublic(await getApp(ma)) };
  });
  app.put('/api/apps/:ma', async (req, rep) => {
    const a = await getApp(req.params.ma); if (!a) return rep.code(404).send({ status: 'error', message: 'Không có app' });
    let f; try { f = cleanAppConfig(req.body || {}, a); } catch (e) { return rep.code(400).send({ status: 'error', message: e.message }); }
    const keys = Object.keys(f); if (!keys.length) return { status: 'ok', app: appRowPublic(a) };
    const J = new Set(['vai_tro', 'nhom', 'vung', 'quay_ve']);
    await tx(async c => {
      await c.query('UPDATE ung_dung SET ' + keys.map((k, i) => `${k}=$${i + 2}`).join(', ') + `, sua_luc=now(), sua_boi=$${keys.length + 2} WHERE ma=$1`,
        [a.ma, ...keys.map(k => J.has(k) ? JSON.stringify(f[k]) : f[k]), req.admin.ten_dang_nhap]);
      await log(c, req.admin.ten_dang_nhap, 'sua_app', a.ma, { ung_dung: a.ma, ...f }, ipOf(req));
    });
    return { status: 'ok', app: appRowPublic(await getApp(a.ma)) };
  });

  // ── token ──
  function makeToken(ma, u) {
    const p = b64(JSON.stringify({ a: ma, u: u.id, v: Number(u.phien_ban), e: Math.floor(Date.now() / 1000) + TOKEN_TTL_S }));
    return 'v1.' + p + '.' + b64(crypto.createHmac('sha256', appSignKey(ma)).update('v1.' + p).digest());
  }
  function readToken(ma, t) {
    const m = /^v1\.([A-Za-z0-9_-]{10,600})\.([A-Za-z0-9_-]{43})$/.exec(String(t || '')); if (!m) return null;
    const sig = b64(crypto.createHmac('sha256', appSignKey(ma)).update('v1.' + m[1]).digest());
    if (!safeEq(sig, m[2])) return null;
    let p; try { p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch (e) { return null; }
    if (!p || p.a !== ma || !acc.isUuid(String(p.u)) || !(p.e > Date.now() / 1000)) return null;
    return p;
  }
  // người dùng + quyền ở app (null nếu không có quyền)
  async function userApp(ma, where, val) {
    const r = await pool.query(`SELECT n.id, n.ten_dang_nhap, n.ho_ten, n.email, n.don_vi, n.chuc_vu, n.trang_thai, n.het_han, n.buoc_doi_mk, n.phien_ban, n.mat_khau_bam,
        q.vai_tro, q.nhom, q.vung FROM nguoi_dung n LEFT JOIN quyen_ung_dung q ON q.nguoi_dung_id=n.id AND q.ung_dung=$1 WHERE ${where} LIMIT 1`, [ma, val]);
    return r.rows[0] || null;
  }
  const expired = u => !!(u.het_han && new Date(u.het_han.getTime() + 24 * 3600e3) < new Date());
  const userOut = (ma, u, a) => {
    const roles = (a && a.vai_tro) || [];
    return { id: u.id, ten_dang_nhap: u.ten_dang_nhap, ho_ten: u.ho_ten, email: u.email, don_vi: u.don_vi, chuc_vu: u.chuc_vu, ung_dung: ma, vai_tro: u.vai_tro,
      quan_tri: !!(roles.find(r => r.ma === u.vai_tro) || {}).quan_tri, nhom: u.nhom ? u.nhom.split(',') : [], vung: u.vung ? u.vung.split(',') : [] };
  };
  const stateErr = u => u.trang_thai !== 'hoat_dong' ? 'Tài khoản đã bị khoá — liên hệ quản trị.' : expired(u) ? 'Tài khoản đã hết hạn — liên hệ quản trị.' : null;
  const no = (rep, code, status, message) => rep.code(code).send({ status, message });

  // ── API NỘI BỘ: chỉ ở cổng nội bộ (iapp); mọi lệnh kèm x-app-key đúng app, app phải đang bật ──
  iapp.addHook('preHandler', async (req, rep) => {
    if (!req.url.startsWith('/internal/auth/')) return;
    const b = req.body || {}, ma = String(b.app || '');
    const k = appKeyOf(ma);
    if (!k || !safeEq(req.headers['x-app-key'], k)) return no(rep, 401, 'app_key', 'Khoá app không đúng.');
    if (!tokenSecret()) return no(rep, 503, 'error', 'Máy chủ tài khoản chưa có khoá ký token.');
    const a = await getApp(ma);
    if (!a || ma === 'taikhoan') return no(rep, 403, 'app_disabled', 'App không dùng được API này.');
    if (a.trang_thai !== 'bat') return no(rep, 403, 'app_disabled', 'App chưa được bật trong taikhoan.');
    req.appRow = a;
  });
  async function passwordCheck(req, rep, ma, ten, matKhau, clientIp) {
    const ku = fkey('u', String(ten).toLowerCase()), ki = clientIp ? fkey('ip', clientIp) : null;
    if (await failCount(ku) >= 5 || (ki && await failCount(ki) >= Number(process.env.LOGIN_IP_MAX || 100))) {
      await log(pool, ten || '?', 'dang_nhap_bi_chan', ten, { ung_dung: ma }, clientIp || '');
      no(rep, 429, 'error', 'Sai quá nhiều lần — thử lại sau 15 phút.'); return null;
    }
    const u = await userApp(ma, 'n.ten_dang_nhap=$2::citext', String(ten));
    const ok = u ? acc.verifyPassword(String(matKhau || ''), u.mat_khau_bam) : (acc.verifyPassword('x', 'pbkdf2sha256$10000$x$y'), false);
    // Đúng MK nhưng không có quyền app → trả Y HỆT sai MK (401, cùng thông báo) và vẫn đếm vào chặn dò:
    // app gọi (hoặc người dò qua trang chung) không phân biệt được "MK đúng" với "MK sai".
    if (!ok || !u.vai_tro) {
      await failAdd(...[ku, ki].filter(Boolean));
      await log(pool, ten || '?', 'dang_nhap_sai', ten, { ung_dung: ma, ...(ok ? { ly_do: 'khong_co_quyen_app' } : {}) }, clientIp || '');
      no(rep, 401, 'error', 'Sai tên đăng nhập hoặc mật khẩu.'); return null;
    }
    await failClear(ku);
    const se = stateErr(u); if (se) { no(rep, 403, 'locked', se); return null; }
    return u;
  }
  async function issue(rep, ma, u, a, ip, how) {
    await pool.query('UPDATE nguoi_dung SET dang_nhap_cuoi=now() WHERE id=$1', [u.id]);
    await log(pool, u.ten_dang_nhap, 'dang_nhap', u.ten_dang_nhap, { ung_dung: ma, cach: how }, ip || '');
    return { status: 'ok', token: makeToken(ma, u), het_han_giay: TOKEN_TTL_S, user: userOut(ma, u, a) };
  }
  iapp.post('/internal/auth/login', async (req, rep) => {
    const b = req.body || {}, ma = req.appRow.ma, ip = String(b.ip || '').slice(0, 60);
    const u = await passwordCheck(req, rep, ma, b.ten, b.matKhau, ip); if (!u) return;
    if (u.buoc_doi_mk) return { status: 'must_change_password', message: 'Mật khẩu tạm — cần đổi mật khẩu trước khi dùng.' };
    return issue(rep, ma, u, req.appRow, ip, 'api');
  });
  iapp.post('/internal/auth/change-password', async (req, rep) => {
    const b = req.body || {}, ma = req.appRow.ma, ip = String(b.ip || '').slice(0, 60);
    const u = await passwordCheck(req, rep, ma, b.ten, b.matKhau, ip); if (!u) return;
    const pe = acc.checkPolicy(b.matKhauMoi); if (pe) return no(rep, 400, 'error', pe);
    if (String(b.matKhauMoi) === String(b.matKhau)) return no(rep, 400, 'error', 'Mật khẩu mới phải khác mật khẩu cũ.');
    await tx(async c => {
      await c.query('UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=false, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3 WHERE id=$1', [u.id, acc.hashPassword(b.matKhauMoi), u.ten_dang_nhap]);
      await log(c, u.ten_dang_nhap, 'doi_mk', u.ten_dang_nhap, { ung_dung: ma }, ip);
    });
    const fresh = await userApp(ma, 'n.id=$2', u.id);
    return issue(rep, ma, fresh, req.appRow, ip, 'doi_mk');
  });
  iapp.post('/internal/auth/whoami', async (req, rep) => {
    const ma = req.appRow.ma, p = readToken(ma, (req.body || {}).token);
    if (!p) return no(rep, 401, 'token_invalid', 'Phiên không hợp lệ hoặc đã hết hạn.');
    const u = await userApp(ma, 'n.id=$2', p.u);
    if (!u || Number(u.phien_ban) !== p.v || !u.vai_tro || stateErr(u) || u.buoc_doi_mk) return no(rep, 401, 'token_invalid', 'Phiên đã bị thu hồi — đăng nhập lại.');
    return { status: 'ok', user: userOut(ma, u, req.appRow), het_han: new Date(p.e * 1000).toISOString() };
  });
  // user-status: app hỏi trạng thái hiện tại của 1 người Ở CHÍNH APP MÌNH (khoá app ↔ trường app đã kiểm ở preHandler),
  // dùng khi app giữ liên kết/uỷ quyền do người đó cấp (vd liên kết HĐ của kehoach) — không cần token của người đó.
  // Luật giống whoami: không có người → not_found; không có quyền app → no_access (không lộ khoá/hết hạn ở app khác);
  // khoá hoặc hết hạn → locked; buộc đổi MK → must_change; còn lại ok + vai_tro. Không trả gì khác (không băm, email…).
  const US_MAX = () => Number(process.env.USER_STATUS_MAX_PER_MIN || 600);
  const usHits = new Map();   // app → [mốc phút, số lần]
  const usLogged = new Map(); // app|ten|status → lúc ghi nhật ký gần nhất (gọn: mỗi kết quả 1 dòng / 10 phút)
  iapp.post('/internal/auth/user-status', async (req, rep) => {
    const ma = req.appRow.ma, ten = String((req.body || {}).ten || '').trim();
    const min = Math.floor(Date.now() / 60000), h = usHits.get(ma);
    if (!h || h[0] !== min) usHits.set(ma, [min, 1]); else if (++h[1] > US_MAX()) {
      if (h[1] === US_MAX() + 1) await log(pool, 'app:' + ma, 'hoi_trang_thai_bi_chan', ma, { ung_dung: ma, gioi_han_phut: US_MAX() }, '');
      return no(rep, 429, 'rate_limited', 'Hỏi trạng thái quá nhiều — thử lại sau 1 phút.');
    }
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(ten)) return no(rep, 400, 'error', 'Tên đăng nhập không hợp lệ.');
    const u = await userApp(ma, 'n.ten_dang_nhap=$2::citext', ten);
    const status = !u ? 'not_found' : !u.vai_tro ? 'no_access' : stateErr(u) ? 'locked' : u.buoc_doi_mk ? 'must_change' : 'ok';
    const lk = ma + '|' + ten.toLowerCase() + '|' + status, now = Date.now();
    if (!(usLogged.get(lk) > now - 600e3)) {
      if (usLogged.size > 20000) usLogged.clear();
      usLogged.set(lk, now);
      await log(pool, 'app:' + ma, 'hoi_trang_thai', ten, { ung_dung: ma, ket_qua: status }, '');
    }
    return { status, vai_tro: status === 'ok' ? u.vai_tro : null };
  });
  iapp.post('/internal/auth/exchange', async (req, rep) => {
    const ma = req.appRow.ma, code = String((req.body || {}).ma || '');
    if (!/^[A-Za-z0-9_-]{30,60}$/.test(code)) return no(rep, 400, 'error', 'Mã không hợp lệ.');
    // dùng 1 lần: xoá ngay — CHỈ khi mã thuộc đúng app gọi (app khác đem mã đến đổi thì mã vẫn còn cho app chủ)
    const r = (await pool.query('DELETE FROM ma_mot_lan WHERE ma_bam=$1 AND ung_dung=$2 RETURNING ung_dung, nguoi_dung_id, het_han > now() AS con_han, ip', [sha(code), ma])).rows[0];
    if (!r || !r.con_han) return no(rep, 400, 'error', 'Mã đã dùng, hết hạn hoặc không thuộc app này.');
    const u = await userApp(ma, 'n.id=$2', r.nguoi_dung_id);
    if (!u || !u.vai_tro || stateErr(u) || u.buoc_doi_mk) return no(rep, 403, 'no_access', 'Tài khoản không còn quyền dùng app này.');
    return issue(rep, ma, u, req.appRow, r.ip, 'dang_nhap_chung');
  });

  // ── TRANG ĐĂNG NHẬP CHUNG (công khai) ──
  app.get('/sso/app', async (req, rep) => {
    const q = req.query || {}, a = await getApp(q.app);
    if (!a || a.ma === 'taikhoan' || a.trang_thai !== 'bat') return no(rep, 404, 'error', 'App không tồn tại hoặc chưa bật.');
    if (!allowedReturn(a, q.quay_ve)) return no(rep, 400, 'error', 'Địa chỉ quay về không thuộc app ' + a.ma + ' — đã chặn.');
    return { status: 'ok', app: { ma: a.ma, ten: a.ten } };
  });
  app.post('/sso/login', async (req, rep) => {
    const o = req.headers.origin;
    if (!o || !origins.has(o)) return no(rep, 403, 'forbidden', 'Nguồn yêu cầu không hợp lệ.');
    const b = req.body || {}, a = await getApp(b.app), ip = ipOf(req);
    if (!a || a.ma === 'taikhoan' || a.trang_thai !== 'bat') return no(rep, 404, 'error', 'App không tồn tại hoặc chưa bật.');
    if (!allowedReturn(a, b.quay_ve)) return no(rep, 400, 'error', 'Địa chỉ quay về không thuộc app ' + a.ma + ' — đã chặn.');
    let u = await passwordCheck(req, rep, a.ma, b.ten, b.matKhau, ip); if (!u) return;
    if (u.buoc_doi_mk) {
      if (!b.matKhauMoi) return { status: 'must_change_password', message: 'Mật khẩu tạm — đặt mật khẩu mới (≥ 8 ký tự, có chữ và số).' };
      const pe = acc.checkPolicy(b.matKhauMoi); if (pe) return no(rep, 400, 'error', pe);
      if (String(b.matKhauMoi) === String(b.matKhau)) return no(rep, 400, 'error', 'Mật khẩu mới phải khác mật khẩu cũ.');
      await tx(async c => {
        await c.query('UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=false, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3 WHERE id=$1', [u.id, acc.hashPassword(b.matKhauMoi), u.ten_dang_nhap]);
        await log(c, u.ten_dang_nhap, 'doi_mk', u.ten_dang_nhap, { ung_dung: a.ma, cach: 'dang_nhap_chung' }, ip);
      });
    }
    const code = crypto.randomBytes(32).toString('base64url');
    await pool.query("DELETE FROM ma_mot_lan WHERE het_han < now()");
    await pool.query(`INSERT INTO ma_mot_lan(ma_bam, ung_dung, nguoi_dung_id, quay_ve, het_han, ip) VALUES ($1,$2,$3,$4, now() + interval '${CODE_TTL}', $5)`, [sha(code), a.ma, u.id, String(b.quay_ve), ip]);
    const url = new URL(String(b.quay_ve)); url.searchParams.set('ma', code);
    return { status: 'ok', chuyen: url.toString() };
  });
}

module.exports = { setup, allowedReturn, cleanAppConfig, APP_RX };
