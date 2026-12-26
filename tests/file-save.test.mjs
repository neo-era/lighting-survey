// v226 — Xuất bản vẽ/Excel/PDF trên iPhone: iOS bỏ qua <a download> blob → dùng bảng Chia sẻ.
// Run: node tests/file-save.test.mjs
import fs from 'fs';
import vm from 'vm';
import { loadAppSandbox } from '../tools/dxf-check/app-sandbox.mjs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? '✓ ' : '✗ ') + n + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); };
const SRC = fs.readFileSync(new URL('../src/features/file-save.js', import.meta.url), 'utf8');

// ── 1. Logic thuần ──
function ctxWith(nav, extra = {}) {
    const log = { anchors: [], shares: [], opens: [], sheet: null };
    const body = { children: [], appendChild(el) { this.children.push(el); if (el.id === 'fileSaveSheet') log.sheet = el; }, };
    const mkEl = (tag) => {
        const el = { tag, children: [], style: {}, attrs: {}, id: '', className: '', textContent: '', onclick: null,
            appendChild(c) { this.children.push(c); }, setAttribute(k, v) { this.attrs[k] = v; },
            click() { if (this.tag === 'a') log.anchors.push({ href: this.href, download: this.download }); },
            remove() { if (log.sheet === this) log.sheet = null; } };
        return el;
    };
    const document = { body, createElement: mkEl, getElementById: (id) => (id === 'fileSaveSheet' ? log.sheet : null) };
    class FakeFile extends Blob { constructor(parts, name, o) { super(parts, o); this.name = name; } }
    const navigator = Object.assign({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', platform: 'Win32', maxTouchPoints: 0 }, nav);
    const W = { Blob, File: FakeFile, navigator, document, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
        setTimeout: () => 0, console, displayInfo() {}, displayError() {},
        open: (u) => { log.opens.push(u); return {}; }, XLSX: { write: () => new Uint8Array([1, 2, 3]) }, ...extra };
    W.window = W;
    vm.createContext(W);
    vm.runInContext(SRC, W);
    return { W, log };
}
const { W: P } = ctxWith({});
ok('máy tính/Android → tải kiểu cũ', P._fsPlan({ ios: false, canShare: true, active: true }) === 'anchor');
ok('iPhone còn thao tác chạm → bảng Chia sẻ ngay', P._fsPlan({ ios: true, canShare: true, active: true }) === 'share');
ok('iPhone hết thao tác chạm (dựng file lâu) → thẻ chạm lưu', P._fsPlan({ ios: true, canShare: true, active: false }) === 'sheet');
ok('iPhone không chia sẻ được file → mở file ra tab', P._fsPlan({ ios: true, canShare: false, active: true }) === 'open');
ok('nhận iPhone', P._fsIsIOSUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)', 'iPhone', 5));
ok('nhận iPad đời mới (tự nhận Mac)', P._fsIsIOSUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5));
ok('Mac thật không nhầm là iPad', !P._fsIsIOSUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0));
ok('Android không nhầm', !P._fsIsIOSUA('Mozilla/5.0 (Linux; Android 14; SM-S921B)', 'Linux armv8l', 5));
ok('kiểu file theo đuôi', P._fsMime('a.dxf') === 'application/dxf' && P._fsMime('b.ZIP') === 'application/zip' && P._fsMime('c.pdf') === 'application/pdf' && P._fsMime('x.abc') === 'application/octet-stream');
ok('cỡ file dễ đọc', P._fsSizeLabel(500) === '500 B' && P._fsSizeLabel(2048) === '2 KB' && P._fsSizeLabel(1.5 * 1048576) === '1,5 MB');

