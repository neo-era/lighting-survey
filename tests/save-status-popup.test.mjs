// v224 — (1) Khung popup marker co giãn theo màn hình (Samsung S24: popup văng khỏi màn hình)
//        (2) Thanh trạng thái lưu marker: hiện tới khi sheet xác nhận; nhật ký chỉ ghi khi lưu xong
//            (lỗi thật 11/12 Goi2: ~50 trụ "đã lưu" trong nhật ký nhưng không có trên sheet).
// Run: node tests/save-status-popup.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
import fs from 'fs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const sb = loadAppSandbox();
ok('sandbox nạp không lỗi', sb.errors.length === 0, sb.errors);
const W = sb.ctx;

// ── 1. Kích thước popup ──
ok('có _popupFitSize', typeof W._popupFitSize === 'function');
const s24 = W._popupFitSize(360, 660);          // S24 Chrome dọc (thanh địa chỉ hiện)
ok('S24 dọc: rộng ≤ khung − 24', s24.width <= 336 && s24.width >= 300, s24);
ok('S24 dọc: popup + dải trên/dưới + mũi nhọn ≤ khung', s24.maxHeight + 64 + 60 + 22 <= 660, s24);
const land = W._popupFitSize(780, 300);           // S24 xoay ngang
ok('xoay ngang: vẫn ≥ 180 px để đọc', land.maxHeight >= 180 && land.width === 320, land);
const small = W._popupFitSize(320, 480);          // máy nhỏ 320 px
ok('máy 320 px: rộng 296, không tràn ngang', small.width === 296, small);
ok('máy tính: rộng tối đa 320', W._popupFitSize(1400, 900).width === 320);
ok('khung 0 (chưa dựng) → giá trị tối thiểu an toàn', W._popupFitSize(0, 0).width === 220 && W._popupFitSize(0, 0).maxHeight === 180 && W._popupFitSize(360, 660).maxHeight === 514);

