// Mã QR trụ/tủ — helpers thuần giữa mốc @@MARKERQR_START/END (marker-qr.js)
// Run: node tests/marker-qr.test.js
function load() {
    const src = require('../tools/app-source.cjs').appSource();
    const m = src.match(/\/\/ @@MARKERQR_START([\s\S]*?)\/\/ @@MARKERQR_END/);
    if (!m) throw new Error('Chưa có block @@MARKERQR_START/END');
    return new Function(m[1] + '\nreturn { _mqShareLink, _mqCaption, _mqFilename, _mqParseMarker, _mqSummaryOpts, _mqQrText, _mqQrTexts, _mqQrTryLevels };')();
}
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n); };
let H;
try { H = load(); } catch (e) { console.log('✗ load:', e.message); console.log('\n=== 0 pass / 1 fail ==='); process.exit(1); }

const O = 'https://neo-era.github.io', P = '/lighting-survey/';

// === _mqShareLink ===
const l1 = H._mqShareLink(O, P, 'Quan5', 'Q5_012', { t: 'Trụ STK Q5_012', k: 'LED', p: '100W' });
ok('link có base + view', l1.indexOf('https://neo-era.github.io/lighting-survey/?view=Quan5') === 0);
ok('link có &m=', l1.indexOf('&m=Q5_012') >= 0);
ok('link có &t= encode', l1.indexOf('&t=Tr%E1%BB%A5') >= 0);
ok('link có &k= &p=', l1.indexOf('&k=LED') >= 0 && l1.indexOf('&p=100W') >= 0);
const l2 = H._mqShareLink(O, P, 'Quan5', 'Q5_012', {});
ok('không có tóm tắt → chỉ view+m', l2 === 'https://neo-era.github.io/lighting-survey/?view=Quan5&m=Q5_012');
const l3 = H._mqShareLink(O, P, 'Quan5', '', {});
ok('không id → chỉ view', l3.indexOf('&m=') < 0);
const l4 = H._mqShareLink(O, P, 'Quan5', 'X', { t: 'a'.repeat(100) });
ok('cắt tham số dài ≤40', l4.match(/&t=(a+)/)[1].length <= 40);
ok('id có ký tự lạ được encode', H._mqShareLink(O, P, 'Quan5', 'A B/C', {}).indexOf('&m=A%20B%2FC') >= 0);

// === _mqCaption ===
const c1 = H._mqCaption(['Q5_012', 'Trụ STK Q5_012', '10.7', '106.6', '', 'hungnt', '1', 'VTS_H23', '', '', 'LED', '100W']);
ok('caption name', c1.name === 'Trụ STK Q5_012');
ok('caption sub gồm loại·CS·tủ', c1.sub === 'LED · 100W · Tủ VTS_H23');
ok('caption id', c1.id === 'Q5_012');
const c2 = H._mqCaption(['', '', '', '', '', '', '', '', '', '', '', '']);
ok('caption rỗng → (không tên)', c2.name === '(không tên)');
ok('caption sub rỗng khi thiếu', c2.sub === '');
const c3 = H._mqCaption(['ID1', 'Tủ A', '', '', '', '', '', '', '', '', '', '']);
ok('caption chỉ tên khi không loại/CS/tủ', c3.sub === '');

// === _mqFilename ===
ok('filename theo id', H._mqFilename(['Q5_012', 'Trụ STK']) === 'QR-Q5_012.png');
ok('filename fallback tên khi không id', H._mqFilename(['', 'Trụ A B']) === 'QR-Trụ_A_B.png');
ok('filename sanitize ký tự cấm', H._mqFilename(['A/B:C*?', 'x']) === 'QR-A_B_C_.png');
ok('filename rỗng → QR-qr.png', H._mqFilename(['', '']) === 'QR-qr.png');

// === _mqParseMarker ===
ok('parse m', H._mqParseMarker('?view=Quan5&m=Q5_012') === 'Q5_012');
ok('parse m encode', H._mqParseMarker('?m=A%20B') === 'A B');
ok('parse không m → rỗng', H._mqParseMarker('?view=Quan5') === '');
ok('parse rỗng → rỗng', H._mqParseMarker('') === '');

// === _mqSummaryOpts ===
const s1 = H._mqSummaryOpts(['Q5_012', 'Trụ STK', '', '', '', '', '', 'VTS', '', '', 'LED', '100W']);
ok('summaryOpts t/k/p', s1.t === 'Trụ STK' && s1.k === 'LED' && s1.p === '100W');


// === _mqQrText (v218): QR chứa đầy đủ nội dung marker + link ở dòng cuối ===
const R = new Array(31).fill('');
Object.assign(R, { 0: 'TK_001', 1: 'T1-CS05', 2: '11,5351047', 3: '106,4789589', 4: 'Trụ nghiêng nhẹ', 5: 'Admintrator',
    6: '1', 7: 'CS.T1', 8: 'Trụ STK', 9: 'Cần đơn', 10: 'LED', 11: '100W', 12: 'https://lh3.googleusercontent.com/d/abc',
    13: '2026-11-30T06:47:14Z', 14: 'T1-CS04', 15: '30', 16: 'PE-12', 17: 'ĐT 741', 18: 'Phường Tân Khai',
    19: '524788', 20: '1275651', 21: '2', 22: 'ngam', 26: 'B', 27: '8', 28: 'CXV/DSTA 4X25MM²-0,6/1kV', 29: 'moi_led' });
