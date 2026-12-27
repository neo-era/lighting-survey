// Mã hoá ô để lưu JSON + dựng CSV giống Google Sheet (locale vi_VN).
'use strict';

function encCell(v) {
  if (v instanceof Date) return { $d: isNaN(v) ? null : v.toISOString() };
  return v;
}
function decCell(v) {
  if (v && typeof v === 'object' && '$d' in v) return v.$d ? new Date(v.$d) : '';
  return v;
}
const encRow = r => (r || []).map(encCell);
const decRow = r => (r || []).map(decCell);

// ── ngày giờ theo múi + mẫu kiểu Java SimpleDateFormat (Utilities.formatDate) ──
function tzOffsetMin(tz, date) {
  const t = String(tz || 'Asia/Ho_Chi_Minh').trim();
  const m = t.match(/^(?:GMT|UTC)?\s*([+-])(\d{1,2}):?(\d{2})?$/i);
  if (m) return (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3] || '0', 10));
  if (/^(GMT|UTC|Z)$/i.test(t)) return 0;
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: t, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  } catch (e) { return 420; }
}
const pad = (n, w) => String(n).padStart(w, '0');
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_L = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(date, tz, pattern) {
  if (!(date instanceof Date)) date = new Date(date);
  if (isNaN(date)) throw new Error('Invalid argument: date');
  const off = tzOffsetMin(tz, date);
  const d = new Date(date.getTime() + off * 60000);
  const F = {
    y: d.getUTCFullYear(), M: d.getUTCMonth() + 1, d: d.getUTCDate(), H: d.getUTCHours(),
    m: d.getUTCMinutes(), s: d.getUTCSeconds(), S: d.getUTCMilliseconds(), E: d.getUTCDay()
  };
  let out = '';
  const p = String(pattern);
  for (let i = 0; i < p.length;) {
    const ch = p[i];
    if (ch === "'") {
      const j = p.indexOf("'", i + 1);
      if (j === i + 1) { out += "'"; i += 2; continue; }
      out += p.slice(i + 1, j < 0 ? p.length : j); i = j < 0 ? p.length : j + 1; continue;
    }
    let n = 1; while (p[i + n] === ch) n++;
    const tok = ch;
    switch (tok) {
      case 'y': out += n === 2 ? pad(F.y % 100, 2) : pad(F.y, n); break;
      case 'M': out += n >= 4 ? MON[F.M - 1] : n === 3 ? MON[F.M - 1] : pad(F.M, n); break;
      case 'd': out += pad(F.d, n); break;
      case 'H': out += pad(F.H, n); break;
      case 'h': out += pad(F.H % 12 || 12, n); break;
      case 'm': out += pad(F.m, n); break;
      case 's': out += pad(F.s, n); break;
      case 'S': out += pad(F.S, 3).slice(0, Math.max(n, 3)); break;
      case 'E': out += n >= 4 ? DOW_L[F.E] : DOW[F.E]; break;
      case 'a': out += F.H < 12 ? 'AM' : 'PM'; break;
      case 'u': out += String(F.E === 0 ? 7 : F.E); break;
      case 'Z': { const a = Math.abs(off); out += (off < 0 ? '-' : '+') + pad(Math.floor(a / 60), 2) + pad(a % 60, 2); break; }
      case 'X': { const a = Math.abs(off); out += off === 0 ? 'Z' : (off < 0 ? '-' : '+') + pad(Math.floor(a / 60), 2) + (n >= 3 ? ':' : '') + (n >= 2 ? pad(a % 60, 2) : ''); break; }
      default: out += tok.repeat(n);
    }
    i += n;
  }
  return out;
}

