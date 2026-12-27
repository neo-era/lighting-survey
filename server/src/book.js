// Mô hình bảng tính trong bộ nhớ — thay cho Google Sheet.
// Mỗi Book = 1 spreadsheet (file); mỗi Sheet = 1 tab, dữ liệu là mảng hàng (mảng ô).
// Ô: string | number | boolean | Date | '' (rỗng). Mọi thay đổi ghi vào book.ops
// để tầng lưu trữ (Postgres) áp lại đúng thứ tự.
'use strict';

function isEmpty(v) { return v === '' || v === null || v === undefined; }

class Sheet {
  constructor(book, { gid, name, rows = [], hidden = false, frozen = 0, maxRows, maxCols, textCols }) {
    this.book = book;
    this.gid = gid;
    this.name = name;
    this.rows = rows;           // rows[i] = mảng ô của hàng i+1
    this.hidden = !!hidden;
    this.frozen = frozen || 0;
    this._maxRows = maxRows || 0;
    this._maxCols = maxCols || 0;
    this.textCols = new Set((textCols || []).map(Number));   // cột định dạng "@" (văn bản thuần) — số 1-based
  }
  lastRow() {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const r = this.rows[i];
      if (r && r.some(v => !isEmpty(v))) return i + 1;
    }
    return 0;
  }
  lastCol() {
    let m = 0;
    for (const r of this.rows) {
      if (!r) continue;
      for (let j = r.length - 1; j >= m; j--) { if (!isEmpty(r[j])) { m = j + 1; break; } }
    }
    return m;
  }
  maxRows() { return Math.max(this._maxRows, this.rows.length, 1000); }
  maxCols() { return Math.max(this._maxCols, this.lastCol(), 26); }
  get(r, c) { const row = this.rows[r - 1]; if (!row) return ''; const v = row[c - 1]; return isEmpty(v) ? '' : v; }
  // Ghi 1 khối — r,c bắt đầu từ 1
  write(r, c, values) {
    for (let i = 0; i < values.length; i++) {
      const ri = r - 1 + i;
      while (this.rows.length <= ri) this.rows.push([]);
      const row = this.rows[ri];
      const src = values[i] || [];
      for (let j = 0; j < src.length; j++) {
        let v = src[j];
        if (v === null || v === undefined) v = '';
        while (row.length < c - 1 + j) row.push('');
        row[c - 1 + j] = v;
      }
      this._trim(ri);
      this.book.op({ t: 'row', gid: this.gid, r: ri + 1, v: this.rows[ri] });
    }
  }
  _trim(ri) {
    const row = this.rows[ri];
    while (row.length && isEmpty(row[row.length - 1])) row.pop();
  }
  appendRow(vals) {
    const r = this.lastRow() + 1;
    this.write(r, 1, [vals]);
    return r;
  }
  deleteRows(r, n) {
    if (r - 1 < this.rows.length) this.rows.splice(r - 1, n);
    this.book.op({ t: 'del', gid: this.gid, r, n });
  }
  insertRowsAfter(r, n) {
    if (r < this.rows.length) {
      const blanks = Array.from({ length: n }, () => []);
      this.rows.splice(r, 0, ...blanks);
      this.book.op({ t: 'ins', gid: this.gid, r: r + 1, n });
    }
    this._maxRows = this.maxRows() + n;
    this.book.op({ t: 'meta', gid: this.gid });
  }
  insertColumnsAfter(c, n) {
    // chèn cột thật (dịch ô sang phải)
    let touched = false;
    this.rows.forEach((row, i) => {
      if (row && row.length > c) { row.splice(c, 0, ...Array(n).fill('')); touched = true; this.book.op({ t: 'row', gid: this.gid, r: i + 1, v: row }); }
    });
    this._maxCols = this.maxCols() + n;
    this.book.op({ t: 'meta', gid: this.gid });
    return touched;
  }
  clear(r, c, nr, nc) {
    for (let i = 0; i < nr; i++) {
      const row = this.rows[r - 1 + i];
      if (!row) continue;
      for (let j = 0; j < nc; j++) if (c - 1 + j < row.length) row[c - 1 + j] = '';
      this._trim(r - 1 + i);
      this.book.op({ t: 'row', gid: this.gid, r: r + i, v: row });
    }
  }
  meta() { return { gid: this.gid, name: this.name, hidden: this.hidden, frozen: this.frozen, maxRows: this._maxRows, maxCols: this._maxCols, textCols: [...this.textCols].sort((a, b) => a - b) }; }
}

class Book {
  constructor({ id, name, sheets = [] }) {
    this.id = id;
    this.name = name;
    this.sheets = [];
    this.ops = [];
    this._quiet = true;
    for (const s of sheets) this.sheets.push(new Sheet(this, s));
    this._quiet = false;
  }
  // _src = 'sheet' khi job nhập bổ sung (sheet-import) ghi → dòng mang nguon='sheet'
  op(o) { if (this._quiet) return; if (this._src && o.t === 'row') o.src = this._src; this.ops.push(o); }
  sheet(name) { return this.sheets.find(s => s.name === name) || null; }
  sheetByGid(gid) { return this.sheets.find(s => String(s.gid) === String(gid)) || null; }
  newGid() {
    let g;
    do { g = Math.floor(Math.random() * 2e9); } while (this.sheetByGid(g));
    return g;
  }
  addSheet(name, index) {
    if (this.sheet(name)) throw new Error('Đã có trang tính có tên "' + name + '". Vui lòng nhập tên khác.');
    const s = new Sheet(this, { gid: this.newGid(), name, rows: [] });
    if (index === undefined || index === null || index >= this.sheets.length) this.sheets.push(s);
    else this.sheets.splice(Math.max(0, index), 0, s);
    this.op({ t: 'sheet', gid: s.gid, meta: s.meta(), order: this.sheets.map(x => x.gid) });
    return s;
  }
  removeSheet(sheet) {
    const i = this.sheets.indexOf(sheet);
    if (i < 0) return;
    if (this.sheets.length === 1) throw new Error('Không thể xoá tất cả trang tính trong tài liệu.');
    this.sheets.splice(i, 1);
    this.op({ t: 'dropsheet', gid: sheet.gid });
  }
  touchMeta(sheet) { this.op({ t: 'sheet', gid: sheet.gid, meta: sheet.meta(), order: this.sheets.map(x => x.gid) }); }
  takeOps() { const o = this.ops; this.ops = []; return o; }
  toJSON() { return { id: this.id, name: this.name, sheets: this.sheets.map(s => ({ ...s.meta(), rows: s.rows })) }; }
}

module.exports = { Book, Sheet, isEmpty };