const css = fs.readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
const pcRule = (css.match(/^\s*\.leaflet-popup-content \{[^}]*\}/m) || [''])[0];
ok('CSS: nội dung popup đọc --pc-w / --pc-maxh và cuộn trong', /var\(--pc-w/.test(pcRule) && /max-height:\s*var\(--pc-maxh/.test(pcRule) && /overflow-y:\s*auto/.test(pcRule), pcRule);
ok('CSS: nút popup cho xuống dòng (không cắt chữ)', /\.leaflet-popup-content \.pc-btn \{[^}]*white-space:\s*normal/.test(css));
const src = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
ok('marker dùng _popupOptions + _applyPopupFit khi mở', /bindPopup\('', _popupOptions\(\)\)/.test(src) && /_applyPopupFit\(marker\.getPopup\(\)\)/.test(src));
ok('bỏ minWidth 280 cố định', !/bindPopup\('', \{ minWidth: 280 \}\)/.test(src));

// ── 2. Tóm tắt thanh trạng thái ──
const S = W._ssSummary;
ok('không việc → ẩn', S([]) === null);
let r = S([{ name: 'Đ3', state: 'saving' }]);
ok('đang lưu 1 trụ', r.cls === 'saving' && /Đang lưu Đ3/.test(r.text) && /đừng tắt app/.test(r.text) && !r.retry, r);
r = S([{ name: 'Đ3', state: 'saving' }, { name: 'Đ4', state: 'saving' }, { name: 'Đ5', state: 'fail', reason: 'x' }]);
ok('đang lưu nhiều + có lỗi', /Đang lưu 2 trụ \(Đ3, Đ4\)/.test(r.text) && /1 trụ chưa lưu được/.test(r.text), r);
r = S([{ name: 'Đ5', state: 'fail', reason: 'mất kết nối mạng' }]);
ok('lỗi → đỏ + Thử lại + lý do', r.cls === 'fail' && r.retry && /Chưa lưu được Đ5: mất kết nối mạng/.test(r.text), r);
r = S([{ name: 'Đ5', state: 'auth' }]);
ok('phiên hết hạn → báo đăng nhập, không Thử lại', r.cls === 'fail' && !r.retry && /đăng nhập lại/.test(r.text), r);
r = S([{ name: 'Đ1', state: 'warn', reason: 'ảnh chưa tải lên: quota' }]);
ok('lưu được nhưng ảnh lỗi → vàng + Thử lại', r.cls === 'warn' && r.retry && /ảnh chưa tải lên/.test(r.text), r);
r = S([{ name: 'Đ1', state: 'ok' }]);
ok('xong → xanh', r.cls === 'ok' && /Đã lưu Đ1/.test(r.text), r);

// ── 3. Luồng _saveTracked với GAS giả ──
const logs = [];
W._logAction = (t, row) => logs.push(t + ':' + row[1]);
let next = [];   // hàng đợi kết quả giả
W.syncRowToGAS = async (row, opts) => {
    const n = next.shift();
    W.syncRowToGAS.lastError = n.err || ''; W.syncRowToGAS.lastWarn = n.warn || '';
    W.__lastOpts = opts; return n.ok;
};
const jobs = () => sb.run('_ssJobs');
const run = async () => {
    const rowA = ['G_1', 'Đ1'];
    next = [{ ok: false, err: 'mất kết nối mạng' }];
    let res = await W._saveTracked(rowA, { imageSlots: ['data:a'] }, 'edit', {});
    ok('lưu lỗi → trả false, KHÔNG ghi nhật ký', res === false && logs.length === 0, logs);
    ok('lưu lỗi → việc ở trạng thái fail', jobs()[0].state === 'fail' && jobs()[0].reason === 'mất kết nối mạng', jobs()[0]);
    ok('gọi GAS ở chế độ silent, giữ ảnh', W.__lastOpts.silent === true && W.__lastOpts.imageSlots[0] === 'data:a');
    next = [{ ok: true }];
    await W._ssRetryAll();
    ok('Thử lại thành công → ghi nhật ký đúng 1 lần', logs.length === 1 && logs[0] === 'edit:Đ1', logs);
    ok('thành công → trạng thái ok, bỏ ảnh data: khỏi lần gửi sau', jobs()[0].state === 'ok' && !jobs()[0].opts.imageSlots);
    next = [{ ok: true }];
    await W._saveTracked(rowA, {}, 'edit', {});
    ok('lưu lại cùng trụ → không ghi nhật ký trùng', logs.length === 1, logs);

    const rowB = ['G_2', 'Đ2'];
    next = [{ ok: true, warn: 'ảnh chưa tải lên: x' }];
    await W._saveTracked(rowB, { imageSlots: ['data:b'] }, 'edit', {});
    const jb = jobs().find(j => j.row === rowB);
    ok('ảnh lỗi → warn, vẫn ghi nhật ký, giữ ảnh để thử lại', jb.state === 'warn' && logs.includes('edit:Đ2') && jb.opts.imageSlots[0] === 'data:b', jb);

    const rowC = ['G_3', 'Đ3'];
    next = [{ ok: false, err: 'phiên đăng nhập hết hạn — đăng nhập lại, app sẽ tự lưu tiếp' }];
    await W._saveTracked(rowC, {}, 'edit', {});
    ok('phiên hết hạn → auth', jobs().find(j => j.row === rowC).state === 'auth');
    ok('còn việc chưa lưu → chặn đóng app', W._ssHasUnsaved(jobs()) === true);
    W.syncRowToGAS.lastError = ''; W.syncRowToGAS.lastWarn = '';
    W._ssAfterAuthRetry(rowC, true);
    ok('đăng nhập lại, hàng đợi lưu xong → ok + nhật ký', jobs().find(j => j.row === rowC).state === 'ok' && logs.includes('edit:Đ3'));
};
await run();

// ── 4. Mã nguồn: nhật ký không còn ghi ngay khi bấm Lưu ──
const sv = src.slice(src.indexOf('async function saveMarkerPopup'), src.indexOf('async function saveMarkerPopup') + 20000);
ok('saveMarkerPopup dùng _saveTracked cho cả thêm và sửa', (sv.match(/_saveTracked\(/g) || []).length === 2);
ok("saveMarkerPopup không gọi _logAction('edit' trực tiếp", !/_logAction\('edit'/.test(sv));
ok('syncRowToGAS có hạn chờ (mạng yếu không treo mãi)', /\}, SAVE_TIMEOUT_ROW_MS\);/.test(src) && !/await fetch\(KHAOSAT_GAS_URL, \{\s*method: 'POST',\s*body: JSON\.stringify\(_syncPayloadFor/.test(src) && /SAVE_TIMEOUT_IMAGE_MS\)/.test(src));
const auth = fs.readFileSync(new URL('../src/features/auth.js', import.meta.url), 'utf8');
ok('hàng đợi đăng nhập báo lại thanh trạng thái', /_ssAfterAuthRetry\(it\.row, r\)/.test(auth));
ok('sw.js cache ≥ v224 + precache save-status.js', /lighting-survey-v22[4-9]/.test(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8')) && /save-status\.js/.test(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8')));

console.log(`\n${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
