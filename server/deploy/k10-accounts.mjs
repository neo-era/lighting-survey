// K10 — app quản trị tài khoản trên máy chủ thật (https://taikhoan.lavipco.com/):
// quản trị (tài khoản kiểm thử qt.kiemthu) tạo "kiemthu.ks" quyền khaosat → đăng nhập khaosat được → khoá → không được
// → mở khoá + đặt lại mật khẩu → mật khẩu mới được, cũ không → xoá. Mật khẩu chỉ nằm trong bộ nhớ, không in ra.
import { chromium } from 'playwright';
import fs from 'fs';
const ADMIN = process.env.ADMIN_URL || 'https://taikhoan.lavipco.com/';
const KS = 'https://khaosat.lavipco.com';
const pw = fs.readFileSync('/run/qtpw', 'utf8').trim();
const out = { steps: {}, errors: [] };
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();   // cỡ điện thoại
let promptValue = '';
page.on('dialog', d => (d.type() === 'prompt' ? d.accept(promptValue) : d.accept()));
page.on('pageerror', e => out.errors.push(String(e)));
// Trang quản trị có CSP default-src 'self' (chặn gọi sang miền khác) → đăng nhập khaosat từ một trang riêng mở trên chính khaosat.
const ksPage = await (await b.newContext()).newPage();
await ksPage.goto(KS + '/', { waitUntil: 'domcontentloaded' });
const ksLogin = (u, p) => ksPage.evaluate(async ([u, p]) => {
  const r = await fetch('/api/gas', { method: 'POST', body: JSON.stringify({ action: 'login', username: u, password: p }) }).then(r => r.json());
  return { status: r.status, msg: r.message || '' };
}, [u, p]);
try {
  await page.goto(ADMIN, { waitUntil: 'networkidle' });
  await page.fill('#fLogin [name=username]', 'qt.kiemthu'); await page.fill('#fLogin [name=password]', pw);
  await page.click('#fLogin button[type=submit]');
  await page.waitForSelector('#vMain:not([hidden])', { timeout: 15000 });
  out.steps.dangNhapQuanTri = true;
  // tạo kiemthu.ks quyền khaosat (user, địa bàn Hung)
  await page.click('#btnNew');
  await page.fill('#fUser [name=ten_dang_nhap]', 'kiemthu.ks'); await page.fill('#fUser [name=ho_ten]', 'Kiểm thử K10');
  await page.check('.app[data-app=khaosat] .on'); await page.selectOption('.app[data-app=khaosat] .vai', 'user');
  await page.check('.app[data-app=khaosat] .vung[value=Hung]');
  await page.click('#btnSave');
  await page.waitForSelector('#dPw[open]', { timeout: 15000 });
  const p1 = (await page.textContent('#tmpPw')).trim(); await page.click('#btnPwOk');
  out.steps.taoTaiKhoan = /^[A-Za-z0-9]{12}$/.test(p1);
  await page.waitForTimeout(500);
  out.steps.dangNhapKhaosat = await ksLogin('kiemthu.ks', p1);
  // khoá
  const openRow = async () => { await page.fill('#q', 'kiemthu.ks'); await page.waitForTimeout(800); await page.click('#list .u'); await page.waitForSelector('#dUser[open]'); };
  await openRow(); promptValue = 'kiểm thử K10'; await page.click('#aLock'); await page.waitForTimeout(1200);
  out.steps.sauKhoa = await ksLogin('kiemthu.ks', p1);
  // mở khoá + đặt lại mật khẩu
  await page.click('#aUnlock'); await page.waitForTimeout(1200);
  await page.click('#aReset'); await page.waitForSelector('#dPw[open]', { timeout: 15000 });
  const p2 = (await page.textContent('#tmpPw')).trim(); await page.click('#btnPwOk');
  out.steps.matKhauMoi = await ksLogin('kiemthu.ks', p2);
  out.steps.matKhauCu = await ksLogin('kiemthu.ks', p1);
  await page.screenshot({ path: '/out/k10-quan-tri.png' });
  // xoá (đã từng đăng nhập → gõ lại tên để xác nhận)
  await page.waitForTimeout(500);
  if (!(await page.isVisible('#dUser[open]'))) await openRow();
  promptValue = 'kiemthu.ks'; await page.click('#aDel'); await page.waitForTimeout(1500);
  await page.fill('#q', 'kiemthu.ks'); await page.waitForTimeout(1000);
  out.steps.sauXoa = { conTrongDanhSach: await page.$$eval('#list .u', x => x.length), dangNhap: await ksLogin('kiemthu.ks', p2) };
} catch (e) { out.errors.push(String(e)); await page.screenshot({ path: '/out/k10-loi.png' }).catch(() => {}); }
await b.close();
console.log(JSON.stringify(out));
