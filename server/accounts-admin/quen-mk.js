// "Quên mật khẩu?" — tự lấy lại mật khẩu qua email (taikhoan.lavipco.com/quen-mk → mail → /dat-lai-mk?ma=…).
//  - Luôn trả CÙNG một thông báo (có/không có tài khoản, có/không có email, bị khoá, bị giới hạn) → không dò được tài khoản;
//    việc tra cứu + gửi mail chạy SAU khi đã trả lời (thời gian trả lời như nhau).
//  - Mã đặt lại: 32 byte ngẫu nhiên, chỉ lưu băm SHA-256, hạn 30 phút, dùng 1 lần, gắn phien_ban người dùng
//    (đổi MK / khoá / đặt lại → mã cũ vô hiệu). Tài khoản khoá/hết hạn không đặt lại được.
//  - Giới hạn: 3 yêu cầu/giờ/tài khoản, 20/giờ/IP (FORGOT_IP_MAX); mã sai 30 lần/giờ/IP → 429.
//  - Gửi mail: accounts-admin KHÔNG ra Internet. Nó gọi bộ gửi mail acc-mailer (accounts/mailer.js, mạng apps + egress,
//    không có quyền CSDL, chỉ giữ mật khẩu ứng dụng Gmail) qua mạng nội bộ; acc-mailer chỉ nhận đúng mẫu thư đặt lại mật khẩu.
'use strict';
const crypto = require('crypto');

const MSG = 'Nếu tài khoản có email, đường link đặt lại mật khẩu đã được gửi (có hạn 30 phút). Kiểm tra cả hộp thư Spam.';
const CODE_TTL = '30 minutes', U_MAX = 3, MI_MAX = 30, WIN = '1 hour';
const CODE_RX = /^[A-Za-z0-9_-]{40,60}$/, USER_RX = /^[A-Za-z0-9._-]{2,40}$/;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const maskEmail = e => { const [a, d] = String(e).split('@'); return (a || '').slice(0, 2) + '***@' + (d || ''); };

