// Giả lập các dịch vụ Google Apps Script mà gas-khaosat.js dùng.
// Trạng thái bền (book, drive, properties, trigger) nằm trong `rt` (Runtime) sống suốt tiến trình;
// mỗi request tạo bộ global mới (như GAS: mỗi lần chạy là biến toàn cục mới).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { formatDate } = require('./codec');

const MAIN_ID = () => process.env.MAIN_SPREADSHEET_ID || '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
const BASE_URL = () => (process.env.PUBLIC_BASE_URL || 'https://khaosat.lavipco.com').replace(/\/$/, '');

// ── bytes (GAS dùng mảng số có dấu −128..127) ──
const toSigned = buf => Array.from(buf, b => (b > 127 ? b - 256 : b));
const toBuf = x => {
  if (Buffer.isBuffer(x)) return x;
  if (Array.isArray(x)) return Buffer.from(x.map(b => b & 255));
  if (x && typeof x.getBytes === 'function') return toBuf(x.getBytes());
  return Buffer.from(String(x), 'utf8');
};

function makeIterator(list) {
  let i = 0;
  return { hasNext: () => i < list.length, next: () => { if (i >= list.length) throw new Error('Không còn phần tử'); return list[i++]; } };
}

class Blob {
  constructor(bytes, type, name) { this._b = toBuf(bytes || []); this._t = type || 'application/octet-stream'; this._n = name || null; }
  getBytes() { return toSigned(this._b); }
  getDataAsString(cs) { return this._b.toString('utf8'); }
  getContentType() { return this._t; }
  setContentType(t) { this._t = t; return this; }
  getName() { return this._n; }
  setName(n) { this._n = n; return this; }
  copyBlob() { return new Blob(this._b, this._t, this._n); }
  getAs() { return this; }
}

