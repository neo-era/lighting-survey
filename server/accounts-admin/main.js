// App quản trị tài khoản LAVIPCO (taikhoan.lavipco.com) — Fastify + trang tĩnh. Chỉ quản trị viên (quyen_ung_dung taikhoan/quan_tri).
// Bảo mật: phiên cookie HttpOnly+Secure+SameSite=Strict (lưu băm token), CSRF (token phiên + kiểm Origin), chặn dò mật khẩu,
// không bao giờ trả băm mật khẩu; mật khẩu tạm chỉ hiện 1 lần trong phản hồi tạo/đặt lại.
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Fastify = require('fastify');
const { Pool } = require('pg');
const acc = require('../accounts/lib');

const SESSION_H = 8, COOKIE = 'lvp_tk';
const USER_RX = /^[A-Za-z0-9._-]{2,40}$/;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const PUBLIC_COLS = 'n.id, n.ten_dang_nhap, n.ho_ten, n.email, n.so_dien_thoai, n.don_vi, n.chuc_vu, n.trang_thai, n.het_han, n.buoc_doi_mk, n.tao_luc, n.tao_boi, n.sua_luc, n.sua_boi, n.dang_nhap_cuoi, n.ghi_chu';

async function createApp(opts = {}) {
  const pool = new Pool({ connectionString: opts.databaseUrl || acc.readSecret('ACCOUNTS_DATABASE_URL', ''), max: 5 });
  await acc.migrate(pool);
  const secure = opts.insecureCookie ? '' : '; Secure';
  const origins = new Set(String(opts.allowedOrigins || process.env.ALLOWED_ORIGINS || 'https://taikhoan.lavipco.com').split(',').map(s => s.trim()).filter(Boolean));
  const fetchFn = opts.fetch || fetch;
  const lsApi = opts.lsApiUrl || process.env.LS_API_URL || 'http://ls-api:3000';
  const metaKey = () => acc.readSecret('ACCOUNTS_META_KEY', '');   // khoá CHỈ ĐỌC danh mục khaosat (không phải khoá job sheet-import)

  // chặn dò mật khẩu: 5 lần sai / tên đăng nhập / 15 phút; 100 lần / IP / 15 phút (cả văn phòng chung 1 IP).
  // Lưu ở Postgres (bảng dang_nhap_sai): khởi động lại không mất; giữ tối đa FAIL_MAX_ROWS dòng.
  const WIN = '15 minutes', U_MAX = 5, IP_MAX = Number(process.env.LOGIN_IP_MAX || 100), FAIL_MAX_ROWS = 50000;
  const fkey = (kind, v) => (kind + ':' + String(v || '')).slice(0, 100);
  const failCount = async k => Number((await pool.query(`SELECT count(*) n FROM dang_nhap_sai WHERE khoa=$1 AND luc > now() - interval '${WIN}'`, [k])).rows[0].n);
  const failAdd = async (...ks) => {
    for (const k of ks) await pool.query('INSERT INTO dang_nhap_sai(khoa) VALUES ($1)', [k]);
    await pool.query(`DELETE FROM dang_nhap_sai WHERE luc < now() - interval '${WIN}'`);
    await pool.query('DELETE FROM dang_nhap_sai WHERE id <= (SELECT max(id) FROM dang_nhap_sai) - $1', [FAIL_MAX_ROWS]);
  };
  const failClear = k => pool.query('DELETE FROM dang_nhap_sai WHERE khoa=$1', [k]);
  const likeQ = q => '%' + String(q).replace(/[\\%_]/g, m => '\\' + m) + '%';   // tìm theo chữ, % và _ không phải ký tự đại diện

  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 256 * 1024 });
  // POST không có thân (khoá, mở khoá, đăng xuất…) vẫn hợp lệ
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (!body) return done(null, {});
    try { done(null, JSON.parse(body)); } catch (e) { e.statusCode = 400; done(e); }
  });
  app.addHook('onSend', async (req, rep, payload) => {
    rep.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer').header('x-frame-options', 'DENY')
      .header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
      .header('cache-control', 'no-store');
    return payload;
  });
  const cookieOf = req => { const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{20,})')); return m ? m[1] : null; };
  const ipOf = req => String(req.ip || '');

  async function sessionOf(req) {
    const tok = cookieOf(req); if (!tok) return null;
    const q = await pool.query(`SELECT p.csrf, p.het_han AS phien_het_han, ${PUBLIC_COLS}, n.phien_ban, n.mat_khau_bam IS NOT NULL AS co_mk,
        EXISTS (SELECT 1 FROM quyen_ung_dung q WHERE q.nguoi_dung_id=n.id AND q.ung_dung='taikhoan' AND q.vai_tro='quan_tri') AS la_qt
      FROM phien_quan_tri p JOIN nguoi_dung n ON n.id=p.nguoi_dung_id WHERE p.token_bam=$1 AND p.het_han > now()`, [sha(tok)]);
    const s = q.rows[0];
    if (!s || !s.la_qt || s.trang_thai !== 'hoat_dong' || (s.het_han && new Date(s.het_han.getTime() + 24 * 3600e3) < new Date())) return null;
    return { ...s, tokHash: sha(tok) };
  }
  // mọi /api trừ đăng nhập: phải là quản trị đang hoạt động; lệnh ghi: CSRF + Origin
  app.addHook('preHandler', async (req, rep) => {
    if (!req.url.startsWith('/api/') || req.url === '/api/login') return;
    const s = await sessionOf(req);
    if (!s) return rep.code(401).send({ status: 'auth_required', message: 'Cần đăng nhập bằng tài khoản quản trị.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const o = req.headers.origin;
      if (!o || !origins.has(o)) return rep.code(403).send({ status: 'forbidden', message: 'Nguồn yêu cầu không hợp lệ.' });
      const t = String(req.headers['x-csrf-token'] || '');
      if (t.length !== s.csrf.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(s.csrf))) return rep.code(403).send({ status: 'forbidden', message: 'Thiếu/sai mã chống giả mạo (CSRF).' });
    }
    // admin buộc đổi mật khẩu: chỉ được đổi mật khẩu / xem mình / đăng xuất
    if (s.buoc_doi_mk && !['/api/me', '/api/me/password', '/api/logout'].includes(req.url)) return rep.code(403).send({ status: 'must_change_password', message: 'Cần đổi mật khẩu tạm trước.' });
    req.admin = s;
  });

  app.post('/api/login', async (req, rep) => {
    const b = req.body || {}, u = String(b.username || '').trim(), pw = String(b.password || ''), ip = ipOf(req);
    const o = req.headers.origin;
    if (o && !origins.has(o)) return rep.code(403).send({ status: 'forbidden', message: 'Nguồn yêu cầu không hợp lệ.' });
    const ku = fkey('u', u.toLowerCase()), ki = fkey('ip', ip);
    if (await failCount(ku) >= U_MAX || await failCount(ki) >= IP_MAX) {
      await acc.log(pool, u || '?', 'dang_nhap_bi_chan', u, { ung_dung: 'taikhoan' }, ip);
      return rep.code(429).send({ status: 'error', message: 'Sai quá nhiều lần — thử lại sau 15 phút.' });
    }
    const q = await pool.query(`SELECT n.*, EXISTS (SELECT 1 FROM quyen_ung_dung q WHERE q.nguoi_dung_id=n.id AND q.ung_dung='taikhoan' AND q.vai_tro='quan_tri') AS la_qt
      FROM nguoi_dung n WHERE n.ten_dang_nhap=$1`, [u]);
    const n = q.rows[0];
    const ok = n ? acc.verifyPassword(pw, n.mat_khau_bam) : (acc.verifyPassword(pw, 'pbkdf2sha256$10000$x$y'), false);
    if (!ok || !n.la_qt || n.trang_thai !== 'hoat_dong' || (n.het_han && new Date(n.het_han.getTime() + 24 * 3600e3) < new Date())) {
      await failAdd(ku, ki);
      await acc.log(pool, u || '?', 'dang_nhap_sai', u, { ung_dung: 'taikhoan' }, ip);
      return rep.code(401).send({ status: 'error', message: 'Sai tên đăng nhập hoặc mật khẩu, hoặc không có quyền quản trị.' });
    }
    await failClear(ku);
    const tok = crypto.randomBytes(32).toString('base64url'), csrf = crypto.randomBytes(24).toString('base64url');
    await pool.query("INSERT INTO phien_quan_tri(token_bam, nguoi_dung_id, csrf, het_han, ip) VALUES ($1,$2,$3, now() + $4::interval, $5)", [sha(tok), n.id, csrf, SESSION_H + ' hours', ip]);
    await pool.query("DELETE FROM phien_quan_tri WHERE het_han < now()");
    await acc.log(pool, n.ten_dang_nhap, 'dang_nhap', n.ten_dang_nhap, { ung_dung: 'taikhoan' }, ip);
    rep.header('set-cookie', `${COOKIE}=${tok}; Path=/; HttpOnly${secure}; SameSite=Strict; Max-Age=${SESSION_H * 3600}`);
    return { status: 'ok', csrf, buoc_doi_mk: n.buoc_doi_mk };
  });
  app.post('/api/logout', async (req, rep) => {
    await pool.query('DELETE FROM phien_quan_tri WHERE token_bam=$1', [req.admin.tokHash]);
    rep.header('set-cookie', `${COOKIE}=; Path=/; HttpOnly${secure}; SameSite=Strict; Max-Age=0`);
    return { status: 'ok' };
  });
  app.get('/api/me', async req => ({ status: 'ok', csrf: req.admin.csrf, user: pub(req.admin) }));
  app.post('/api/me/password', async (req, rep) => {
    const b = req.body || {}, s = req.admin;
    const cur = (await pool.query('SELECT mat_khau_bam FROM nguoi_dung WHERE id=$1', [s.id])).rows[0];
    if (!acc.verifyPassword(String(b.current || ''), cur.mat_khau_bam)) return rep.code(400).send({ status: 'error', message: 'Mật khẩu hiện tại không đúng.' });
    const err = acc.checkPolicy(b.newPassword); if (err) return rep.code(400).send({ status: 'error', message: err });
    if (String(b.newPassword) === String(b.current)) return rep.code(400).send({ status: 'error', message: 'Mật khẩu mới phải khác mật khẩu cũ.' });
    await tx(async c => {
      await c.query('UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=false, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3 WHERE id=$1', [s.id, acc.hashPassword(b.newPassword), s.ten_dang_nhap]);
      await c.query('DELETE FROM phien_quan_tri WHERE nguoi_dung_id=$1 AND token_bam<>$2', [s.id, s.tokHash]);
      await acc.log(c, s.ten_dang_nhap, 'doi_mk', s.ten_dang_nhap, {}, ipOf(req));
    });
    return { status: 'ok' };
  });

  async function tx(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); const r = await fn(c); await acc.bump(c); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const pub = r => { const o = {}; for (const k of ['id', 'ten_dang_nhap', 'ho_ten', 'email', 'so_dien_thoai', 'don_vi', 'chuc_vu', 'trang_thai', 'het_han', 'buoc_doi_mk', 'tao_luc', 'tao_boi', 'sua_luc', 'sua_boi', 'dang_nhap_cuoi', 'ghi_chu']) o[k] = r[k] instanceof Date ? (k === 'het_han' ? new Date(r[k].getTime() + 7 * 3600e3).toISOString().slice(0, 10) : r[k].toISOString()) : (r[k] === undefined ? null : r[k]); return o; };
  async function quyenOf(ids) {
    const q = await pool.query('SELECT nguoi_dung_id, ung_dung, vai_tro, nhom, vung FROM quyen_ung_dung WHERE nguoi_dung_id = ANY($1::uuid[]) ORDER BY ung_dung', [ids]);
    const m = new Map(); for (const r of q.rows) { if (!m.has(r.nguoi_dung_id)) m.set(r.nguoi_dung_id, []); m.get(r.nguoi_dung_id).push({ ung_dung: r.ung_dung, vai_tro: r.vai_tro, nhom: r.nhom, vung: r.vung }); }
    return m;
  }
  const FIELDS = { ho_ten: 120, email: 120, so_dien_thoai: 20, don_vi: 120, chuc_vu: 80, ghi_chu: 500 };
  function cleanFields(b) {
    const out = {};
    for (const [k, max] of Object.entries(FIELDS)) if (b[k] !== undefined) { const v = String(b[k] || '').trim(); if (v.length > max) throw new Error(k + ' quá dài'); out[k] = v; }
    if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) throw new Error('Email không hợp lệ');
    if (out.so_dien_thoai && !/^[0-9 +().-]{0,20}$/.test(out.so_dien_thoai)) throw new Error('Số điện thoại không hợp lệ');
    if (b.het_han !== undefined) { const v = String(b.het_han || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Hết hạn dạng yyyy-mm-dd'); out.het_han = v || null; }
    return out;
  }
  const bad = (rep, e, code = 400) => rep.code(code).send({ status: 'error', message: e.message || String(e) });

  // ── danh mục app + vai trò/nhóm/địa bàn khaosat ──
  // ls-api xử lý tuần tự: vừa khởi động lại hoặc khi job nhập Sheet đang chạy (35–60 s) có thể trả chậm.
  // Có bản tốt gần nhất (danh_muc_tam) → trả ngay, làm mới nền nếu cũ hơn 1 phút; chưa có → chờ tối đa 25 s.
  let metaRefreshing = null;
  async function fetchMeta() {
    try {
      const r = await fetchFn(lsApi + '/internal/khaosat-meta', { headers: { 'x-meta-key': metaKey() }, signal: AbortSignal.timeout(Number(process.env.META_TIMEOUT_MS || 25000)) });
      if (r.ok) {
        const m = await r.json();
        if (m && Array.isArray(m.roles)) {
          await pool.query("INSERT INTO danh_muc_tam(k, v) VALUES ('khaosat', $1) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v, luc=now()", [JSON.stringify(m)]);
          return m;
        }
      }
    } catch (e) { /* ls-api bận / chưa chạy */ }
    return null;
  }
  async function khaosatMeta() {
    const c = (await pool.query("SELECT v, luc < now() - interval '1 minute' AS cu FROM danh_muc_tam WHERE k='khaosat'")).rows[0];
    if (c) {
      if (c.cu && !metaRefreshing) metaRefreshing = fetchMeta().finally(() => { metaRefreshing = null; });
      return c.v;
    }
    return (await fetchMeta()) || null;
  }
  app.addHook('onClose', async () => { if (metaRefreshing) await metaRefreshing.catch(() => {}); });
  // ── danh mục app + API đăng nhập nội bộ + trang đăng nhập chung (apps-sso.js) ──
  const iapp = Fastify({ logger: false, bodyLimit: 64 * 1024 });   // cổng NỘI BỘ (mạng apps) — Caddy không chuyển tiếp
  iapp.get('/healthz', async () => ({ ok: true }));
  const ctx = { pool, acc, fkey, failCount, failAdd, failClear, khaosatMeta, log: acc.log, tx, origins, ipOf, keyDir: opts.appKeysDir, tokenSecret: opts.tokenSecret };
  require('./apps-sso').setup(app, iapp, ctx);
  require('./quen-mk').setup(app, { ...ctx, mailer: opts.mailer, mailerUrl: opts.mailerUrl, mailerKey: opts.mailerKey, publicUrl: opts.publicUrl, fetch: opts.mailerFetch });
  const checkQuyen = (ma, b) => ctx.checkQuyen(ma, b);
  app.internal = iapp;
  app.addHook('onClose', async () => iapp.close());

  // ── người dùng ──
  app.get('/api/users', async req => {
    const q = String((req.query || {}).q || '').trim(), ma = String((req.query || {}).app || '').trim().slice(0, 40);
    // app=<mã>: chỉ người có quyền app đó; app=-: người chưa có quyền app nào
    const r = await pool.query(`SELECT ${PUBLIC_COLS} FROM nguoi_dung n WHERE ($1 = '' OR n.ten_dang_nhap::text ILIKE $2 OR n.ho_ten ILIKE $2
      OR n.email ILIKE $2 OR n.so_dien_thoai ILIKE $2 OR n.don_vi ILIKE $2)
      AND ($3 = '' OR ($3 = '-' AND NOT EXISTS (SELECT 1 FROM quyen_ung_dung q WHERE q.nguoi_dung_id=n.id))
           OR EXISTS (SELECT 1 FROM quyen_ung_dung q WHERE q.nguoi_dung_id=n.id AND q.ung_dung=$3)) ORDER BY n.ten_dang_nhap LIMIT 1000`, [q, likeQ(q), ma]);
    const qm = await quyenOf(r.rows.map(x => x.id));
    return { status: 'ok', users: r.rows.map(x => ({ ...pub(x), quyen: qm.get(x.id) || [] })) };
  });
  const getUser = async id => {
    if (!acc.isUuid(String(id))) return null;
    const r = (await pool.query(`SELECT ${PUBLIC_COLS} FROM nguoi_dung n WHERE id=$1`, [id])).rows[0]; if (!r) return null;
    return { ...pub(r), quyen: (await quyenOf([id])).get(id) || [] };
  };
  app.get('/api/users/:id', async (req, rep) => { const u = await getUser(req.params.id); return u ? { status: 'ok', user: u } : rep.code(404).send({ status: 'error', message: 'Không tìm thấy' }); });
  app.post('/api/users', async (req, rep) => {
    const b = req.body || {}, s = req.admin, user = String(b.ten_dang_nhap || '').trim();
    if (!USER_RX.test(user)) return bad(rep, new Error('Tên đăng nhập 2–40 ký tự: chữ không dấu, số, . _ -'));
    let f, quyen = [];
    try {
      f = cleanFields(b);
      for (const qq of (Array.isArray(b.quyen) ? b.quyen : [])) quyen.push({ ung_dung: String(qq.ung_dung), ...(await checkQuyen(String(qq.ung_dung), qq)) });
    } catch (e) { return bad(rep, e); }
    if ((await pool.query('SELECT 1 FROM nguoi_dung WHERE ten_dang_nhap=$1', [user])).rowCount) return bad(rep, new Error('Tên đăng nhập đã có: ' + user), 409);
    const pw = b.mat_khau ? String(b.mat_khau) : acc.tempPassword();
    const pe = acc.checkPolicy(pw); if (pe) return bad(rep, new Error(pe));
    const id = crypto.randomUUID();
    await tx(async c => {
      await c.query(`INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, email, so_dien_thoai, don_vi, chuc_vu, ghi_chu, het_han, mat_khau_bam, buoc_doi_mk, tao_boi, sua_boi)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,$11)`, [id, user, f.ho_ten || '', f.email || '', f.so_dien_thoai || '', f.don_vi || '', f.chuc_vu || '', f.ghi_chu || '', f.het_han || null, acc.hashPassword(pw), s.ten_dang_nhap]);
      for (const qq of quyen) await c.query('INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, nhom, vung) VALUES ($1,$2,$3,$4,$5)', [id, qq.ung_dung, qq.vai_tro, qq.nhom, qq.vung]);
      await acc.log(c, s.ten_dang_nhap, 'tao', user, { ...f, quyen }, ipOf(req));
    });
    return { status: 'ok', user: await getUser(id), mat_khau_tam: pw };
  });
  app.put('/api/users/:id', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    let f; try { f = cleanFields(req.body || {}); } catch (e) { return bad(rep, e); }
    const keys = Object.keys(f); if (!keys.length) return { status: 'ok', user: u };
    await tx(async c => {
      await c.query('UPDATE nguoi_dung SET ' + keys.map((k, i) => `${k}=$${i + 2}`).join(', ') + `, sua_luc=now(), sua_boi=$${keys.length + 2} WHERE id=$1`, [u.id, ...keys.map(k => f[k]), req.admin.ten_dang_nhap]);
      await acc.log(c, req.admin.ten_dang_nhap, 'sua', u.ten_dang_nhap, f, ipOf(req));
    });
    return { status: 'ok', user: await getUser(u.id) };
  });
  async function lastAdminGuard(u, rep) {
    const q = await pool.query(`SELECT count(*)::int n FROM quyen_ung_dung q JOIN nguoi_dung n ON n.id=q.nguoi_dung_id WHERE q.ung_dung='taikhoan' AND n.trang_thai='hoat_dong' AND n.id<>$1`, [u.id]);
    if ((u.quyen || []).some(x => x.ung_dung === 'taikhoan') && q.rows[0].n === 0) { bad(rep, new Error('Không thể — đây là quản trị viên tài khoản cuối cùng.')); return false; }
    return true;
  }
  app.post('/api/users/:id/lock', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    if (u.id === req.admin.id) return bad(rep, new Error('Không tự khoá chính mình.'));
    if (!(await lastAdminGuard(u, rep))) return;
    await tx(async c => {
      await c.query("UPDATE nguoi_dung SET trang_thai='khoa', phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$2 WHERE id=$1", [u.id, req.admin.ten_dang_nhap]);
      await c.query('DELETE FROM phien_quan_tri WHERE nguoi_dung_id=$1', [u.id]);
      await acc.log(c, req.admin.ten_dang_nhap, 'khoa', u.ten_dang_nhap, { ly_do: String((req.body || {}).ly_do || '').slice(0, 200) }, ipOf(req));
    });
    return { status: 'ok', user: await getUser(u.id) };
  });
  app.post('/api/users/:id/unlock', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    await tx(async c => {
      await c.query("UPDATE nguoi_dung SET trang_thai='hoat_dong', sua_luc=now(), sua_boi=$2 WHERE id=$1", [u.id, req.admin.ten_dang_nhap]);
      await acc.log(c, req.admin.ten_dang_nhap, 'mo_khoa', u.ten_dang_nhap, {}, ipOf(req));
    });
    return { status: 'ok', user: await getUser(u.id) };
  });
  app.post('/api/users/:id/reset-password', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    const pw = acc.tempPassword();
    await tx(async c => {
      await c.query('UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=true, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3 WHERE id=$1', [u.id, acc.hashPassword(pw), req.admin.ten_dang_nhap]);
      await c.query('DELETE FROM phien_quan_tri WHERE nguoi_dung_id=$1', [u.id]);
      await acc.log(c, req.admin.ten_dang_nhap, 'dat_lai_mk', u.ten_dang_nhap, { buoc_doi_mk: true }, ipOf(req));
    });
    return { status: 'ok', mat_khau_tam: pw };
  });
  app.delete('/api/users/:id', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    if (u.id === req.admin.id) return bad(rep, new Error('Không tự xoá chính mình.'));
    if (!(await lastAdminGuard(u, rep))) return;
    if (u.dang_nhap_cuoi && (req.query || {}).xacNhan !== u.ten_dang_nhap) return bad(rep, new Error('Tài khoản đã từng đăng nhập — nên KHOÁ để giữ lịch sử. Muốn xoá hẳn: xác nhận bằng tên đăng nhập.'));
    await tx(async c => {
      await c.query('DELETE FROM nguoi_dung WHERE id=$1', [u.id]);
      await acc.log(c, req.admin.ten_dang_nhap, 'xoa', u.ten_dang_nhap, { quyen: u.quyen }, ipOf(req));
    });
    return { status: 'ok' };
  });
  app.put('/api/users/:id/apps/:app', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    let q; try { q = await checkQuyen(req.params.app, req.body || {}); } catch (e) { return bad(rep, e); }
    await tx(async c => {
      await c.query(`INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, nhom, vung) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (nguoi_dung_id, ung_dung) DO UPDATE SET vai_tro=EXCLUDED.vai_tro, nhom=EXCLUDED.nhom, vung=EXCLUDED.vung, sua_luc=now()`, [u.id, req.params.app, q.vai_tro, q.nhom, q.vung]);
      if (req.params.app === 'khaosat') await c.query('UPDATE nguoi_dung SET phien_ban=phien_ban+1 WHERE id=$1', [u.id]);   // quyền mới có hiệu lực ngay
      await acc.log(c, req.admin.ten_dang_nhap, 'gan_quyen', u.ten_dang_nhap, { ung_dung: req.params.app, ...q }, ipOf(req));
    });
    return { status: 'ok', user: await getUser(u.id) };
  });
  app.delete('/api/users/:id/apps/:app', async (req, rep) => {
    const u = await getUser(req.params.id); if (!u) return rep.code(404).send({ status: 'error', message: 'Không tìm thấy' });
    if (req.params.app === 'taikhoan') { if (u.id === req.admin.id) return bad(rep, new Error('Không tự bỏ quyền quản trị của mình.')); if (!(await lastAdminGuard(u, rep))) return; }
    await tx(async c => {
      await c.query('DELETE FROM quyen_ung_dung WHERE nguoi_dung_id=$1 AND ung_dung=$2', [u.id, req.params.app]);
      await c.query('UPDATE nguoi_dung SET phien_ban=phien_ban+1 WHERE id=$1', [u.id]);
      await acc.log(c, req.admin.ten_dang_nhap, 'bo_quyen', u.ten_dang_nhap, { ung_dung: req.params.app }, ipOf(req));
    });
    return { status: 'ok', user: await getUser(u.id) };
  });
  app.get('/api/log', async req => {
    const lim = Math.min(1000, Math.max(1, parseInt((req.query || {}).limit, 10) || 200)), who = String((req.query || {}).doiTuong || '');
    const r = await pool.query("SELECT id, luc, ai, viec, doi_tuong, chi_tiet, ip FROM nhat_ky WHERE $2 = '' OR doi_tuong = $2 ORDER BY id DESC LIMIT $1", [lim, who]);
    return { status: 'ok', items: r.rows.map(x => ({ ...x, id: Number(x.id), luc: x.luc.toISOString() })) };
  });
  app.get('/api/export.xlsx', async (req, rep) => {
    const ExcelJS = require('exceljs');
    const r = await pool.query(`SELECT ${PUBLIC_COLS} FROM nguoi_dung n ORDER BY n.ten_dang_nhap`);
    const qm = await quyenOf(r.rows.map(x => x.id));
    const apps = (await pool.query("SELECT ma FROM ung_dung ORDER BY (ma = 'taikhoan') DESC, ma")).rows.map(x => x.ma);
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Người dùng');
    // mỗi app 1 cột quyền: "vai trò / nhóm … / địa bàn …"
    ws.columns = [['Tên đăng nhập', 22], ['Họ tên', 26], ['Email', 26], ['Điện thoại', 14], ['Đơn vị', 22], ['Chức vụ', 16], ['Trạng thái', 11], ['Hết hạn', 11],
      ['Buộc đổi MK', 11], ...apps.map(m => ['Quyền ' + m, 28]), ['Tạo lúc', 18], ['Tạo bởi', 14], ['Đăng nhập cuối', 18], ['Ghi chú', 30]].map(([header, width]) => ({ header, width }));
    const fmt = d => d ? new Date(d.getTime() + 7 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) : '';
    for (const x of r.rows) {
      const p = pub(x), qs = qm.get(x.id) || [];
      ws.addRow([p.ten_dang_nhap, p.ho_ten, p.email, p.so_dien_thoai, p.don_vi, p.chuc_vu, p.trang_thai === 'khoa' ? 'Khoá' : 'Hoạt động', p.het_han || '', p.buoc_doi_mk ? 'Có' : '',
        ...apps.map(m => { const q = qs.find(y => y.ung_dung === m); return q ? `${q.vai_tro}${q.nhom ? ' / nhóm ' + q.nhom : ''}${q.vung ? ' / địa bàn ' + q.vung : ''}` : ''; }),
        fmt(x.tao_luc), p.tao_boi, fmt(x.dang_nhap_cuoi), p.ghi_chu]);
    }
    ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
    await acc.log(pool, req.admin.ten_dang_nhap, 'xuat_excel', '', { so_dong: r.rows.length }, ipOf(req));
    const buf = await wb.xlsx.writeBuffer();
    return rep.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="nguoi-dung-${new Date().toISOString().slice(0, 10)}.xlsx"`).send(Buffer.from(buf));
  });

  // ── trang tĩnh ──
  const PUB = path.join(__dirname, 'public');
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
  app.get('/dang-nhap', async (req, rep) => rep.type(TYPES['.html']).send(fs.readFileSync(path.join(PUB, 'dang-nhap.html'))));
  app.get('/quen-mk', async (req, rep) => rep.type(TYPES['.html']).send(fs.readFileSync(path.join(PUB, 'quen-mk.html'))));
  app.get('/dat-lai-mk', async (req, rep) => rep.type(TYPES['.html']).send(fs.readFileSync(path.join(PUB, 'dat-lai-mk.html'))));
  app.get('/*', async (req, rep) => {
    let f = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    if (f.includes('..') || !/^[\w.-]+$/.test(f) || !fs.existsSync(path.join(PUB, f))) f = 'index.html';
    return rep.type(TYPES[path.extname(f)] || 'application/octet-stream').send(fs.readFileSync(path.join(PUB, f)));
  });
  app.get('/healthz', async () => { await pool.query('SELECT 1'); return { ok: true }; });
  app.addHook('onClose', async () => pool.end());
  app.pool = pool;
  return app;
}
module.exports = { createApp };

if (require.main === module) {
  createApp().then(async a => {
    console.log('accounts-admin chạy tại', await a.listen({ host: '0.0.0.0', port: +(process.env.PORT || 3100) }));
    console.log('API đăng nhập nội bộ tại', await a.internal.listen({ host: '0.0.0.0', port: +(process.env.INTERNAL_PORT || 3101) }));
  })
    .catch(e => { console.error(e); process.exit(1); });
}
