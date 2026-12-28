// K11 — taikhoan cấp tài khoản cho mọi app (máy chủ thật, màn hình điện thoại): quản trị (qt.kiemthu) bật app kehoach ở thẻ
// Ứng dụng, tạo "kiemthu.ka" có quyền khaosat + kehoach, lọc theo app, mở trang đăng nhập chung kiểm chặn quay_ve lạ.
// Mật khẩu tạm của kiemthu.ka ghi /out/k11pw (600) để bước kiểm API nội bộ trong mạng apps dùng rồi huỷ.
import { chromium } from 'playwright';
import fs from 'fs';
const ADMIN = process.env.ADMIN_URL || 'https://taikhoan.lavipco.com/';
const pw = fs.readFileSync('/run/qtpw', 'utf8').trim();
const out = { steps: {}, errors: [] };
const b = await chromium.launch();
const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
page.on('dialog', d => d.accept());
page.on('pageerror', e => out.errors.push(String(e)));
try {
  await page.goto(ADMIN, { waitUntil: 'networkidle' });
  await page.fill('#fLogin [name=username]', 'qt.kiemthu'); await page.fill('#fLogin [name=password]', pw);
  await page.click('#fLogin button[type=submit]');
  await page.waitForSelector('#vMain:not([hidden])', { timeout: 15000 });
  // thẻ Ứng dụng: thấy 4 app, bật kehoach
  await page.click('#tabApps'); await page.waitForSelector('#appList .u');
  const apps = await page.$$eval('#appList .u', x => x.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  out.steps.danhMucApp = apps.map(t => t.slice(0, 80));
  await page.click('#appList .u:has-text("kehoach")'); await page.waitForSelector('#dApp[open]');
  await page.selectOption('#fApp2 [name=trang_thai]', 'bat'); await page.click('#btnAppSave');
  await page.waitForFunction(() => !document.querySelector('#dApp').open || document.querySelector('#eApp').textContent, null, { timeout: 15000 });
  out.steps.loiLuuApp = await page.textContent('#eApp');
  await page.waitForTimeout(500);
  out.steps.batKehoach = (await page.textContent('#appList .u:has-text("kehoach")')).includes('Bật');
  await page.screenshot({ path: '/out/k11-ung-dung.png' });
  // người dùng: tạo kiemthu.ka có quyền khaosat (user, Hung) + kehoach (admin)
  await page.click('#tabUsers'); await page.click('#btnNew');
  await page.fill('#fUser [name=ten_dang_nhap]', 'kiemthu.ka'); await page.fill('#fUser [name=ho_ten]', 'Kiểm thử K11');
  await page.check('.app[data-app=khaosat] .on'); await page.selectOption('.app[data-app=khaosat] .vai', 'user'); await page.check('.app[data-app=khaosat] .vung[value=Hung]');
  await page.check('.app[data-app=kehoach] .on'); await page.selectOption('.app[data-app=kehoach] .vai', 'admin');
  await page.screenshot({ path: '/out/k11-cap-quyen.png' });
  await page.click('#btnSave'); await page.waitForSelector('#dPw[open]', { timeout: 15000 });
  const p1 = (await page.textContent('#tmpPw')).trim(); await page.click('#btnPwOk');
  fs.writeFileSync('/out/k11pw', p1, { mode: 0o600 });
  out.steps.taoTaiKhoan = /^[A-Za-z0-9]{12}$/.test(p1);
  // lọc theo app
  await page.selectOption('#fApp', 'kehoach'); await page.waitForTimeout(1200);
  out.steps.locKehoach = await page.$$eval('#list .u', x => x.map(e => e.textContent).filter(t => t.includes('kiemthu.ka')).length);
  // trang đăng nhập chung: đúng app mở form; quay_ve lạ bị chặn
  await page.goto(new URL('dang-nhap?app=kehoach&quay_ve=' + encodeURIComponent('https://kehoach.lavipco.com/'), ADMIN).toString(), { waitUntil: 'networkidle' });
  out.steps.trangChungDungApp = await page.isVisible('#fSso');
  await page.goto(new URL('dang-nhap?app=kehoach&quay_ve=' + encodeURIComponent('https://evil.example/'), ADMIN).toString(), { waitUntil: 'networkidle' });
  out.steps.trangChungQuayVeLa = (await page.isVisible('#loi')) ? (await page.textContent('#eLoi')) : 'KHÔNG CHẶN';
} catch (e) { out.errors.push(String(e)); await page.screenshot({ path: '/out/k11-loi.png' }).catch(() => {}); }
await b.close();
console.log(JSON.stringify(out));
