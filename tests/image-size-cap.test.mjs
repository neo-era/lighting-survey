// v223 — Khống chế dung lượng ảnh lưu ≤ IMG_MAX_BYTES (300 KB): hạ chất lượng JPEG trước, rồi mới thu cạnh.
// Đo thật 12/2026: TB 540 KB, max 1 MB/ảnh.
// Run: node tests/image-size-cap.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; if (x && x.url) x = Object.assign({}, x, { url: undefined }); console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const sb = loadAppSandbox();
ok('sandbox nạp không lỗi', sb.errors.length === 0, sb.errors);
const W = sb.ctx;
ok('có _imgFitBytes / _dataUrlBytes', typeof W._imgFitBytes === 'function' && typeof W._dataUrlBytes === 'function');
const MAX = sb.run('IMG_MAX_BYTES'), MIN = sb.run('IMG_MIN_SIDE');
ok('trần 300 KB, cạnh tối thiểu 1024', MAX === 300 * 1024 && MIN === 1024, { MAX, MIN });

// dataURL giả có đúng N byte
const fake = n => 'data:image/jpeg;base64,' + Buffer.alloc(n).toString('base64');
ok('_dataUrlBytes đếm đúng byte', [0, 1, 2, 3, 1000, 307201].every(n => W._dataUrlBytes(fake(n)) === n));

// Bộ mã hoá giả: byte ∝ q² × side² (JPEG giảm nhanh khi hạ q)  (ảnh 1600px q0.82 ≈ 560 KB như đo thật)
const calls = [];
const enc = k => (q, side) => { calls.push([q, side]); return fake(Math.round(k * q * q * side * side)); };
const k = 560 * 1024 / (0.82 * 0.82 * 1600 * 1600);

calls.length = 0;
let r = W._imgFitBytes(enc(k), 1600);
ok('ảnh 560 KB → xuống ≤ 300 KB', r.ok && r.bytes <= MAX, r);
ok('giữ nguyên 1600px nếu chỉ hạ chất lượng là đủ', r.side === 1600, r);
ok('hạ chất lượng trước khi thu cạnh', calls.every(c => c[1] === 1600));

calls.length = 0;
r = W._imgFitBytes(enc(k * 2.5), 1600);   // ảnh rất chi tiết ~1,4 MB
ok('ảnh 1,4 MB → vẫn xuống ≤ 300 KB bằng thu cạnh', r.ok && r.bytes <= MAX, r);
ok('cạnh không nhỏ hơn 1024', r.side >= MIN && calls.every(c => c[1] >= MIN), r);

calls.length = 0;
r = W._imgFitBytes(enc(k * 40), 1600);  // không thể đạt
ok('không đạt được → ok=false, trả bản nhỏ nhất (q thấp, 1024px)', r.ok === false && r.side === MIN && r.q === 0.5 && !!r.url, r);

calls.length = 0;
r = W._imgFitBytes(enc(k * 0.1), 1600);
ok('ảnh nhỏ sẵn → 1 lần mã hoá ở q0.82', r.ok && calls.length === 1 && r.q === 0.82);

r = W._imgFitBytes(enc(k * 4), 800);
ok('ảnh gốc 800px (< 1024) → không phóng to, giữ 800', r.side === 800 && calls.every(c => c[1] <= 1600));

r = W._imgFitBytes(enc(k * 4), 1600, { minSide: 1600 });
ok('minSide = cạnh hiện tại (ghi chữ lên ảnh) → chỉ hạ chất lượng', r.side === 1600);

// Mã nguồn: resize luôn JPEG, stamp không còn 0.85 cố định
const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const rz = src.slice(src.indexOf('function resizeImageDataUrl'), src.indexOf('function handleMarkerImageFile'));
ok('resizeImageDataUrl xuất JPEG + dùng _imgFitBytes', /toDataURL\('image\/jpeg', q\)/.test(rz) && /_imgFitBytes/.test(rz) && !/image\/png/.test(rz));
const st = src.slice(src.indexOf('function _stampImageDataUrl'), src.indexOf('// Bulk sync N rows'));
ok('_stampImageDataUrl không mã hoá lại 0.85 cố định', !/toDataURL\('image\/jpeg', 0\.85\)/.test(st) && /_imgFitBytes/.test(st));
ok('sw.js cache ≥ v223', +((fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/lighting-survey-v(\d+)/) || [])[1] || 0) >= 223);

console.log(`\n${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
