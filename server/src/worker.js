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

const { syncPort, sab, gasFile } = workerData;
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
    for (const b of this.books.values()) {
      for (const o of b.takeOps()) {
        if (o.t === 'row') ops.push({ t: 'row', book: b.id, gid: o.gid, r: o.r, v: o.v.map(codec.encCell) });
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

function init() {
  rt.books.clear(); rt.drive.clear(); rt.props.clear(); rt._trig.clear(); rt.pending = []; rt.needReload = false;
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
const gasSrc = fs.readFileSync(gasFile, 'utf8');
const overrideSrc = `
;handleImageUpload = __override.handleImageUpload(jsonResponse);
function __get(n) { return eval(n); }
return __get;`;
// eslint-disable-next-line no-new-func
const gasFactory = new Function(...SVC_NAMES, gasSrc + overrideSrc);

const override = {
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
    if (msg.kind === 'post') {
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
    if (msg.kind === 'triggers') return { body: JSON.stringify(rt.triggers()), type: 'application/json' };
    if (msg.kind === 'sheetList') {
      const out = [];
      for (const b of rt.books.values()) if (b.live) for (const s of b.sheets) out.push({ book: b.id, gid: s.gid, name: s.name, rows: s.lastRow() });
      return { body: JSON.stringify(out), type: 'application/json' };
    }
    throw new Error('Yêu cầu không hợp lệ');
  } catch (e) {
    // Lỗi giữa chừng: vẫn ghi phần đã đổi (GAS cũng không hoàn tác ô đã ghi). Ghi CSDL lỗi → nạp lại
    // toàn bộ trạng thái từ CSDL để RAM không lệch với dữ liệu đã lưu.
    if (!rt.needReload) { try { rt.flush(); } catch (e2) { console.error('flush lỗi', e2.message); } }
    if (rt.needReload) { try { init(); } catch (e3) { console.error('nạp lại lỗi', e3.message); } }
    return { error: String(e && e.stack || e) };
  }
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