function buildServices(rt, ctxRef) {
  const { decCell, encCell } = require('./codec');
  const chain = function () { return this; };

  // ═════════ SpreadsheetApp ═════════
  const { parseVnNumber } = require('./codec');
  // Apps Script setValue(chuỗi) → Sheet tự đổi "10,85" thành số (trừ cột định dạng @)
  const asEntered = (sheet, col, v) => {
    // Chỉ đổi số nguyên / thập phân dấu phẩy (như Sheet vùng VN). Chuỗi có dấu chấm ("10.851") để
    // nguyên chuỗi: Sheet coi "." là phân cách nghìn → 10851 làm hỏng toạ độ; normalize_coords xử lý sau.
    if (typeof v === 'string' && !sheet.textCols.has(col) && /^[-+]?\d+(?:,\d+)?$/.test(v)) { const n = parseVnNumber(v); if (n !== null) return n; }
    return encCell(v === null || v === undefined ? '' : v);
  };
  function wrapRange(sheet, r, c, nr, nc) {
    if (!(r >= 1) || !(c >= 1)) throw new Error('Phạm vi tọa độ nằm ngoài kích thước của trang tính.');
    nr = nr === undefined ? 1 : nr; nc = nc === undefined ? 1 : nc;
    if (nr < 1 || nc < 1) throw new Error('Số hàng trong phạm vi phải lớn hơn hoặc bằng 1.');
    const R = {
      getValues() {
        const out = [];
        for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(decCell(sheet.get(r + i, c + j))); out.push(row); }
        return out;
      },
      getDisplayValues() { const { displayCell } = require('./codec'); return R.getValues().map(row => row.map(displayCell)); },
      getValue() { return decCell(sheet.get(r, c)); },
      setValues(v) {
        if (!Array.isArray(v) || v.length !== nr || v.some(x => !Array.isArray(x) || x.length !== nc))
          throw new Error('Số hàng hoặc cột trong dữ liệu không khớp với phạm vi. Dữ liệu có ' + (v && v.length) + ' nhưng phạm vi có ' + nr + '.');
        sheet.write(r, c, v.map(row => row.map((x, j) => asEntered(sheet, c + j, x))));
        return R;
      },
      setValue(v) {
        const block = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(asEntered(sheet, c + j, v)); block.push(row); }
        sheet.write(r, c, block); return R;
      },
      clearContent() { sheet.clear(r, c, nr, nc); return R; },
      clear() { sheet.clear(r, c, nr, nc); return R; },
      getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc,
      getLastRow: () => r + nr - 1, getLastColumn: () => c + nc - 1,
      getSheet: () => wrapSheet(sheet),
      getA1Notation() { const col = n => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }; return col(c) + r + (nr > 1 || nc > 1 ? ':' + col(c + nc - 1) + (r + nr - 1) : ''); },
      copyTo(dest) {
        const vals = R.getValues();
        const ds = dest._sheet, dr = dest.getRow(), dc = dest.getColumn();
        ds.write(dr, dc, vals.map(row => row.map(encCell)));
      },
      sort() { // sắp xếp hàng trong phạm vi
        const spec = arguments[0];
        const specs = (Array.isArray(spec) ? spec : [spec]).map(s => typeof s === 'number' ? { column: s, ascending: true } : s);
        const rows = R.getValues();
        rows.sort((a, b) => { for (const s of specs) { const k = s.column - c; const x = a[k], y = b[k]; if (x < y) return s.ascending === false ? 1 : -1; if (x > y) return s.ascending === false ? -1 : 1; } return 0; });
        R.setValues(rows); return R;
      },
      setNumberFormat(f) {
        let ch = false;
        for (let j = 0; j < nc; j++) { const col = c + j; if (f === '@' ? !sheet.textCols.has(col) : sheet.textCols.has(col)) { ch = true; if (f === '@') sheet.textCols.add(col); else sheet.textCols.delete(col); } }
        if (ch) sheet.book.touchMeta(sheet);
        return R;
      },
      setNumberFormats: chain, setFontWeight: chain, setFontWeights: chain, setBackground: chain, setBackgrounds: chain,
      setHorizontalAlignment: chain, setVerticalAlignment: chain, setWrap: chain, setFontColor: chain, setFontSize: chain, setBorder: chain,
      setDataValidation: chain, setNote: chain, merge: chain, setFontFamily: chain, setWrapStrategy: chain, activate: chain,
      _sheet: sheet
    };
    return R;
  }
  const sheetCache = new WeakMap();
  function wrapSheet(sheet) {
    if (sheetCache.has(sheet)) return sheetCache.get(sheet);
    const S = {
      getName: () => sheet.name,
      setName(n) { if (sheet.book.sheet(n) && sheet.book.sheet(n) !== sheet) throw new Error('Đã có trang tính có tên "' + n + '".'); sheet.name = String(n); sheet.book.touchMeta(sheet); return S; },
      getSheetId: () => sheet.gid,
      getIndex: () => sheet.book.sheets.indexOf(sheet) + 1,
      getParent: () => wrapBook(sheet.book),
      getLastRow: () => sheet.lastRow(),
      getLastColumn: () => sheet.lastCol(),
      getMaxRows: () => sheet.maxRows(),
      getMaxColumns: () => sheet.maxCols(),
      getRange(a, b, c, d) {
        if (typeof a === 'string') {
          const m = a.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
          if (!m) throw new Error('Không tìm thấy phạm vi: ' + a);
          const col = s => s.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
          const r1 = +m[2], c1 = col(m[1]);
          const r2 = m[4] ? +m[4] : r1, c2 = m[3] ? col(m[3]) : c1;
          return wrapRange(sheet, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
        }
        return wrapRange(sheet, a, b, c, d);
      },
      getRangeList(list) {
        const rs = (list || []).map(a => S.getRange(a));
        const L = { getRanges: () => rs };
        ['setFontWeight', 'setBackground', 'setHorizontalAlignment', 'setWrap', 'setFontColor'].forEach(k => { L[k] = () => L; });
        L.setNumberFormat = f => { rs.forEach(x => x.setNumberFormat(f)); return L; };
        L.clearContent = () => { rs.forEach(x => x.clearContent()); return L; };
        return L;
      },
      getDataRange() { return wrapRange(sheet, 1, 1, Math.max(1, sheet.lastRow()), Math.max(1, sheet.lastCol())); },
      appendRow(vals) { sheet.appendRow((vals || []).map((x, j) => asEntered(sheet, j + 1, x))); return S; },
      deleteRow(r) { if (r < 1 || r > sheet.maxRows()) throw new Error('Các hàng nằm ngoài giới hạn.'); sheet.deleteRows(r, 1); return S; },
      deleteRows(r, n) { sheet.deleteRows(r, n); return S; },
      insertRowsAfter(r, n) { sheet.insertRowsAfter(r, n); return S; },
      insertRowAfter(r) { sheet.insertRowsAfter(r, 1); return S; },
      insertRowBefore(r) { sheet.insertRowsAfter(r - 1, 1); return S; },
      insertColumnsAfter(c, n) { sheet.insertColumnsAfter(c, n); return S; },
      setFrozenRows(n) { sheet.frozen = n; sheet.book.touchMeta(sheet); return S; },
      getFrozenRows: () => sheet.frozen,
      hideSheet() { sheet.hidden = true; sheet.book.touchMeta(sheet); return S; },
      showSheet() { sheet.hidden = false; sheet.book.touchMeta(sheet); return S; },
      isSheetHidden: () => sheet.hidden,
      clear() { sheet.clear(1, 1, sheet.rows.length, Math.max(1, sheet.lastCol())); return S; },
      clearContents() { return S.clear(); },
      copyTo(destBook) {
        const db = destBook._book;
        let name = 'Bản sao của ' + sheet.name, k = 2;
        while (db.sheet(name)) name = 'Bản sao ' + (k++) + ' của ' + sheet.name;
        const ns = db.addSheet(name);
        ns.write(1, 1, sheet.rows.map(r => (r || []).slice()));
        ns.frozen = sheet.frozen; ns.textCols = new Set(sheet.textCols); db.touchMeta(ns);
        return wrapSheet(ns);
      },
      activate: () => S, autoResizeColumns: () => S, autoResizeColumn: () => S, setColumnWidth: () => S, setColumnWidths: () => S,
      setTabColor: () => S, protect: () => ({ setDescription: chain, setWarningOnly: chain }),
      getFilter: () => null, _sheet: sheet
    };
    sheetCache.set(sheet, S);
    return S;
  }
  const bookCache = new WeakMap();
  function wrapBook(book) {
    if (bookCache.has(book)) return bookCache.get(book);
    const B = {
      getId: () => book.id,
      getName: () => book.name,
      getUrl: () => 'https://docs.google.com/spreadsheets/d/' + book.id + '/edit',
      getSheetByName: n => { const s = book.sheet(String(n)); return s ? wrapSheet(s) : null; },
      getSheets: () => book.sheets.map(wrapSheet),
      getSheetById: g => { const s = book.sheetByGid(g); return s ? wrapSheet(s) : null; },
      insertSheet(name, idx) {
        if (typeof name === 'number') { idx = name; name = undefined; }
        if (!name) { let k = book.sheets.length + 1; name = 'Trang tính' + k; while (book.sheet(name)) name = 'Trang tính' + (++k); }
        return wrapSheet(book.addSheet(String(name), idx));
      },
      deleteSheet(s) { book.removeSheet(s._sheet); },
      getActiveSheet: () => wrapSheet(book.sheets[0]),
      getSpreadsheetTimeZone: () => 'Asia/Ho_Chi_Minh',
      getSpreadsheetLocale: () => 'vi_VN',
      toast: () => {}, flush: () => {},
      _book: book
    };
    bookCache.set(book, B);
    return B;
  }
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => wrapBook(rt.book(MAIN_ID())),
    getActive: () => wrapBook(rt.book(MAIN_ID())),
    openById(id) {
      const b = rt.book(String(id));
      if (!b) throw new Error('Unexpected error while getting the method or property openById on object SpreadsheetApp. Không tìm thấy tệp ' + id);
      return wrapBook(b);
    },
    openByUrl(u) { const m = String(u).match(/\/d\/([^/]+)/); return SpreadsheetApp.openById(m ? m[1] : u); },
    flush: () => {},
    getUi: () => ({ alert: (...a) => { rt.log('UI.alert', a[0]); }, ButtonSet: {}, Button: {} }),
    CopyPasteType: { PASTE_NORMAL: 'PASTE_NORMAL', PASTE_VALUES: 'PASTE_VALUES', PASTE_FORMAT: 'PASTE_FORMAT' },
    newDataValidation: () => new Proxy({}, { get: (t, k) => k === 'build' ? () => ({}) : () => t }),
    BorderStyle: {}, WrapStrategy: {}
  };

  // ═════════ DriveApp ═════════
  function wrapFile(f) {
    const F = {
      getId: () => f.id,
      getName: () => f.name,
      setName(n) { f.name = String(n); rt.saveFile(f); return F; },
      getUrl: () => f.mime === 'folder' ? 'https://drive.google.com/drive/folders/' + f.id
        : f.mime === 'spreadsheet' ? 'https://docs.google.com/spreadsheets/d/' + f.id + '/edit' : BASE_URL() + '/files/' + f.id,
      getDescription: () => f.description || '',
      setDescription(d) { f.description = String(d || ''); rt.saveFile(f); return F; },
      isTrashed: () => !!f.trashed,
      setTrashed(v) {
        f.trashed = !!v; rt.saveFile(f);
        const b = f.mime === 'spreadsheet' && rt.books.get(f.id);
        if (v && f.mime === 'spreadsheet' && !(b && b.live)) { rt.books.delete(f.id); rt.pending.push({ t: 'dropbook', id: f.id }); }   // bản sao lưu vào thùng rác → giải phóng dung lượng
        return F;
      },
      getParents: () => makeIterator((f.parents || []).map(id => rt.drive.get(id)).filter(Boolean).map(wrapFile)),
      getOwner: () => ({ getEmail: () => f.owner || rt.ownerEmail(), getName: () => 'owner' }),
      getSharingAccess: () => f.sharing || 'PRIVATE',
      setSharing(a) { f.sharing = String(a); rt.saveFile(f); return F; },
      getMimeType: () => f.mime === 'spreadsheet' ? 'application/vnd.google-apps.spreadsheet' : f.mime === 'folder' ? 'application/vnd.google-apps.folder' : f.mime,
      getDateCreated: () => new Date(f.created_at),
      getLastUpdated: () => new Date(f.created_at),
      getSize: () => 0,
      makeCopy(name, folder) {
        if (f.mime !== 'spreadsheet') throw new Error('Chỉ hỗ trợ sao chép spreadsheet');
        const nid = rt.newId();
        rt.copyBook(f.id, nid, String(name || ('Bản sao của ' + f.name)));
        const nf = { id: nid, name: String(name || ('Bản sao của ' + f.name)), mime: 'spreadsheet', parents: folder ? [folder.getId()] : [], description: '', trashed: false, sharing: 'PRIVATE', owner: rt.ownerEmail(), created_at: new Date().toISOString() };
        rt.saveFile(nf);
        return wrapFile(nf);
      },
      // thư mục
      getFiles: () => makeIterator([...rt.drive.values()].filter(x => x.mime !== 'folder' && (x.parents || []).includes(f.id)).map(wrapFile)),
      getFolders: () => makeIterator([...rt.drive.values()].filter(x => x.mime === 'folder' && (x.parents || []).includes(f.id)).map(wrapFile)),
      createFile(blob) {
        const nid = rt.newId();
        const name = blob.getName ? (blob.getName() || nid) : nid;
        const dir = rt.fileDir();
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, nid), toBuf(blob.getBytes()));
        const nf = { id: nid, name, mime: blob.getContentType ? blob.getContentType() : 'application/octet-stream', parents: [f.id], description: '', trashed: false, sharing: 'PRIVATE', owner: rt.ownerEmail(), created_at: new Date().toISOString() };
        rt.saveFile(nf);
        return wrapFile(nf);
      },
      createFolder(name) { return DriveApp.createFolder(name, f.id); },
      addEditor: () => F, addViewer: () => F, removeEditor: () => F
    };
    return F;
  }
  const DriveApp = {
    Access: { ANYONE: 'ANYONE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', DOMAIN: 'DOMAIN', DOMAIN_WITH_LINK: 'DOMAIN_WITH_LINK', PRIVATE: 'PRIVATE' },
    Permission: { VIEW: 'VIEW', EDIT: 'EDIT', COMMENT: 'COMMENT', NONE: 'NONE', OWNER: 'OWNER' },
    getFileById(id) {
      const f = rt.drive.get(String(id));
      if (!f || f.mime === 'folder') {
        // book sống (file chính/ngoài) luôn có thể mở như file
        const b = rt.book(String(id));
        if (b && !f) { const nf = { id: b.id, name: b.name, mime: 'spreadsheet', parents: [], description: '', trashed: false, sharing: 'PRIVATE', owner: rt.ownerEmail(), created_at: new Date().toISOString() }; rt.saveFile(nf); return wrapFile(nf); }
        throw new Error('Không có mục nào có mã nhận dạng đã cho hoặc bạn không có quyền truy cập vào mục đó. (not found) ' + id);
      }
      return wrapFile(f);
    },
    getFolderById(id) {
      const f = rt.drive.get(String(id));
      if (!f || f.mime !== 'folder') throw new Error('Không có mục nào có mã nhận dạng đã cho hoặc bạn không có quyền truy cập vào mục đó. (not found) ' + id);
      return wrapFile(f);
    },
    createFolder(name, parent) {
      const nf = { id: rt.newId(), name: String(name), mime: 'folder', parents: parent ? [parent] : [], description: '', trashed: false, sharing: 'PRIVATE', owner: rt.ownerEmail(), created_at: new Date().toISOString() };
      rt.saveFile(nf);
      return wrapFile(nf);
    },
    getRootFolder: () => ({ getId: () => 'root', getFiles: () => makeIterator([]) }),
    getFilesByName: n => makeIterator([...rt.drive.values()].filter(x => x.name === n && x.mime !== 'folder').map(wrapFile)),
    getFoldersByName: n => makeIterator([...rt.drive.values()].filter(x => x.name === n && x.mime === 'folder').map(wrapFile))
  };

  // ═════════ Properties / Cache / Lock ═════════
  // AUTH_MODE đặt bằng biến môi trường thì luôn thắng (không tắt được kiểm quyền từ giao diện)
  const forced = k => (k === 'AUTH_MODE' && process.env.AUTH_MODE) ? process.env.AUTH_MODE : undefined;
  const props = {
    getProperty: k => (forced(k) !== undefined ? forced(k) : rt.props.has(k) ? rt.props.get(k) : null),
    setProperty(k, v) { rt.setProp(k, String(v)); return props; },
    deleteProperty(k) { rt.setProp(k, null); return props; },
    getProperties: () => { const o = Object.fromEntries(rt.props); if (process.env.AUTH_MODE) o.AUTH_MODE = process.env.AUTH_MODE; return o; },
    setProperties(o) { Object.keys(o || {}).forEach(k => rt.setProp(k, String(o[k]))); return props; },
    getKeys: () => [...rt.props.keys()]
  };
  const PropertiesService = { getScriptProperties: () => props, getDocumentProperties: () => props, getUserProperties: () => props };
  const cache = {
    get: k => rt.cacheGet(k), put: (k, v, s) => rt.cachePut(k, v, s), remove: k => rt.cacheDel(k),
    getAll: ks => Object.fromEntries((ks || []).map(k => [k, rt.cacheGet(k)]).filter(x => x[1] !== null)),
    putAll: (o, s) => Object.keys(o || {}).forEach(k => rt.cachePut(k, o[k], s)), removeAll: ks => (ks || []).forEach(k => rt.cacheDel(k))
  };
  const CacheService = { getScriptCache: () => cache, getDocumentCache: () => cache, getUserCache: () => cache };
  const lock = { tryLock: () => true, waitLock: () => {}, releaseLock: () => {}, hasLock: () => true };
  const LockService = { getScriptLock: () => lock, getDocumentLock: () => lock, getUserLock: () => lock };

  // ═════════ Utilities ═════════
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256', SHA_1: 'sha1', MD5: 'md5', SHA_512: 'sha512', SHA_384: 'sha384', MD2: 'md2' },
    Charset: { UTF_8: 'utf8', US_ASCII: 'ascii' },
    MacAlgorithm: { HMAC_SHA_256: 'sha256' },
    getUuid: () => crypto.randomUUID(),
    formatDate: (d, tz, p) => formatDate(d, tz, p),
    computeDigest: (alg, val) => toSigned(crypto.createHash(alg).update(toBuf(val)).digest()),
    computeHmacSha256Signature: (val, key) => toSigned(crypto.createHmac('sha256', toBuf(key)).update(toBuf(val)).digest()),
    computeHmacSignature: (alg, val, key) => toSigned(crypto.createHmac(alg, toBuf(key)).update(toBuf(val)).digest()),
    base64Encode: x => toBuf(x).toString('base64'),
    base64EncodeWebSafe: x => toBuf(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Decode: s => toSigned(Buffer.from(String(s), 'base64')),
    base64DecodeWebSafe: s => toSigned(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
    newBlob: (data, type, name) => new Blob(data, type, name),
    sleep: ms => { const sab = new Int32Array(new SharedArrayBuffer(4)); Atomics.wait(sab, 0, 0, Math.min(ms, 30000)); },
    parseCsv: t => require('./codec').parseCsv(t),
    jsonParse: JSON.parse, jsonStringify: JSON.stringify
  };

  // ═════════ Mail / UrlFetch / Session / Script ═════════
  function sendMail(a, b, c, d) {
    let msg;
    if (a && typeof a === 'object') msg = { to: a.to, subject: a.subject, body: a.body || '', html: a.htmlBody, attachments: a.attachments };
    else msg = { to: a, subject: b, body: c, html: d && d.htmlBody, attachments: d && d.attachments };
    const att = (msg.attachments || []).map(x => ({ filename: x.getName ? x.getName() : 'file', content: toBuf(x.getBytes()).toString('base64'), contentType: x.getContentType ? x.getContentType() : undefined }));
    const r = rt.call('mail', { to: msg.to, subject: msg.subject, body: msg.body, html: msg.html, attachments: att });
    if (r && r.error) rt.log('mail', r.error);
  }
  const MailApp = { sendEmail: sendMail, getRemainingDailyQuota: () => 100 };
  const GmailApp = { sendEmail: sendMail };
  const UrlFetchApp = {
    fetch(url, opt) {
      opt = opt || {};
      const local = rt.localFetch && rt.localFetch(String(url));
      if (local) return { getResponseCode: () => local.status, getContentText: () => local.text, getHeaders: () => local.headers, getAllHeaders: () => local.headers, getBlob: () => new Blob(Buffer.from(local.text), 'text/csv'), getContent: () => toSigned(Buffer.from(local.text)) };
      let body = opt.payload;
      if (body && typeof body === 'object' && !(typeof body === 'string')) body = opt.contentType === 'application/json' ? JSON.stringify(body) : new URLSearchParams(body).toString();
      const r = rt.call('fetch', { url: String(url), method: (opt.method || 'get').toUpperCase(), headers: Object.assign({}, opt.headers || {}, opt.contentType ? { 'Content-Type': opt.contentType } : {}), body: body === undefined ? undefined : String(body), follow: opt.followRedirects !== false });
      if (r.error && !opt.muteHttpExceptions) throw new Error('Exception: ' + r.error);
      const code = r.status || 0;
      if (code >= 400 && !opt.muteHttpExceptions) throw new Error('Request failed for ' + url + ' returned code ' + code + '. Truncated server response: ' + String(r.text || '').slice(0, 200));
      return {
        getResponseCode: () => code, getContentText: () => r.text || '', getHeaders: () => r.headers || {}, getAllHeaders: () => r.headers || {},
        getBlob: () => new Blob(Buffer.from(r.text || ''), (r.headers || {})['content-type']), getContent: () => toSigned(Buffer.from(r.text || ''))
      };
    },
    fetchAll(reqs) { return reqs.map(q => UrlFetchApp.fetch(q.url || q, q)); }
  };
  const user = { getEmail: () => rt.ownerEmail(), getUsername: () => 'owner' };
  const Session = { getEffectiveUser: () => user, getActiveUser: () => user, getScriptTimeZone: () => 'Asia/Ho_Chi_Minh', getTemporaryActiveUserKey: () => 'k' };
  function trig(t) {
    return { getHandlerFunction: () => t.fn, getUniqueId: () => t.id, getEventType: () => 'CLOCK', getTriggerSource: () => 'CLOCK', getTriggerSourceId: () => null, _t: t };
  }
  const ScriptApp = {
    getProjectTriggers: () => rt.triggers().map(trig),
    deleteTrigger: t => rt.delTrigger(t.getUniqueId()),
    newTrigger(fn) {
      const t = { id: crypto.randomUUID(), fn: String(fn), kind: 'clock' };
      const b = {
        timeBased: () => b, everyDays: n => { t.everyDays = n; return b; }, everyHours: n => { t.everyHours = n; return b; }, everyMinutes: n => { t.everyMinutes = n; return b; },
        everyWeeks: n => { t.everyWeeks = n; return b; }, onWeekDay: d => { t.weekDay = d; return b; },
        atHour: h => { t.hour = h; return b; }, nearMinute: m => { t.minute = m; return b; }, onMonthDay: d => { t.monthDay = d; return b; },
        inTimezone: z => { t.tz = z; return b; }, at: d => { t.at = new Date(d).toISOString(); return b; }, after: ms => { t.at = new Date(Date.now() + ms).toISOString(); return b; },
        forSpreadsheet: () => b, onEdit: () => b, onChange: () => b, onFormSubmit: () => b, onOpen: () => b,
        create() { rt.addTrigger(t); return trig(t); }
      };
      return b;
    },
    WeekDay: { MONDAY: 'MONDAY', TUESDAY: 'TUESDAY', WEDNESDAY: 'WEDNESDAY', THURSDAY: 'THURSDAY', FRIDAY: 'FRIDAY', SATURDAY: 'SATURDAY', SUNDAY: 'SUNDAY' },
    getService: () => ({ getUrl: () => BASE_URL() + '/api/gas' }),
    getScriptId: () => 'lvp-khaosat', getOAuthToken: () => ''
  };
  const ContentService = {
    MimeType: { JSON: 'application/json', TEXT: 'text/plain', CSV: 'text/csv', JAVASCRIPT: 'application/javascript', XML: 'text/xml' },
    createTextOutput(s) { const o = { _c: s === undefined ? '' : String(s), _m: 'text/plain' }; o.setMimeType = m => { o._m = m; return o; }; o.getContent = () => o._c; o.setContent = c => { o._c = String(c); return o; }; o.getMimeType = () => o._m; o.append = x => { o._c += String(x); return o; }; return o; }
  };
  const HtmlService = { createHtmlOutput: s => ContentService.createTextOutput(s), createTemplateFromFile: () => ({ evaluate: () => ContentService.createTextOutput('') }) };
  const Logger = { log: (...a) => { rt.log(...a); return Logger; }, getLog: () => '' };

  return { SpreadsheetApp, DriveApp, PropertiesService, CacheService, LockService, Utilities, MailApp, GmailApp, UrlFetchApp, Session, ScriptApp, ContentService, HtmlService, Logger, Blob };
}

module.exports = { buildServices, Blob, toBuf, toSigned, MAIN_ID };