// ── 2. Hành vi ──
const blob = new Blob(['0\nSECTION\n'], { type: 'application/dxf' });
{
    const { W, log } = ctxWith({});
    const r = await W._fsSave(blob, 'ban-ve.dxf');
    ok('desktop: tải <a download>, không hiện thẻ', r === 'anchor' && log.anchors.length === 1 && log.anchors[0].download === 'ban-ve.dxf' && !log.sheet, { r, log });
}
const IOS = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 };
{
    const shared = [];
    const { W, log } = ctxWith({ ...IOS, canShare: () => true, share: async (d) => { shared.push(d); }, userActivation: { isActive: true } });
    const r = await W._fsSave(blob, 'ban-ve.dxf');
    ok('iPhone còn chạm: mở bảng Chia sẻ với đúng file', r === 'share' && shared.length === 1 && shared[0].files[0].name === 'ban-ve.dxf' && log.anchors.length === 0, { r });
}
{
    const shared = [];
    const { W, log } = ctxWith({ ...IOS, canShare: () => true, share: async (d) => { shared.push(d); }, userActivation: { isActive: false } });
    const r = await W._fsSave(blob, 'ban-ve-20261226.zip');
    ok('iPhone sau khi dựng lâu: hiện thẻ "File đã sẵn sàng", chưa gọi share', r === 'sheet' && !!log.sheet && shared.length === 0, { r });
    const txt = JSON.stringify(log.sheet, (k, v) => (k === 'onclick' ? undefined : v));
    ok('thẻ ghi tên file', txt.includes('ban-ve-20261226.zip'));
    const btn = log.sheet.children[3].children[0];
    await btn.onclick();
    ok('chạm "Lưu / Chia sẻ" → gọi share, thẻ đóng', shared.length === 1 && !log.sheet);
}
{
    // share báo NotAllowedError (hết chạm, máy không có userActivation) → thẻ
    const { W, log } = ctxWith({ ...IOS, canShare: () => true, share: async () => { const e = new Error('x'); e.name = 'NotAllowedError'; throw e; } });
    const r = await W._fsSave(blob, 'a.dxf');
    ok('share bị chặn vì hết thao tác chạm → chuyển sang thẻ', r === 'sheet' && !!log.sheet);
}
{
    const { W, log } = ctxWith({ ...IOS, canShare: () => true, share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; }, userActivation: { isActive: true } });
    const r = await W._fsSave(blob, 'a.dxf');
    ok('người dùng tự đóng bảng Chia sẻ → không hiện thẻ thừa', r === 'share' && !log.sheet);
}
{
    const { W, log } = ctxWith({ ...IOS });   // iOS cũ không có canShare
    const r = await W._fsSave(blob, 'a.pdf');
    ok('iOS cũ không có Web Share → mở file ra tab', r === 'open' && log.opens.length === 1);
}

// ── 3. Nối vào app ──
const sb = loadAppSandbox();
ok('sandbox app nạp không lỗi', sb.errors.length === 0, sb.errors);
ok('module có trong app', typeof sb.ctx._fsSave === 'function' && typeof sb.ctx._fsSaveXlsx === 'function');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const cad = read('src/features/cad-export.js');
ok('_saveBlob (mọi đường Xuất bản vẽ DXF/ZIP/BOM) đi qua _fsSave', /function _saveBlob\(blob, filename\) \{\s*if \(typeof _fsSave === 'function'\)/.test(cad));
ok('In bản vẽ PDF đi qua _fsSave', /_fsSave\(doc\.output\('blob'\), fileName\)/.test(read('src/features/print.js')));
const idx = read('index.html');
ok('Xuất CAD cũ (downloadTextFile) đi qua _fsSave', /function downloadTextFile[\s\S]{0,200}_fsSave\(blob, filename\)/.test(idx));
ok('file-save.js nạp sau app-settings, trước script chính', idx.indexOf('src/features/file-save.js') > idx.indexOf('src/features/app-settings.js') && idx.indexOf('src/features/file-save.js') < idx.indexOf('src/features/cad-export.js'));
ok('không còn XLSX.writeFile trần (mọi chỗ có nhánh _fsSaveXlsx)', !/[^:] XLSX\.writeFile\(/.test(idx.replace(/: XLSX\.writeFile\(/g, '')) );
ok('nút Xuất CAD không còn bị ẩn trên điện thoại', !/#btnExportCad\s*\{\s*display:\s*none/.test(read('src/styles/app.css')));
ok('thẻ có CSS, chữ trắng trên nền --inverse-bg', /#fileSaveSheet \{[^}]*var\(--inverse-bg\)/.test(read('src/styles/app.css')));
const sw = read('sw.js');
ok('sw: precache file-save.js + cache ≥ v226', sw.includes("'src/features/file-save.js'") && parseInt((sw.match(/lighting-survey-v(\d+)/) || [])[1]) >= 226);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
