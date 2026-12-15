// v225 — ⚙ Cài đặt trong bảng điều khiển: độ phân giải/dung lượng ảnh, ghi chữ lên ảnh,
// ngưỡng hỏi lại RTK, thời gian chờ mạng, cỡ chữ popup. Lưu theo máy, giá trị lạ → mặc định.
// Run: node tests/app-settings.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const sb = loadAppSandbox();
ok('sandbox nạp không lỗi', sb.errors.length === 0, sb.errors);
const W = sb.ctx;

// 1. Chuẩn hoá giá trị
const S = W._appSettingsSanitize;
const d = S({});
ok('mặc định giữ nguyên hành vi cũ', d.imgMaxSide === 1600 && d.imgMaxKB === 300 && d.imgStamp === true && d.rtkConfirmM === 0.5 && d.saveTimeoutS === 60 && d.popupScale === 1, d);
ok('giá trị hợp lệ được nhận', S({ imgMaxSide: 2048, imgMaxKB: '150', imgStamp: false, popupScale: 1.15 }).imgMaxSide === 2048
    && S({ imgMaxKB: '150' }).imgMaxKB === 150 && S({ imgStamp: false }).imgStamp === false && S({ popupScale: 1.15 }).popupScale === 1.15);
ok('giá trị ngoài danh sách → mặc định', S({ imgMaxSide: 9999, imgMaxKB: -1, rtkConfirmM: 'abc', saveTimeoutS: 5 }).imgMaxSide === 1600
    && S({ imgMaxKB: -1 }).imgMaxKB === 300 && S({ rtkConfirmM: 'abc' }).rtkConfirmM === 0.5 && S({ saveTimeoutS: 5 }).saveTimeoutS === 60);
ok('bool dạng chuỗi', S({ imgStamp: 'false' }).imgStamp === false && S({ imgStamp: 1 }).imgStamp === true);
ok('dữ liệu hỏng → mặc định, không lỗi', S(null).imgMaxSide === 1600 && S('x').imgMaxKB === 300);

// 2. Biến dùng lúc chạy khởi tạo từ cài đặt
ok('lúc nạp: biến ảnh/GPS/lưu = mặc định', sb.run('IMG_MAX_SIDE') === 1600 && sb.run('IMG_MAX_BYTES') === 300 * 1024
    && sb.run('RTK_CONFIRM_MAX_M') === 0.5 && sb.run('SAVE_TIMEOUT_ROW_MS') === 60000 && sb.run('SAVE_TIMEOUT_IMAGE_MS') === 120000);

// 3. Lưu → áp dụng ngay
W._appSettingsSave({ imgMaxSide: 1280, imgMaxKB: 150, imgStamp: false, rtkConfirmM: 1, saveTimeoutS: 120, popupScale: 0.9 });
ok('lưu → IMG_MAX_SIDE/IMG_MAX_BYTES đổi ngay', sb.run('IMG_MAX_SIDE') === 1280 && sb.run('IMG_MAX_BYTES') === 150 * 1024);
ok('lưu → ngưỡng RTK + thời gian chờ đổi ngay', sb.run('RTK_CONFIRM_MAX_M') === 1 && sb.run('SAVE_TIMEOUT_ROW_MS') === 120000 && sb.run('SAVE_TIMEOUT_IMAGE_MS') === 240000);
ok('ngưỡng RTK mới có tác dụng: ±0,8 m không hỏi, ±1,5 m hỏi', W._gpsPoorFixMessage('rtk', 0.8) === '' && !!W._gpsPoorFixMessage('rtk', 1.5));
ok('appSetting đọc giá trị mới', W.appSetting('imgStamp') === false && W.appSetting('popupScale') === 0.9);
let stored = null; try { stored = JSON.parse(W.localStorage.getItem('app_settings')); } catch (e) {}
ok('lưu vào localStorage app_settings', stored && stored.imgMaxSide === 1280, stored);
W._appSettingsSave({});
ok('khôi phục mặc định', sb.run('IMG_MAX_SIDE') === 1600 && sb.run('RTK_CONFIRM_MAX_M') === 0.5);

// 4. Dung lượng ảnh theo cài đặt: trần 150 KB
W._appSettingsSave({ imgMaxKB: 150 });
const fake = n => 'data:image/jpeg;base64,' + Buffer.alloc(n).toString('base64');
const k = 560 * 1024 / (0.82 * 0.82 * 1600 * 1600);
const r = W._imgFitBytes((q, side) => fake(Math.round(k * q * q * side * side)), 1600);
ok('trần 150 KB được dùng khi nén ảnh', r.ok && r.bytes <= 150 * 1024, { bytes: r.bytes, side: r.side, q: r.q });
W._appSettingsSave({});

// 5. Giao diện + mã nguồn
const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
ok('nút ⚙ trong bảng điều khiển gọi openAppSettings', /id="btnAppSettings"[^>]*onclick="event\.stopPropagation\(\); openAppSettings\(\);"/.test(src));
ok('ghi chữ lên ảnh tắt được', /appSetting\('imgStamp'\)\) \? await _stampImageDataUrl\(_part, row\) : _part/.test(src));
const css = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
ok('cỡ chữ popup qua --pc-zoom', /\.leaflet-popup-content \.pc \{ zoom: var\(--pc-zoom, 1\); \}/.test(css));
ok('ô chọn cài đặt cỡ chữ 16px (iOS không tự phóng to)', /\.as-select \{[^}]*font-size: 16px/.test(css));
const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
ok('sw.js precache app-settings.js + cache ≥ v225', /app-settings\.js/.test(sw) && +((sw.match(/lighting-survey-v(\d+)/) || [])[1]) >= 225);

console.log(`\n${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
