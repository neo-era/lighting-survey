// v220 — Chế độ RTK mà sai số > 0,5 m (chưa RTK FIXED) → hỏi lại trước khi dùng vị trí GPS.
// Ca thật Hung/D17 (11/12/2026): SPS ±14 m ở chế độ RTK → trụ lệch ~30 m.
// Run: node tests/gps-poor-fix-confirm.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const sb = loadAppSandbox();
ok('sandbox nạp index.html không lỗi', sb.errors.length === 0, sb.errors);
const W = sb.ctx;

ok('có _gpsPoorFixMessage', typeof W._gpsPoorFixMessage === 'function');
ok('có _confirmPoorFix', typeof W._confirmPoorFix === 'function');

// 1. Nội dung cảnh báo
const m14 = W._gpsPoorFixMessage('rtk', 14.2459);
ok('RTK ±14 m → có cảnh báo', !!m14 && /14/.test(m14) && /RTK/.test(m14), m14);
ok('RTK ±0,6 m → có cảnh báo', !!W._gpsPoorFixMessage('rtk', 0.6));
ok('RTK FIXED ±2 cm → không hỏi', W._gpsPoorFixMessage('rtk', 0.02) === '');
ok('RTK đúng 0,5 m (FLOAT) → không hỏi', W._gpsPoorFixMessage('rtk', 0.5) === '');
ok('chế độ phone ±14 m → không hỏi (ngưỡng phone lo)', W._gpsPoorFixMessage('phone', 14) === '');
ok('accuracy không rõ → không hỏi', W._gpsPoorFixMessage('rtk', NaN) === '' && W._gpsPoorFixMessage('rtk', undefined) === '');

// 2. _confirmPoorFix gọi confirm, trả kết quả của người dùng
let asked = 0, answer = false;
W.confirm = () => { asked++; return answer; };
answer = false; ok('người dùng bấm Hủy → false', W._confirmPoorFix(14, 'rtk') === false && asked === 1);
answer = true;  ok('người dùng bấm OK → true', W._confirmPoorFix(14, 'rtk') === true && asked === 2);
ok('RTK FIXED → true, không hỏi', W._confirmPoorFix(0.02, 'rtk') === true && asked === 2);

// 3. "Dùng vị trí GPS nền" khi form đang mở: Hủy → không đổi toạ độ
const els = {};
const mk = id => ({ id, style: { display: 'flex' }, textContent: '' });
['markerPopupForm', 'markerCoordsText'].forEach(id => els[id] = mk(id));
W.document = Object.assign(W.document, { getElementById: id => els[id] || null });
W.displayInfo = () => {}; W.displayError = () => {}; W.fillGeoFields = () => {};
W.__fakeMap = { getZoom: () => 18, setView: () => {} };
sb.run('map = __fakeMap; currentGpsMode = "rtk"; _gpsAccThreshold = 50; markerPopupLocation = [10.8, 106.6]; tempMarker = null;');
sb.run('_lastBgPos = { coords: { latitude: 10.81120644, longitude: 106.6827281, accuracy: 14.2 } };');
W._isMarkerFormOpen = () => true;
answer = false;
W.useBgGpsPosition();
ok('Hủy → giữ nguyên vị trí cũ', JSON.stringify(sb.run('markerPopupLocation')) === '[10.8,106.6]', sb.run('markerPopupLocation'));
answer = true;
W.useBgGpsPosition();
ok('OK → dùng vị trí GPS', sb.run('markerPopupLocation')[0] === 10.81120644);

// 4. Các đường lấy GPS cho marker đều hỏi lại
const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fnBody = name => { const i = src.indexOf('function ' + name + '('); return i < 0 ? '' : src.slice(i, i + 4000); };
ok('startAddMarker hỏi lại', /_confirmPoorFix\(/.test(fnBody('startAddMarker')));
ok('useBgGpsPosition hỏi lại', /_confirmPoorFix\(/.test(fnBody('useBgGpsPosition')));
const curLoc = src.indexOf("btn.innerHTML = '<i class=\"fa fa-location-arrow\"></i> Vị trí hiện tại'");
ok('nút "Vị trí hiện tại" hỏi lại', curLoc > 0 && /_confirmPoorFix\(/.test(src.slice(curLoc, curLoc + 2500)));

console.log(`\n=== Result: ${pass} pass / ${fail} fail ===`);
if (fail) process.exit(1);