function httpMailer(ctx) {
  const url = () => (ctx.mailerUrl || process.env.MAILER_URL || 'http://acc-mailer:3102').replace(/\/+$/, '');
  const key = () => ctx.mailerKey || ctx.acc.readSecret('ACC_MAILER_KEY', '');
  const f = ctx.fetch || fetch;
  return {
    async status() {
      try {
        const r = await f(url() + '/status', { headers: { 'x-mailer-key': key() }, signal: AbortSignal.timeout(3000) });
        const j = await r.json(); return { cau_hinh: !!(r.ok && j.cau_hinh), lien_lac: r.ok };
      } catch (e) { return { cau_hinh: false, lien_lac: false }; }
    },
    async send(m) {
      try {
        const r = await f(url() + '/gui', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mailer-key': key() }, body: JSON.stringify(m), signal: AbortSignal.timeout(30000) });
        const j = await r.json().catch(() => ({}));
        return { status: j.status || (r.ok ? 'ok' : 'error'), message: j.message };
      } catch (e) { return { status: 'khong_lien_lac', message: String(e.message || e) }; }
    },
  };
}

function setup(app, ctx) {
  const { pool, acc, origins, ipOf, tx } = ctx;
  const base = () => String(ctx.publicUrl || process.env.PUBLIC_URL || 'https://taikhoan.lavipco.com').replace(/\/+$/, '');
  const IP_MAX = () => Number(process.env.FORGOT_IP_MAX || 20);
  const mailer = ctx.mailer || httpMailer(ctx);
  const count = async k => Number((await pool.query(`SELECT count(*) n FROM quen_mk_dem WHERE khoa=$1 AND luc > now() - interval '${WIN}'`, [k])).rows[0].n);
  const hit = async k => {
    await pool.query('INSERT INTO quen_mk_dem(khoa) VALUES ($1)', [String(k).slice(0, 100)]);
    await pool.query(`DELETE FROM quen_mk_dem WHERE luc < now() - interval '${WIN}'`);
  };
  const no = (rep, code, message, status = 'error') => rep.code(code).send({ status, message });
  const originOk = req => { const o = req.headers.origin; return !!o && origins.has(o); };
  const expired = u => !!(u.het_han && new Date(u.het_han.getTime() + 24 * 3600e3) < new Date());

  // việc chạy sau khi đã trả lời — test chờ bằng app.quenMkIdle()
  const pending = new Set();
  const later = fn => { const p = Promise.resolve().then(fn).catch(e => console.error('quen-mk:', e && e.message)).finally(() => pending.delete(p)); pending.add(p); };
  app.quenMkIdle = async () => { while (pending.size) await Promise.all([...pending]); };
  app.addHook('onClose', async () => app.quenMkIdle());

  async function handleRequest(id, ip) {
    const users = id.includes('@')
      ? (await pool.query("SELECT * FROM nguoi_dung WHERE email <> '' AND lower(email)=lower($1) ORDER BY ten_dang_nhap LIMIT 5", [id])).rows
      : USER_RX.test(id) ? (await pool.query('SELECT * FROM nguoi_dung WHERE ten_dang_nhap=$1::citext', [id])).rows : [];
    if (!users.length) return acc.log(pool, '?', 'quen_mk_yeu_cau', id.slice(0, 60), { ket_qua: 'khong_co_tai_khoan' }, ip);
    for (const u of users) {
      if (u.trang_thai !== 'hoat_dong' || expired(u) || !u.email) {
        await acc.log(pool, u.ten_dang_nhap, 'quen_mk_yeu_cau', u.ten_dang_nhap, { ket_qua: u.trang_thai !== 'hoat_dong' ? 'tai_khoan_khoa' : expired(u) ? 'het_han' : 'khong_co_email' }, ip);
        continue;
      }
      if (await count('u:' + u.id) >= U_MAX) { await acc.log(pool, u.ten_dang_nhap, 'quen_mk_bi_chan', u.ten_dang_nhap, { ly_do: 'tai_khoan', gioi_han_gio: U_MAX }, ip); continue; }
      await hit('u:' + u.id);
      const code = crypto.randomBytes(32).toString('base64url');
      await pool.query('DELETE FROM ma_dat_lai_mk WHERE het_han < now()');
      await pool.query(`INSERT INTO ma_dat_lai_mk(ma_bam, nguoi_dung_id, phien_ban, het_han, ip) VALUES ($1,$2,$3, now() + interval '${CODE_TTL}', $4)`, [sha(code), u.id, u.phien_ban, ip]);
      const r = await mailer.send({ to: u.email, ten: u.ten_dang_nhap, ho_ten: u.ho_ten || '', link: base() + '/dat-lai-mk?ma=' + code });
      const viec = r.status === 'ok' ? 'quen_mk_da_gui' : r.status === 'chua_cau_hinh' ? 'quen_mk_chua_gui' : 'quen_mk_loi_gui';
      if (r.status !== 'ok') await pool.query('DELETE FROM ma_dat_lai_mk WHERE ma_bam=$1', [sha(code)]);   // không gửi được → không để mã treo
      await acc.log(pool, u.ten_dang_nhap, viec, u.ten_dang_nhap, { email: maskEmail(u.email), ...(r.status === 'ok' || r.status === 'chua_cau_hinh' ? {} : { loi: String(r.message || r.status).slice(0, 200) }) }, ip);
    }
  }

  app.post('/quen-mk/yeu-cau', async (req, rep) => {
    if (!originOk(req)) return no(rep, 403, 'Nguồn yêu cầu không hợp lệ.', 'forbidden');
    const id = String((req.body || {}).ten || '').trim().slice(0, 120), ip = ipOf(req);
    if (!id) return no(rep, 400, 'Nhập tên đăng nhập hoặc email.');
    if (await count('ip:' + ip) >= IP_MAX()) {
      if (await count('ipb:' + ip) === 0) { await hit('ipb:' + ip); await acc.log(pool, '?', 'quen_mk_bi_chan', '', { ly_do: 'ip', gioi_han_gio: IP_MAX() }, ip); }
      return { status: 'ok', message: MSG };
    }
    await hit('ip:' + ip);
    later(() => handleRequest(id, ip));
    return { status: 'ok', message: MSG };
  });

  // mã còn hiệu lực? → trả người dùng (nếu có), trong giao dịch khoá dòng mã khi forUpdate
  async function codeRow(c, code, forUpdate) {
    const r = (await c.query(`SELECT m.ma_bam, m.het_han > now() AS con_han, m.phien_ban AS m_pb, n.* FROM ma_dat_lai_mk m JOIN nguoi_dung n ON n.id=m.nguoi_dung_id
      WHERE m.ma_bam=$1${forUpdate ? ' FOR UPDATE OF m' : ''}`, [sha(code)])).rows[0];
    if (!r || !r.con_han || Number(r.m_pb) !== Number(r.phien_ban) || r.trang_thai !== 'hoat_dong' || expired(r)) return null;
    return r;
  }
  const BADCODE = 'Đường link không hợp lệ, đã dùng hoặc đã hết hạn — yêu cầu link mới tại trang Quên mật khẩu.';
  async function guardCode(req, rep) {
    const ip = ipOf(req);
    if (await count('mi:' + ip) >= MI_MAX) { no(rep, 429, 'Thử quá nhiều lần — thử lại sau 1 giờ.'); return false; }
    return true;
  }
  async function badCode(req, rep) { await hit('mi:' + ipOf(req)); return no(rep, 400, BADCODE, 'invalid'); }

  app.post('/quen-mk/kiem', async (req, rep) => {
    if (!originOk(req)) return no(rep, 403, 'Nguồn yêu cầu không hợp lệ.', 'forbidden');
    if (!(await guardCode(req, rep))) return;
    const code = String((req.body || {}).ma || '');
    const u = CODE_RX.test(code) ? await codeRow(pool, code, false) : null;
    if (!u) return badCode(req, rep);
    return { status: 'ok', ten: u.ten_dang_nhap };
  });

  app.post('/quen-mk/dat', async (req, rep) => {
    if (!originOk(req)) return no(rep, 403, 'Nguồn yêu cầu không hợp lệ.', 'forbidden');
    if (!(await guardCode(req, rep))) return;
    const b = req.body || {}, code = String(b.ma || ''), ip = ipOf(req);
    if (!CODE_RX.test(code)) return badCode(req, rep);
    const pe = acc.checkPolicy(b.matKhauMoi); if (pe) return no(rep, 400, pe);
    let out = null;
    try {
      out = await tx(async c => {
        const u = await codeRow(c, code, true);
        if (!u) { const e = new Error('bad'); e.badCode = true; throw e; }
        if (acc.verifyPassword(String(b.matKhauMoi), u.mat_khau_bam)) { const e = new Error('Mật khẩu mới phải khác mật khẩu cũ.'); e.user400 = true; throw e; }
        await c.query('UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=false, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3 WHERE id=$1', [u.id, acc.hashPassword(b.matKhauMoi), u.ten_dang_nhap]);
        await c.query('DELETE FROM ma_dat_lai_mk WHERE nguoi_dung_id=$1', [u.id]);            // mã này + mọi mã khác của người đó
        await c.query('DELETE FROM phien_quan_tri WHERE nguoi_dung_id=$1', [u.id]);           // đăng xuất trang quản trị
        await c.query('DELETE FROM dang_nhap_sai WHERE khoa=$1', [('u:' + String(u.ten_dang_nhap).toLowerCase()).slice(0, 100)]);
        await acc.log(c, u.ten_dang_nhap, 'quen_mk', u.ten_dang_nhap, { cach: 'email' }, ip);
        return u.ten_dang_nhap;
      });
    } catch (e) {
      if (e.badCode) return badCode(req, rep);
      if (e.user400) return no(rep, 400, e.message);
      throw e;
    }
    return { status: 'ok', ten: out, message: 'Đã đặt mật khẩu mới. Mọi phiên đăng nhập cũ ở các app đã bị đăng xuất.' };
  });

  // trang quản trị: cảnh báo khi chưa cấu hình gửi mail (preHandler /api đã kiểm phiên quản trị)
  app.get('/api/mail-status', async () => ({ status: 'ok', ...(await mailer.status()) }));
}

module.exports = { setup, MSG, httpMailer };
