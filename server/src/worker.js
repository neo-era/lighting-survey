// Worker chạy gas-khaosat.js NGUYÊN VĂN với dịch vụ Google giả lập.
// Mọi request xử lý tuần tự (giống ScriptLock). Gọi I/O bất đồng bộ (Postgres, fetch, mail)
// qua cầu đồng bộ: postMessage + Atomics.wait + receiveMessageOnPort.
'use strict';
const { parentPort, workerData, receiveMessageOnPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Book } = require('./book');
const { buildServices, MAIN_ID } = require('./gservices');
const codec = require('./codec');

const { syncPort, sab, gasFile, accounts: ACC } = workerData;
const flag = new Int32Array(sab);

function call(op, args) {
  Atomics.store(flag, 0, 0);
  syncPort.postMessage({ op, args });
  const r = Atomics.wait(flag, 0, 0, 120000);
  if (r === 'timed-out') throw new Error('Hết thời gian chờ thao tác ' + op);
  const msg = receiveMessageOnPort(syncPort);
  if (!msg) throw new Error('Không nhận được kết quả ' + op);
  if (msg.message && msg.message.fatal) throw new Error(msg.message.fatal);
  return msg.message;
}

// ── Runtime: trạng thái bền ──
const rt = {
  books: new Map(), drive: new Map(), props: new Map(), cache: new Map(), _trig: new Map(), pending: [],
  log: (...a) => { if (process.env.GAS_LOG !== '0') console.log('[gas]', ...a.map(x => typeof x === 'string' ? x : JSON.stringify(x))); },
  ownerEmail: () => process.env.OWNER_EMAIL || 'lamvietphat2022@gmail.com',
  newId: () => crypto.randomBytes(22).toString('base64').replace(/[+/=]/g, '').slice(0, 33),
  fileDir: () => process.env.FILE_DIR || '/data/files',
  call,
  book(id) {
    if (this.books.has(id)) return this.books.get(id);
    const data = call('loadBook', { id });
    if (!data || !data.id) return null;
    const b = new Book(data); b.live = !!data.live;
    this.books.set(id, b);
    return b;
  },
  copyBook(from, to, name) {
    this.flush();                 // bản sao phải có mọi thay đổi trước đó
    this.pending.push({ t: 'copybook', from, to, name });
    this.flush();
  },
  saveFile(f) { this.drive.set(f.id, f); this.pending.push({ t: 'file', file: { ...f } }); },
  setProp(k, v) { if (v === null) this.props.delete(k); else this.props.set(k, v); this.pending.push({ t: 'kv', scope: 'prop', k, v }); },
  cacheGet(k) { const e = this.cache.get(k); if (!e) return null; if (e.exp < Date.now()) { this.cache.delete(k); return null; } return e.v; },
  cachePut(k, v, s) { this.cache.set(k, { v: String(v), exp: Date.now() + Math.min(21600, s || 600) * 1000 }); },
  cacheDel(k) { this.cache.delete(k); },
  triggers() { return [...this._trig.values()]; },
  addTrigger(t) { this._trig.set(t.id, t); this.pending.push({ t: 'kv', scope: 'trigger', k: t.id, v: JSON.stringify(t) }); },
  delTrigger(id) { this._trig.delete(id); this.pending.push({ t: 'kv', scope: 'trigger', k: id, v: null }); },
  evict() { for (const [id, b] of this.books) if (!b.live) this.books.delete(id); },
  // Yêu cầu tới chính bảng tính của mình (gviz/pub) → trả CSV tại chỗ, không ra mạng
  localFetch(url) {
    const q = parseSheetUrl(url);
    if (!q) return null;
    const r = csv(q);
    return { status: r.status || 200, text: r.body, headers: { 'content-type': r.type } };
  },
  flush() {
    const ops = [];
    if (ACC) {
      try { accFlush(); }
      catch (e) { if (/ACC_DENY:/.test(e.message)) this.needReload = true; throw e; }   // bị từ chối → bỏ mọi thay đổi RAM của yêu cầu này
    }
    for (const b of this.books.values()) {
      for (const o of b.takeOps()) {
        if (o.t === 'row') ops.push({ t: 'row', book: b.id, gid: o.gid, r: o.r, v: o.v.map(codec.encCell), src: o.src });
        else if (o.t === 'meta') { const s = b.sheetByGid(o.gid); if (s) ops.push({ t: 'sheet', book: b.id, meta: s.meta() }); }
        else ops.push({ ...o, book: b.id });
      }
    }
    ops.push(...this.pending); this.pending = [];
    if (!ops.length) return;
    try { call('applyOps', { ops }); }
    catch (e) { this.needReload = true; throw new Error('Không ghi được vào CSDL — thao tác chưa được lưu: ' + e.message); }
  }
};

