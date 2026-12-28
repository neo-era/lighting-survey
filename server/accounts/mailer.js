// acc-mailer — bộ gửi mail nhỏ của taikhoan (chỉ thư "đặt lại mật khẩu").
// Chạy ở mạng apps + egress (ra smtp.gmail.com:465 qua luật LVP-EGRESS); KHÔNG có quyền CSDL, chỉ giữ mật khẩu ứng dụng Gmail
// (secrets acc_smtp_user, acc_smtp_app_password). accounts-admin gọi qua mạng nội bộ kèm x-mailer-key (secret acc_mailer_key).
// Chỉ nhận đúng mẫu: người nhận 1 email, tên đăng nhập, link https://taikhoan.lavipco.com/dat-lai-mk?ma=<mã> → không thành chỗ chuyển thư rác.
'use strict';
const crypto = require('crypto');
const Fastify = require('fastify');
const { readSecret } = require('./lib');

const EMAIL_RX = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/, USER_RX = /^[A-Za-z0-9._-]{2,40}$/;
const safeEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

function buildMail(m, from) {
  const chao = m.ho_ten ? `Chào ${m.ho_ten} (${m.ten}),` : `Chào ${m.ten},`;
  return {
    from: `"Tài khoản LAVIPCO" <${from}>`, to: m.to,
    subject: 'Đặt lại mật khẩu tài khoản LAVIPCO',
    text: `${chao}

Có yêu cầu đặt lại mật khẩu cho tài khoản "${m.ten}" trên hệ thống LAVIPCO (taikhoan.lavipco.com).
Bấm vào đường link dưới đây để đặt mật khẩu mới (link có hạn 30 phút và chỉ dùng được 1 lần):

${m.link}

Đặt xong, mọi phiên đăng nhập cũ ở các app (khảo sát, kế hoạch, chấm công…) sẽ bị đăng xuất.
Nếu anh/chị KHÔNG yêu cầu, hãy bỏ qua thư này — mật khẩu hiện tại vẫn giữ nguyên.

Thư gửi tự động, vui lòng không trả lời.
Công ty TNHH Kỹ nghệ Lâm Việt Phát (LAVIPCO)`,
  };
}

function createMailer(opts = {}) {
  const publicUrl = String(opts.publicUrl || process.env.PUBLIC_URL || 'https://taikhoan.lavipco.com').replace(/\/+$/, '');
  const LINK_RX = new RegExp('^' + publicUrl.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '/dat-lai-mk\\?ma=[A-Za-z0-9_-]{40,60}$');
  const key = () => opts.key || readSecret('ACC_MAILER_KEY', '');
  const user = () => String(opts.smtpUser !== undefined ? opts.smtpUser : readSecret('SMTP_USER', '')).trim();
  const pass = () => String(opts.smtpPass !== undefined ? opts.smtpPass : readSecret('SMTP_APP_PASSWORD', '')).replace(/\s+/g, '');   // Google hiện mật khẩu ứng dụng có dấu cách
  const configured = () => !!(user() && pass());
  const HOUR_MAX = Number(process.env.MAILER_HOUR_MAX || 60);
  let hour = [0, 0];
  const transport = () => opts.transport || require('nodemailer').createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: user(), pass: pass() }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });

  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 });
  app.get('/healthz', async () => ({ ok: true }));
  app.addHook('preHandler', async (req, rep) => {
    if (req.url === '/healthz') return;
    if (!key() || !safeEq(req.headers['x-mailer-key'], key())) return rep.code(401).send({ status: 'error', message: 'Khoá không đúng.' });
  });
  app.get('/status', async () => ({ status: 'ok', cau_hinh: configured() }));
  app.post('/gui', async (req, rep) => {
    const b = req.body || {}, m = { to: String(b.to || '').trim(), ten: String(b.ten || ''), ho_ten: String(b.ho_ten || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 120), link: String(b.link || '') };
    if (m.to.length > 120 || !EMAIL_RX.test(m.to) || !USER_RX.test(m.ten) || !LINK_RX.test(m.link)) return rep.code(400).send({ status: 'error', message: 'Thư không đúng mẫu.' });
    if (!configured()) return rep.code(503).send({ status: 'chua_cau_hinh', message: 'Chưa cấu hình SMTP.' });
    const h = Math.floor(Date.now() / 3600e3); if (hour[0] !== h) hour = [h, 0];
    if (++hour[1] > HOUR_MAX) return rep.code(429).send({ status: 'error', message: 'Quá giới hạn thư/giờ.' });
    try { await transport().sendMail(buildMail(m, user())); }
    catch (e) { return rep.code(502).send({ status: 'error', message: 'SMTP: ' + String(e.code || e.responseCode || e.message || e).slice(0, 120) }); }
    return { status: 'ok' };
  });
  return app;
}
module.exports = { createMailer, buildMail };

if (require.main === module) {
  createMailer().listen({ host: '0.0.0.0', port: +(process.env.PORT || 3102) }).then(a => console.log('acc-mailer chạy tại', a)).catch(e => { console.error(e); process.exit(1); });
}
