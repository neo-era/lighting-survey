// v222 — tên trụ / ghi chú có xuống dòng (Alt+Enter trong sheet) làm vỡ cặp mã/giá trị DXF 2D.
// Run: node tests/dxf-escape-newline.test.mjs
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c ? '' : ' ' + JSON.stringify(x))); };
const { ctx: W, errors } = loadAppSandbox();
ok('sandbox nạp không lỗi', errors.length === 0, errors);
const e = W._dxfEscape('C1\nTủ A\r\n  số 5\tx');
ok('không còn ký tự xuống dòng / điều khiển', !/[\x00-\x1f\x7f]/.test(e), e);
ok('giữ nội dung, gộp thành 1 dòng', e.startsWith('C1 T') && e.includes('s\\U+1ED1 5 x'), e);
ok('chuỗi thường không đổi', W._dxfEscape('ABC-12') === 'ABC-12');
console.log(`\n=== Result: ${pass} pass / ${fail} fail ===`);
if (fail) process.exit(1);