// Nhận diện link CSV Google trỏ về bảng tính của app
function pubMap() {
  const m = {};
  String(process.env.PUB_KEYS || '').split(',').forEach(x => { const i = x.indexOf('='); if (i > 0) m[x.slice(0, i).trim()] = x.slice(i + 1).trim(); });
  return m;
}
function parseSheetUrl(url) {
  let u; try { u = new URL(url); } catch (e) { return null; }
  if (!/(^|\.)docs\.google\.com$/.test(u.hostname)) return null;
  let m = u.pathname.match(/^\/spreadsheets\/d\/e\/([^/]+)\/pub/);
  if (m) { const id = pubMap()[m[1]]; if (!id) return null; return { book: id, gid: u.searchParams.get('gid'), style: 'pub' }; }
  m = u.pathname.match(/^\/spreadsheets\/d\/([^/]+)\/(gviz\/tq|export)/);
  if (m) {
    if (!rt.books.has(m[1])) return null;
    if (m[2] === 'export') return { book: m[1], gid: u.searchParams.get('gid'), style: 'pub' };
    return { book: m[1], sheet: u.searchParams.get('sheet') || null, gid: u.searchParams.get('gid'), style: 'gviz' };
  }
  return null;
}

// ── Tab "TaiKhoan" của khaosat = CSDL lvp_accounts (1 nguồn duy nhất) ──
// Đầu mỗi yêu cầu: số phiên bản đổi → nạp lại tab từ CSDL (+ xoá cache hồ sơ). Cuối yêu cầu: so với ảnh chụp lúc đầu,
// ghi về CSDL ĐÚNG các cột đã đổi; thao tác trên tab này KHÔNG ghi vào ws_rows.
const accKey = r => { const u = String(codec.decCell((r || [])[10]) || '').trim(); return u ? 'id:' + u.toLowerCase() : 'u:' + String(codec.decCell((r || [])[0]) || '').trim().toLowerCase(); };
const accPlain = r => (r || []).map(v => { const d = codec.decCell(v); return d instanceof Date ? d.toISOString() : d; });
function tkSheetRam() {
  const b = rt.book(MAIN_ID()); if (!b) return null;
  let s = b.sheet('TaiKhoan');
  if (!s) { const q = b._quiet; b._quiet = true; try { s = b.addSheet('TaiKhoan'); } finally { b._quiet = q; } }
  return s;
}
function accSnapshot(s) { rt.accSnap = new Map(); for (const r of s.rows.slice(1)) if (r && r.length && String(codec.decCell(r[0]) || '').trim()) rt.accSnap.set(accKey(r), accPlain(r)); }
function accSync() {
  const s = tkSheetRam(); if (!s) return;
  const v = call('accVersion', {}).v;
  if (v === rt.accVer && rt.accSnap) return;
  const got = call('accRows', {});
  // lần đầu: CSDL chưa có ai dùng khaosat mà tab TaiKhoan cũ (ws_rows) có dòng → chuyển 1 lần vào lvp_accounts, rồi xoá khỏi ws_rows
  if (got.rows.length <= 1 && rt.accVer === undefined) {
    const old = s.rows.slice(1).filter(r => r && r.length && String(codec.decCell(r[0]) || '').trim());
    if (old.length) {
      call('accApply', { changes: old.map(r => ({ op: 'upsert', row: accPlain(r), prev: null })), actor: 'hệ thống (chuyển TaiKhoan cũ)' });
      call('applyOps', { ops: [{ t: 'del', book: s.book.id, gid: s.gid, r: 2, n: s.rows.length - 1 }] });
      return accSync.call(null, rt.accVer = -1);
    }
  }
  const b = s.book, q = b._quiet; b._quiet = true;
  try { s.rows = got.rows.map(r => r.map(codec.encCell)); } finally { b._quiet = q; }
  for (const k of [...rt.cache.keys()]) if (/^au_/.test(k)) rt.cache.delete(k);
  rt.accVer = got.v; accSnapshot(s);
}
function accFlush() {
  const b = rt.books.get(MAIN_ID()); if (!b) return;
  const s = b.sheet('TaiKhoan'); if (!s) return;
  const ops = b.ops, keep = []; let touched = false;
  for (const o of ops) { if (String(o.gid) === String(s.gid) && (o.t === 'row' || o.t === 'del' || o.t === 'ins' || o.t === 'meta' || o.t === 'sheet')) touched = true; else keep.push(o); }
  b.ops = keep;
  if (!touched || !rt.accSnap) return;
  const cur = new Map();
  for (const r of s.rows.slice(1)) if (r && r.length && String(codec.decCell(r[0]) || '').trim()) cur.set(accKey(r), accPlain(r));
  const changes = [];
  for (const [k, r] of cur) { const p = rt.accSnap.get(k); if (!p || JSON.stringify(p) !== JSON.stringify(r)) changes.push({ op: 'upsert', row: r, prev: p || null }); }
  for (const [k, p] of rt.accSnap) if (!cur.has(k)) changes.push({ op: 'remove', row: p });
  if (!changes.length) return;
  rt.accVer = call('accApply', { changes, actor: rt.actor || 'khaosat', self: rt.accSelf || '' }).v;
  rt.accSnap = cur;
}