// Hiển thị 1 ô như Google Sheet locale VN (định dạng "Tự động")
function displayCell(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (v instanceof Date) {
    const s = formatDate(v, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm:ss');
    return s.endsWith(' 00:00:00') ? s.slice(0, 10) : s;
  }
  if (typeof v === 'number') {
    if (!isFinite(v)) return '#NUM!';
    let s = String(v);
    if (/e/i.test(s)) s = v.toFixed(Math.min(20, Math.max(0, -Math.floor(Math.log10(Math.abs(v))) + 14))).replace(/0+$/, '').replace(/\.$/, '');
    return s.replace('.', ',');
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function csvField(s, all) {
  if (all || /[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

// Kiểu "Publish to web" (pub?output=csv): chỉ bao nháy khi cần, xuống dòng \r\n, không \r\n cuối
function renderPubCsv(sheet) {
  const nr = sheet.lastRow(), nc = sheet.lastCol();
  const lines = [];
  for (let r = 1; r <= nr; r++) {
    const row = sheet.rows[r - 1] || [];
    const cells = [];
    for (let c = 0; c < nc; c++) cells.push(csvField(displayCell(row[c] === undefined ? '' : row[c]), false));
    lines.push(cells.join(','));
  }
  return lines.join('\r\n');
}
// Kiểu gviz (tqx=out:csv): mọi ô đều bao nháy, xuống dòng \n
function renderGvizCsv(sheet) {
  const nr = sheet.lastRow(), nc = sheet.lastCol();
  const lines = [];
  for (let r = 1; r <= nr; r++) {
    const row = sheet.rows[r - 1] || [];
    const cells = [];
    for (let c = 0; c < nc; c++) cells.push(csvField(displayCell(row[c] === undefined ? '' : row[c]), true));
    lines.push(cells.join(','));
  }
  return lines.join('\n');
}

// Đọc CSV (RFC 4180) → mảng hàng chuỗi
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false; let i = 0;
  const s = String(text);
  while (i < s.length) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
      f += ch; i++; continue;
    }
    if (ch === '"') { q = true; i++; continue; }
    if (ch === ',') { row.push(f); f = ''; i++; continue; }
    if (ch === '\r' && s[i + 1] === '\n') { row.push(f); rows.push(row); row = []; f = ''; i += 2; continue; }
    if (ch === '\n' || ch === '\r') { row.push(f); rows.push(row); row = []; f = ''; i++; continue; }
    f += ch; i++;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

// Chuỗi người dùng nhập → số như Sheet locale vi_VN ("10,85", "1.234,5", "-3"); không phải số → null
const NUM_RX = /^[-+]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
function parseVnNumber(str) {
  if (typeof str !== 'string') return null;
  const t = str.trim();
  if (!t || !NUM_RX.test(t)) return null;
  const n = Number(t.replace(/\./g, '').replace(',', '.'));
  return isFinite(n) ? n : null;
}
// Ô đọc từ CSV hiển thị → kiểu Sheet lưu thật, CHỈ khi hiển thị lại trùng nguyên văn (giữ CSV trùng byte)
const DT_RX = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}):(\d{2}))?$/;
function inferCell(str) {
  if (typeof str !== 'string' || str === '') return str;
  const n = parseVnNumber(str);
  if (n !== null && displayCell(n) === str) return n;
  const m = str.match(DT_RX);
  if (m) {
    const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - 7 * 3600000);
    if (!isNaN(d) && displayCell(d) === str) return d;
  }
  if (str === 'TRUE') return true;
  if (str === 'FALSE') return false;
  return str;
}

// Cột chữ — khớp _TEXT_COLS trong gas-khaosat.js (v212): Sheet đặt định dạng "@" nên "1" vẫn là chuỗi.
const TEXT_HEADERS = ['ID', 'Tên trụ', 'Ghi chú', 'Người KS', 'Tủ điều khiển', 'Loại trụ', 'Loại cần', 'Loại đèn', 'Công suất',
  'Marker gốc', 'Mã PE', 'Đường', 'Phường/ Xã', 'Số nhà', 'Cáp specification', 'Trạng thái cải tạo', 'Phase electric', 'Loại cáp', 'Chế độ GPS'];
const _nh = h => String(h || '').trim().toLowerCase().normalize('NFC');
const TEXT_SET = new Set(TEXT_HEADERS.map(_nh));
// Chuỗi hiển thị (CSV) → giá trị như Sheet lưu: số/ngày/bool ở cột thường, chuỗi ở cột chữ + hàng tiêu đề.
// Chỉ đổi khi hiển thị lại trùng nguyên văn → CSV dựng lại vẫn trùng từng byte.
function typeRows(rows, { dataTab = true } = {}) {
  const hdr = rows[0] || [];
  const textCols = [];
  if (dataTab) hdr.forEach((h, j) => { if (TEXT_SET.has(_nh(h))) textCols.push(j + 1); });
  const tset = new Set(textCols);
  const out = rows.map((r, i) => i === 0 ? r.slice() : r.map((v, j) => tset.has(j + 1) ? v : inferCell(v)));
  return { rows: out, textCols };
}

module.exports = { typeRows, TEXT_HEADERS, parseVnNumber, inferCell, encCell, decCell, encRow, decRow, formatDate, tzOffsetMin, displayCell, renderPubCsv, renderGvizCsv, parseCsv };