const LINK = 'https://neo-era.github.io/lighting-survey/?view=tankhai&m=TK_001';
const q = H._mqQrText(R, LINK, { typeLabel: 'Trụ STK', stateLabel: 'Lắp mới LED (generic)' });
const lines = q.split('\n');
ok('QR text: dòng đầu là tên trụ', /T1-CS05/.test(lines[0]));
ok('QR text: dòng cuối là link', lines[lines.length - 1] === LINK || lines[lines.length - 1].endsWith(LINK));
for (const [lbl, v] of [['ID', 'TK_001'], ['loại', 'Trụ STK'], ['tủ', 'CS.T1'], ['loại cần', 'Cần đơn'], ['đèn', 'LED'], ['công suất', '100W'],
    ['số bóng', '2'], ['chiều cao', '8'], ['pha', 'B'], ['mã PE', 'PE-12'], ['đường', 'ĐT 741'], ['phường', 'Phường Tân Khai'],
    ['lat', '11.5351047'], ['lon', '106.4789589'], ['VN2000 X', '524788'], ['VN2000 Y', '1275651'], ['marker gốc', 'T1-CS04'],
    ['khoảng cách', '30'], ['cáp ngầm', 'ngầm'], ['spec cáp', 'CXV/DSTA'], ['trạng thái', 'Lắp mới LED'], ['ghi chú', 'Trụ nghiêng nhẹ']])
    ok('QR text có ' + lbl, q.includes(v));
ok('QR text KHÔNG có người KS', !q.includes('Admintrator'));
ok('QR text KHÔNG có link ảnh', !q.includes('googleusercontent'));
ok('QR text toạ độ dấu chấm (không phẩy)', !/11,5351047/.test(q));
const qEmpty = H._mqQrText(['X1', 'T9', '', '', '', '', '1'], LINK, { typeLabel: 'Trụ STK' });
ok('QR text bỏ trường rỗng (không dòng "Pha:" trống)', !/Pha:\s*$/m.test(qEmpty) && !/:\s*$/m.test(qEmpty.split('\n').slice(0, -1).join('\n')));
const long = R.slice(); long[4] = 'x'.repeat(500);
ok('ghi chú dài bị cắt (QR ≤ 700 ký tự)', H._mqQrText(long, LINK, {}).length <= 700);
const cab = R.slice(); cab[6] = '5'; cab[30] = '12';
ok('tủ: có số nhà trong địa chỉ', /12 ĐT 741/.test(H._mqQrText(cab, LINK, { typeLabel: 'Tủ chiếu sáng nổi' })));

// === _mqQrTryLevels: M → L → chỉ link ===
let calls = [];
const mk = fail => (txt, lv) => { calls.push(lv + ':' + (txt === LINK ? 'link' : 'text')); if (fail.includes(lv + (txt === LINK ? 'link' : ''))) throw new Error('overflow'); };
calls = []; ok('M được → dùng text', H._mqQrTryLevels(mk([]), 'T', LINK) === 'text' && calls.join() === 'M:text');
calls = []; ok('M lỗi → thử L', H._mqQrTryLevels(mk(['M']), 'T', LINK) === 'text' && calls.join() === 'M:text,L:text');
calls = []; ok('M,L lỗi → chỉ link', H._mqQrTryLevels(mk(['M', 'L']), 'T', LINK) === 'link' && calls[2] === 'M:link');
calls = []; ok('tất cả lỗi → null', H._mqQrTryLevels(mk(['M', 'L', 'Mlink']), 'T', LINK) === null);

// === v219: bản gọn / tối thiểu + thử lần lượt ===
const OPT = { typeLabel: 'Trụ STK', stateLabel: 'Lắp mới LED (generic)' };
const T = H._mqQrTexts(R, LINK, OPT);
ok('3 bản nội dung, ngắn dần', T.length === 3 && T[0].length > T[1].length && T[1].length > T[2].length);
ok('bản đầy đủ = _mqQrText mặc định', T[0] === q);
ok('mọi bản đều có link dòng cuối', T.every(t => t.split('\n').pop() === LINK));
ok('bản gọn giữ tên/ID/tủ/đèn/toạ độ/trạng thái', ['T1-CS05', 'TK_001', 'CS.T1', 'LED 100W', '11.5351047', 'Lắp mới LED'].every(x => T[1].includes(x)));
ok('bản gọn bỏ VN2000/ghi chú/cáp', !T[1].includes('VN2000') && !T[1].includes('Ghi chú') && !T[1].includes('CXV'));
ok('bản tối thiểu chỉ tên + tủ + đèn + link', T[2].split('\n').length === 4 && T[2].includes('CS.T1') && T[2].includes('LED 100W'));
const few = H._mqQrTexts(['X1', 'T9', '', '', '', '', '1'], LINK, {});
ok('trụ ít dữ liệu → bỏ bản trùng', few.length === new Set(few).size);
calls = []; const mk2 = okIdx => (txt, lv) => { calls.push(lv); if (txt !== okIdx) throw new Error('overflow'); };
ok('mảng: bản đầu vừa → text', H._mqQrTryLevels(mk2(T[0]), T, LINK) === 'text');
calls = []; ok('mảng: bản đầy đủ tràn → bản gọn → short', H._mqQrTryLevels(mk2(T[1]), T, LINK) === 'short' && calls.join() === 'M,L,M');
calls = []; ok('mảng: tất cả tràn → link', H._mqQrTryLevels(mk2(LINK), T, LINK) === 'link' && calls.length === 7);

console.log(`\n=== ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