function init() {
  rt.books.clear(); rt.drive.clear(); rt.props.clear(); rt._trig.clear(); rt.pending = []; rt.needReload = false; rt.accSnap = null; rt.accVer = undefined;
  const st = call('loadState', {});
  for (const d of st.books) { const b = new Book(d); b.live = true; rt.books.set(b.id, b); }
  for (const f of st.drive) rt.drive.set(f.id, f);
  for (const kv of st.kv) {
    if (kv.scope === 'prop') rt.props.set(kv.k, kv.v);
    else if (kv.scope === 'trigger') { try { const t = JSON.parse(kv.v); rt._trig.set(t.id, t); } catch (e) { /* bỏ */ } }
  }
  // Bí mật từ tệp (Docker secrets) ghi đè Script Properties — không lưu xuống CSDL
  for (const k of ['AUTH_HMAC_KEY', 'PASSWORD_PEPPER', 'GITHUB_TOKEN']) {
    const f = process.env[k + '_FILE'];
    if (f && fs.existsSync(f)) { const v = fs.readFileSync(f, 'utf8').trim(); if (v) rt.props.set(k, v); }
  }
  // Chế độ kiểm quyền ép từ biến môi trường (máy chủ: 'on' — mọi lệnh ghi phải có phiên đăng nhập)
  if (process.env.AUTH_MODE) rt.props.set('AUTH_MODE', process.env.AUTH_MODE);
}

// ── Nạp mã GAS: bọc trong 1 hàm → mỗi lần gọi là bộ biến toàn cục mới ──
const SVC_NAMES = ['SpreadsheetApp', 'DriveApp', 'PropertiesService', 'CacheService', 'LockService', 'Utilities', 'MailApp', 'GmailApp', 'UrlFetchApp', 'Session', 'ScriptApp', 'ContentService', 'HtmlService', 'Logger', '__override'];
// Chạy song song với bản cũ: ID do bản mới sinh = "M-" + UUID, không bao giờ trùng ID của Sheet (SC_001, BT_2026_005…).
// Vá đúng chỗ sinh ID trong gas-khaosat.js; mỗi mẫu phải khớp ĐÚNG 1 lần, không thì dừng (GAS đã đổi → xem lại).
const ID_PATCHES = [
  ["var scId = 'SC_' + String(n).padStart(3, '0');", 'var scId = __override.newId();'],
  ["var id = 'BT_' + year + '_' + nextNum;", 'var id = __override.newId();'],
  ["var id = 'NV_' + year + '_' + nextNum;", 'var id = __override.newId();'],
  ['        } else {\n          appendRow(sheet, headers, hIdx, data);\n        }', "        } else {\n          if (!String(data.id || '').trim()) data.id = __override.newId();\n          appendRow(sheet, headers, hIdx, data);\n        }"]
];
function patchGas(src) {
  for (const [a, b] of ID_PATCHES) {
    const n = src.split(a).length - 1;
    if (n !== 1) throw new Error('Vá sinh ID: mẫu khớp ' + n + ' lần (cần 1): ' + a.slice(0, 60));
    src = src.replace(a, () => b);
  }
  return src;
}
const gasSrc = patchGas(fs.readFileSync(gasFile, 'utf8'));
const overrideSrc = `
;handleImageUpload = __override.handleImageUpload(jsonResponse);
// danh mục cho app quản trị tài khoản (vai trò, nhóm, địa bàn)
function __khaosatMeta() {
  var roles = _rolesMap(), groups = _groupsMap(), tabs = _knownDataTabs();
  return { roles: Object.keys(roles).map(function (k) { return { ma: k, ten: roles[k].ten, quyen: roles[k].quyen, benNgoai: !!roles[k].benNgoai }; }),
    groups: Object.keys(groups).map(function (k) { return { ma: k, ten: groups[k].ten, diaBan: groups[k].diaBan, trangThai: groups[k].trangThai }; }),
    diaBan: Object.keys(tabs).sort() };
}
// "Dữ liệu từ bản cũ cần xem" (bảng sheet_xung_dot) — chỉ quản trị viên
var __doPostOrig = doPost;
doPost = function (e) {
  var d = null; try { d = JSON.parse(e.postData.contents); } catch (x) {}
  if (d && (d.action === 'list_sheet_xung_dot' || d.action === 'resolve_sheet_xung_dot')) return __xdHandle(d);
  return __doPostOrig(e);
};
function __xdHandle(d) {
  var c = _authCtx(d);
  if (c.tokenState !== 'valid' || !c.user) return jsonResponse({ status: 'auth_required', message: 'Cần đăng nhập.' });
  if (c.user.state !== 'hoat_dong' || (c.user.perms || []).indexOf('quan_tri') < 0) return jsonResponse({ status: 'forbidden', message: 'Chỉ quản trị viên xem/xử lý dữ liệu từ bản cũ.' });
  if (d.action === 'list_sheet_xung_dot') return jsonResponse({ status: 'ok', items: __override.xdList(!!d.all) });
  var it = __override.xdGet(Number(d.stt));
  if (!it) return jsonResponse({ status: 'error', message: 'Không tìm thấy mục ' + d.stt });
  if (it.trang_thai !== 'cho') return jsonResponse({ status: 'error', message: 'Mục này đã được xử lý (' + it.trang_thai + ').' });
  var choice = String(d.choice || '');
  if (choice !== 'lay_sheet' && choice !== 'giu_may_chu') return jsonResponse({ status: 'error', message: 'Lựa chọn không hợp lệ' });
  var isNoId = /^\\(trống\\)#/.test(String(it.id)) || it.ly_do === 'khong_id';
  if (choice === 'lay_sheet' && isNoId) return jsonResponse({ status: 'error', message: 'Dòng không có ID: không tự thêm/ghi theo Sheet (tránh trùng trụ). Chọn "Bỏ qua"; cần thì nhập tay ở bản mới hoặc bổ sung ID trên Sheet.' });
  if (choice === 'lay_sheet') {
    var parts = String(it.bang).split('/'), tab = parts.pop();
    var ss = parts.length ? SpreadsheetApp.openById(__override.bookIdByName(parts.join('/'))) : SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(tab);
    if (!sh) return jsonResponse({ status: 'error', message: 'Không còn tab ' + tab });
    var vals = __override.typeRow(ss.getId(), tab, it.dong_sheet || []);
    var last = sh.getLastRow(), rowNum = -1;
    if (it.dong_may_chu) {
      // ID trùng trên Sheet: "Q_5#2" = lần xuất hiện thứ 2 của Q_5 → sửa đúng dòng đó
      var mm = String(it.id).match(/^(.*)#(\\d+)$/), want = mm ? mm[1] : String(it.id), nth = mm ? Number(mm[2]) : 1, seen = 0;
      var hdr = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0], kc = -1;
      for (var h = 0; h < hdr.length; h++) if (String(hdr[h]).trim().toLowerCase() === 'id') { kc = h; break; }
      if (kc < 0) return jsonResponse({ status: 'error', message: 'Tab ' + tab + ' không có cột ID — không ghi.' });
      if (last >= 2) {
        var ids = sh.getRange(2, kc + 1, last - 1, 1).getValues();
        for (var i = 0; i < ids.length; i++) if (String(ids[i][0]).trim() === want && ++seen === nth) { rowNum = i + 2; break; }
      }
      if (rowNum < 0) return jsonResponse({ status: 'error', message: 'Không tìm thấy dòng ' + it.id + ' trên máy chủ (đã đổi/xoá sau khi phát hiện) — không ghi. Bấm "Giữ bản máy chủ" hoặc tải lại.' });
    } else rowNum = last + 1;   // dòng có ID đã xoá ở bản mới → thêm lại theo Sheet (1 lần; ảnh chụp cập nhật)
    __override.markSheet(ss.getId(), true);
    try {
      if (vals.length) sh.getRange(rowNum, 1, 1, vals.length).setValues([vals]);
      var lc = sh.getLastColumn();
      if (lc > vals.length) sh.getRange(rowNum, vals.length + 1, 1, lc - vals.length).clearContent();
    } finally { __override.markSheet(ss.getId(), false); }
  }
  __override.xdResolve(it.stt, choice, c.user.username);
  _logToHistory({ loaiThaoTac: 'xung_dot_' + choice, id: String(it.id), tenTru: String((it.dong_sheet || [])[1] || ''),
    nguoiThucHien: c.user.username, chiTiet: JSON.stringify({ bang: it.bang, stt: it.stt }) });
  return jsonResponse({ status: 'ok', stt: it.stt, choice: choice });
}
function __get(n) { return eval(n); }
return __get;`;
// eslint-disable-next-line no-new-func
const gasFactory = new Function(...SVC_NAMES, gasSrc + overrideSrc);

const override = {
  newId: () => 'M-' + crypto.randomUUID(),
  xdList: all => call('xdList', { all: !!all }).items,
  xdGet: stt => (call('xdList', { all: true }).items || []).find(x => Number(x.stt) === stt) || null,
  xdResolve: (stt, choice, by) => { rt.pending.push({ t: 'xungdot_resolve', stt, choice, by }); },
  bookIdByName: name => { for (const b of rt.books.values()) if (b.live && b.name === name) return b.id; throw new Error('Không có bảng tính ' + name); },
  markSheet: (bookId, on) => { const b = rt.book(bookId); if (b) b._src = on ? 'sheet' : null; },
  typeRow: (bookId, tab, disp) => { const b = rt.book(bookId); const s = b && b.sheet(tab); return typeDisplayRow(disp, s ? s.textCols : new Set()); },
  // Ảnh lưu trên máy chủ thay cho Drive — trả đường dẫn /img/<tệp>
  handleImageUpload: jsonResponse => function (imageBase64, soTru, ext) {
    try {
      if (!imageBase64) return jsonResponse({ status: 'error', message: 'Thiếu dữ liệu ảnh (imageBase64).' });
      const ts = codec.formatDate(new Date(), 'Asia/Ho_Chi_Minh', "yyyyMMdd'T'HHmmss");
      const safe = String(soTru || 'img').replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
      const e = /^(png|jpg|jpeg|webp)$/i.test(String(ext || '')) ? String(ext).toLowerCase() : 'jpg';
      let name = safe + '-' + ts + '.' + e, k = 1;
      const dir = process.env.IMAGE_DIR || '/data/images';
      fs.mkdirSync(dir, { recursive: true });
      while (fs.existsSync(path.join(dir, name))) name = safe + '-' + ts + '-' + (k++) + '.' + e;
      fs.writeFileSync(path.join(dir, name), Buffer.from(String(imageBase64), 'base64'));
      return jsonResponse({ status: 'ok', path: '/img/' + name, fileId: name });
    } catch (err) {
      return jsonResponse({ status: 'error', message: 'Lưu ảnh lỗi: ' + err.message });
    }
  }
};

function freshGas() {
  const svc = buildServices(rt);
  return gasFactory(...SVC_NAMES.map(n => (n === '__override' ? override : svc[n])));
}

function outOf(res) {
  if (res && typeof res.getContent === 'function') return { body: res.getContent(), type: res.getMimeType ? res.getMimeType() : 'text/plain' };
  if (res === undefined || res === null) return { body: '', type: 'text/plain' };
  return { body: typeof res === 'string' ? res : JSON.stringify(res), type: 'application/json' };
}

function handle(msg) {
  try {
    if (ACC && (msg.kind === 'post' || msg.kind === 'get' || msg.kind === 'run')) accSync();
    rt.actor = 'khaosat'; rt.accSelf = '';
    if (msg.kind === 'post') {
      let d = null;
      try { d = JSON.parse(msg.body || '{}'); rt.actor = 'khaosat:' + String(d.action || '?'); } catch (e) { /* bỏ */ }
      if (ACC && d && typeof d === 'object') {
        const pe = accPwPolicy(d);
        if (pe) return outOf({ status: 'error', message: pe });
        if (d.action === 'change_credentials') rt.accSelf = String(d.username || '').trim();   // GAS kiểm mật khẩu hiện tại trước khi ghi
      }
      const get = freshGas();
      const res = get('doPost')({ postData: { contents: msg.body, type: msg.ctype || 'text/plain', length: msg.body.length }, parameter: msg.query || {}, parameters: {}, contentLength: msg.body.length });
      rt.flush();
      return outOf(res);
    }
    if (msg.kind === 'get') {
      const get = freshGas();
      const res = get('doGet')({ parameter: msg.query || {}, parameters: {} });
      rt.flush();
      return outOf(res);
    }
    if (msg.kind === 'run') {          // trigger / tác vụ hẹn giờ
      const get = freshGas();
      const fn = get(msg.fn);
      if (typeof fn !== 'function') throw new Error('Không có hàm ' + msg.fn);
      const r = fn.apply(null, msg.args || []);
      rt.flush();
      return outOf(r);
    }
    if (msg.kind === 'csv') return csv(msg);
    if (msg.kind === 'sheetSync') return sheetSync(msg);
    if (msg.kind === 'triggers') return { body: JSON.stringify(rt.triggers()), type: 'application/json' };
    if (msg.kind === 'sheetList') {
      const out = [];
      for (const b of rt.books.values()) if (b.live) for (const s of b.sheets) out.push({ book: b.id, bookName: b.name, gid: s.gid, name: s.name, rows: s.lastRow() });
      return { body: JSON.stringify(out), type: 'application/json' };
    }
    throw new Error('Yêu cầu không hợp lệ');
  } catch (e) {
    // Lỗi giữa chừng: vẫn ghi phần đã đổi (GAS cũng không hoàn tác ô đã ghi). Ghi CSDL lỗi → nạp lại
    // toàn bộ trạng thái từ CSDL để RAM không lệch với dữ liệu đã lưu.
    if (!rt.needReload) { try { rt.flush(); } catch (e2) { console.error('flush lỗi', e2.message); } }
    if (rt.needReload) { try { init(); } catch (e3) { console.error('nạp lại lỗi', e3.message); } }
    const m = /ACC_DENY:(.*)/.exec(String(e && e.message || ''));
    if (m) return outOf({ status: 'error', message: m[1] });
    return { error: String(e && e.stack || e) };
  }
}
// Chính sách mật khẩu chung lvp_accounts (≥ 8, có chữ và số) cho mọi mật khẩu đặt từ khaosat — kiểm TRƯỚC khi chạy GAS
const accLib = require('../accounts/lib');
function accPwPolicy(d) {
  const pw = d.action === 'create_user' ? (d.newUser || {}).password
    : (d.action === 'reset_password' || d.action === 'change_credentials') ? d.newPassword : undefined;
  if (pw === undefined || pw === null || (d.action === 'change_credentials' && pw === '')) return null;
  return accLib.checkPolicy(pw);
}

// ── NHẬP BỔ SUNG một chiều Sheet (bản cũ) → máy chủ. CHỈ THÊM dòng có ID mới (nguon='sheet');
// không xoá, không ghi đè; dòng đã có mà Sheet khác đi / dòng không ID → sheet_xung_dot.
// Lỗi (code 4: CSV/ô sai, tiêu đề khác; 6: Sheet mất cột ID / Sheet trống) → KHÔNG đổi gì ở tab đó.
const disp = v => { const d = codec.decCell(v); return d === '' || d === null || d === undefined ? '' : String(codec.displayCell(d)); };
const trimTail = a => { const x = a.slice(); while (x.length && (x[x.length - 1] === '' || x[x.length - 1] === null || x[x.length - 1] === undefined)) x.pop(); return x; };
function typeDisplayRow(row, textCols) { return trimTail(row.map(v => String(v === null || v === undefined ? '' : v))).map((v, j) => textCols.has(j + 1) ? v : codec.inferCell(v)); }
const keyIdx = h => h.findIndex(x => String(x || '').trim().toLowerCase() === 'id');
const SYNC_DENY = new Set(['TaiKhoan', 'LichSu', 'VaiTro', 'NhomNguoiDung', 'Setting', 'Phan quyen', 'ApiKeys']);
function sheetSync({ book, tab, csv, style, label }) {
  const R = (code, status, extra) => ({ body: JSON.stringify({ tab, code, status, ...extra }), type: 'application/json' });
  if (SYNC_DENY.has(String(tab))) return R(0, 'deny', { message: 'Tab tài khoản/nhật ký/cài đặt — không nhập bổ sung' });
  const b = rt.book(book || MAIN_ID());
  if (!b) return R(4, 'error', { message: 'Không có bảng tính ' + book });
  const s = b.sheet(tab);
  if (!s) return R(0, 'skip', { message: 'Tab chưa có ở máy chủ — cần nạp lần đầu (import-sheet)' });
  const text = String(csv || '');
  const rows = codec.parseCsv(text).map(trimTail);
  // CSV đọc vào phải dựng lại trùng từng byte → hiểu đúng từng ô
  const tmp = new Book({ id: 'x', name: 'x', sheets: [{ gid: 1, name: 'x', rows }] });
  const back = style === 'gviz' ? codec.renderGvizCsv(tmp.sheets[0]) : codec.renderPubCsv(tmp.sheets[0]);
  if (back !== text.replace(style === 'gviz' ? /\n+$/ : /(\r\n)+$/, '')) return R(4, 'error', { message: 'CSV không dựng lại trùng byte — không nhập' });
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  if (!rows.length) return R(6, 'error', { message: 'Sheet trống — không đổi gì' });
  const hS = rows[0].map(String), hM = trimTail((s.rows[0] || []).map(disp));
  const kM = keyIdx(hM);
  if (kM < 0) return R(0, 'no_id', { message: 'Tab không có cột ID — không nhập bổ sung (cần anh duyệt thêm cột ID trên Sheet)' });
  const kS = keyIdx(hS);
  if (kS < 0) return R(6, 'error', { message: 'Sheet mất cột ID — không đổi gì' });
  if (JSON.stringify(trimTail(hS)) !== JSON.stringify(hM)) return R(4, 'error', { message: 'Tiêu đề cột trên Sheet khác máy chủ — không nhập', sheet: trimTail(hS), mayChu: hM });
  const data = rows.slice(1).map((r, i) => ({ r, n: i + 2 })).filter(x => x.r.some(v => v !== ''));
  const srvN = s.lastRow();
  // "xoá trắng": Sheet hết dòng mà máy chủ còn dòng từng có trên Sheet (ID không phải "M-" do bản mới sinh)
  let fromSheet = 0;
  for (let i = 2; i <= srvN; i++) { const id = disp((s.rows[i - 1] || [])[kM]).trim(); if (id && !/^M-/.test(id)) fromSheet++; }
  if (!data.length && fromSheet > 0) return R(6, 'error', { message: 'Sheet không còn dòng dữ liệu (bị xoá trắng?) — không đổi gì' });
  const wide = data.filter(x => x.r.length > hM.length);
  if (wide.length) return R(4, 'error', { message: 'Ô nằm ngoài cột tiêu đề ở dòng ' + wide.slice(0, 10).map(x => x.n).join(', ') });
  // dòng máy chủ theo ID (giữ thứ tự để ghép ID trùng lần lượt)
  const byId = new Map(), noIdPool = new Map();   // dòng máy chủ không ID: theo nội dung (đã có thì không báo)
  for (let i = 2; i <= srvN; i++) {
    const row = s.rows[i - 1] || []; const id = disp(row[kM]).trim();
    if (!id) { const sig = JSON.stringify(trimTail(row.map(disp))); if (sig !== '[]') noIdPool.set(sig, (noIdPool.get(sig) || 0) + 1); continue; }
    (byId.get(id) || byId.set(id, []).get(id)).push(i);
  }
  const used = new Map(), usedNo = new Map(), adds = [], xd = [], same = [], snaps = [];
  const bang = label || (b.id === MAIN_ID() ? tab : b.name + '/' + tab);
  // ảnh chụp lần nhập trước: ID đã biết (kể cả đã xoá/đổi ở bản mới) + nội dung Sheet lúc đó
  const snap = new Map(call('snapList', { bang }).snaps);
  const seed = snap.size === 0;              // tab chưa có ảnh chụp (triển khai trước bản này) → lấy Sheet hiện tại làm mốc
  const J = x => JSON.stringify(x);
  for (const { r } of data) {
    const id = String(r[kS] || '').trim();
    if (!id) {
      // dòng không ID: khoá = chữ ký nội dung (+ lần xuất hiện) — ổn định qua các lần sync, không phụ thuộc vị trí.
      // Đã có ảnh chụp → Sheet không đổi dòng này → bỏ qua (kể cả khi bản mới đã sửa dòng tương ứng).
      const sig = J(r), h = crypto.createHash('sha1').update(sig).digest('hex').slice(0, 12);
      const kk = (usedNo.get(h) || 0) + 1; usedNo.set(h, kk);
      const key = '(trống)#' + h + (kk > 1 ? '#' + kk : '');
      if (snap.has(key)) { same.push(key); continue; }
      const n = noIdPool.get(sig) || 0;
      if (n > 0) { noIdPool.set(sig, n - 1); same.push(key); snaps.push({ id: key, dong: r }); }   // có y hệt trên máy chủ → ghi nhận
      else xd.push({ id: key, dongSheet: r, dongMayChu: null, lyDo: 'khong_id' });                  // dòng không ID mới / Sheet đã sửa
      continue;
    }
    const list = byId.get(id) || [], k = used.get(id) || 0; used.set(id, k + 1);
    const key = k ? id + '#' + (k + 1) : id;            // ID trùng trên Sheet: lần xuất hiện thứ k+1
    const old = snap.get(key);
    const srv = k < list.length ? trimTail((s.rows[list[k] - 1] || []).map(disp)) : null;
    if (old === undefined && !seed) {
      if (srv === null) { adds.push(r); snaps.push({ id: key, dong: r }); }            // ID MỚI trên Sheet → thêm
      else if (J(srv) === J(r)) { same.push(key); snaps.push({ id: key, dong: r }); }  // có sẵn (vd nạp trước khi có ảnh chụp)
      else { xd.push({ id: key, dongSheet: r, dongMayChu: srv, lyDo: 'sheet_doi' }); }
      continue;
    }
    if (old === undefined) {                             // khởi tạo ảnh chụp cho tab cũ
      snaps.push({ id: key, dong: r });
      if (srv === null) adds.push(r); else same.push(key);
      continue;
    }
    if (J(old) === J(r)) { same.push(key); continue; }   // Sheet không đổi → bỏ qua (kể cả khi bản mới đã sửa / đã xoá dòng)
    // CHÍNH Sheet đổi so với lần nhập trước → chờ anh xem; không ghi đè, không thêm lại dòng đã xoá ở bản mới
    xd.push({ id: key, dongSheet: r, dongSheetCu: old, dongMayChu: srv, mayChuDaSua: srv !== null && J(srv) !== J(old),
      lyDo: srv === null ? 'da_xoa_tren_may_chu' : 'sheet_doi' });
  }
  b._src = 'sheet';
  try { for (const r of adds) s.appendRow(typeDisplayRow(r, s.textCols).map(codec.encCell)); } finally { b._src = null; }
  for (const x of xd) rt.pending.push({ t: 'xungdot', bang, id: x.id, dongSheet: x.dongSheet, dongSheetCu: x.dongSheetCu, dongMayChu: x.dongMayChu, mayChuDaSua: x.mayChuDaSua, lyDo: x.lyDo, tieuDe: hM });
  if (snaps.length) rt.pending.push({ t: 'snaps', bang, ids: snaps.map(x => x.id), dongs: snaps.map(x => x.dong) });   // 1 câu lệnh cho cả tab
  // mục chờ xem không còn đúng (Sheet đã trở lại giống máy chủ / dòng đã xoá trên Sheet) → bỏ; mục đã xử lý giữ làm lịch sử
  rt.pending.push({ t: 'xungdot_prune', bang, keep: xd.map(x => x.id) });
  rt.flush();
  return R(0, 'ok', { seeded: seed ? snaps.length : 0, added: adds.length, addedIds: adds.slice(0, 50).map(r => r[kS]), conflicts: xd.filter(x => x.dongMayChu).length,
    emptyId: xd.filter(x => !x.dongMayChu).length, same: same.length, sheetRows: data.length });
}

// CSV giống Google: pub (theo gid) / gviz (theo tên tab)
// Tab được đọc công khai qua /api/csv: tab dữ liệu trụ (tiêu đề cột B = "Tên trụ") + tab app đọc qua CSV.
// Không bao giờ: tài khoản, nhật ký, phân quyền, cài đặt, tab ẩn (bản chụp khôi phục), book không đang dùng.
const CSV_PUBLIC_EXTRA = new Set(['SuCo', 'BaoTri', 'NhiemVu']);
const CSV_DENY = new Set(['TaiKhoan', 'LichSu', 'VaiTro', 'NhomNguoiDung', 'Setting', 'Phan quyen', 'ApiKeys', 'OffsetPresets', 'DuongVe', 'DiaBan']);
function csvAllowed(b, s) {
  if (!b.live || !s || s.hidden || CSV_DENY.has(s.name) || /^_/.test(s.name)) return false;
  if (CSV_PUBLIC_EXTRA.has(s.name)) return true;
  const h = s.rows[0] || [];
  return String(h[1] || '').trim() === 'Tên trụ' && String(h[0] || '').trim() === 'ID';
}
function csv({ book, gid, sheet, style, pub }) {
  const b = rt.book(book || MAIN_ID());
  if (!b) return { status: 404, body: 'Không có bảng tính', type: 'text/plain' };
  let s = null;
  if (sheet) s = b.sheet(sheet);
  else if (gid !== undefined && gid !== null && gid !== '') s = b.sheetByGid(gid);
  else s = b.sheets[0];
  // Tên tab nhạy cảm bị chặn kể cả khi tab chưa có ở đây (không để gviz rơi về tab đầu, gây hiểu lầm)
  if (pub && sheet && CSV_DENY.has(String(sheet))) return { status: 403, body: 'Không được đọc tab này', type: 'text/plain; charset=utf-8' };
  if (!s) {
    // gviz: tab sai → Google trả tab đầu (đã ghi nhận trong gas-khaosat.js); pub: lỗi
    if (style === 'gviz') s = b.sheets[0]; else return { status: 400, body: 'Không tìm thấy trang tính', type: 'text/plain' };
  }
  if (pub && !csvAllowed(b, s)) return { status: 403, body: 'Không được đọc tab này', type: 'text/plain; charset=utf-8' };
  const body = style === 'gviz' ? codec.renderGvizCsv(s) : codec.renderPubCsv(s);
  return { body, type: 'text/csv; charset=utf-8' };
}

init();
parentPort.on('message', msg => {
  const t0 = Date.now();
  const out = handle(msg);
  rt.evict();
  out.ms = Date.now() - t0;
  parentPort.postMessage({ id: msg.id, ...out });
});
parentPort.postMessage({ ready: true });
