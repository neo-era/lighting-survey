// lvp_accounts — CSDL tài khoản dùng chung. Thư viện cho app quản trị (accounts-admin) và ls-api (khaosat).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALGO = 'pbkdf2sha256', ITER = 10000;              // giống PASSWORD_ALGO / PBKDF_ITERATIONS của gas-khaosat.js
const TK_HEADER = ['Tên đăng nhập', 'Mật khẩu', 'Họ tên', 'Vai trò', 'Vùng', 'Nhóm', 'Trạng thái', 'Hết hạn', 'Đăng nhập cuối', 'Phiên', 'UID', 'Đổi MK'];

function readSecret(name, def) {
  const f = process.env[name + '_FILE'];
  if (f && fs.existsSync(f)) return fs.readFileSync(f, 'utf8').replace(/\r?\n$/, '');
  return process.env[name] !== undefined ? process.env[name] : def;
}
const pepper = () => readSecret('PASSWORD_PEPPER', '');

async function migrate(pool) {
  const dir = path.join(__dirname, 'sql');
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
}

// ── Mật khẩu: đúng định dạng Apps Script khaosat (SHA-256 lặp, base64; pepper = PASSWORD_PEPPER, hiện rỗng) ──
function hashWith(password, salt, iter, pep) {
  let cur = String(password) + (pep === undefined ? pepper() : pep) + String(salt);
  for (let i = 0; i < iter; i++) cur = crypto.createHash('sha256').update(cur, 'utf8').digest('base64');
  return cur;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(12).toString('hex').slice(0, 16);
  return `${ALGO}$${ITER}$${salt}$${hashWith(password, salt, ITER)}`;
}
function verifyPassword(password, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 4 || p[0] !== ALGO) return false;
  const a = Buffer.from(hashWith(password, p[2], parseInt(p[1], 10) || ITER)), b = Buffer.from(p[3]);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Chính sách: ≥ 8 ký tự, có chữ và số
function checkPolicy(pw) {
  pw = String(pw || '');
  if (pw.length < 8) return 'Mật khẩu tối thiểu 8 ký tự';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Mật khẩu phải có cả chữ và số';
  if (pw.length > 128) return 'Mật khẩu quá dài';
  return null;
}
function tempPassword() {
  const L = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', D = '23456789', A = L + D;
  for (;;) {
    let s = ''; const b = crypto.randomBytes(12);
    for (let i = 0; i < 12; i++) s += A[b[i] % A.length];
    if (/[A-Za-z]/.test(s) && /[0-9]/.test(s)) return s;
  }
}

async function bump(c) { const q = await c.query("UPDATE phien_ban_du_lieu SET v = v + 1 WHERE k='nguoi_dung' RETURNING v"); return Number(q.rows[0].v); }
async function version(pool) { const q = await pool.query("SELECT v FROM phien_ban_du_lieu WHERE k='nguoi_dung'"); return q.rows[0] ? Number(q.rows[0].v) : 0; }
async function log(c, ai, viec, doiTuong, chiTiet, ip) {
  const ct = { ...(chiTiet || {}) }; delete ct.password; delete ct.mat_khau; delete ct.mat_khau_bam; delete ct.hash;
  await c.query('INSERT INTO nhat_ky(ai, viec, doi_tuong, chi_tiet, ip) VALUES ($1,$2,$3,$4,$5)', [String(ai || ''), viec, String(doiTuong || ''), JSON.stringify(ct), String(ip || '')]);
}

// ── Cầu nối khaosat: tab "TaiKhoan" 12 cột của gas-khaosat.js ↔ nguoi_dung + quyen_ung_dung(khaosat) ──
const fmtDate = d => (d ? new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10) : '');
async function tkRows(pool) {
  const q = await pool.query(`SELECT n.*, q.vai_tro, q.nhom, q.vung FROM nguoi_dung n JOIN quyen_ung_dung q ON q.nguoi_dung_id = n.id AND q.ung_dung = 'khaosat'
    ORDER BY n.tao_luc, n.ten_dang_nhap`);
  return [TK_HEADER.slice()].concat(q.rows.map(r => [String(r.ten_dang_nhap), r.mat_khau_bam, r.ho_ten, r.vai_tro, r.vung, r.nhom, r.trang_thai,
    r.het_han ? fmtDate(r.het_han) : '', r.dang_nhap_cuoi ? r.dang_nhap_cuoi.toISOString() : '', r.phien_ban, r.id, r.buoc_doi_mk ? '1' : '']));
}
const S = v => (v === null || v === undefined ? '' : String(v)).trim();
const parseHetHan = v => { const s = S(v); if (!s) return null; const m = s.match(/^(\d{4}-\d{2}-\d{2})/); if (m) return m[1]; const d = new Date(s); return isNaN(d) ? null : fmtDate(d); };
const parseTs = v => { const s = S(v); if (!s) return null; const d = new Date(s); return isNaN(d) ? null : d.toISOString(); };
const isUuid = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// Người có quyền ở app KHÁC khaosat (vd quản trị taikhoan) do quản trị hệ thống quản lý: từ khaosat chỉ được đổi quyền khaosat
// (vai trò/vùng/nhóm) và ghi đăng nhập cuối; chính họ được tự đổi mật khẩu (opts.self). Lỗi → ném 'ACC_DENY:<thông báo>'.
const DENY_MANAGED = 'Tài khoản này do quản trị hệ thống quản lý — sửa tại taikhoan.lavipco.com';
const deny = m => { const e = new Error('ACC_DENY:' + m); e.accDeny = m; return e; };
async function managedElsewhere(c, id) {
  return (await c.query("SELECT 1 FROM quyen_ung_dung WHERE nguoi_dung_id=$1 AND ung_dung <> 'khaosat' LIMIT 1", [id])).rowCount > 0;
}

// changes: [{ op:'upsert', row:[12 cột], prev:[12 cột]|null } | { op:'remove', row:[…] }] — chỉ ghi cột ĐÃ ĐỔI (không đè thay đổi
// của app quản trị ở cột khác). opts.self = tên đăng nhập vừa tự xác thực mật khẩu (change_credentials). Trả số phiên bản mới.
async function tkApply(pool, changes, actor, opts = {}) {
  const self = S(opts.self).toLowerCase();
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    for (const ch of changes) {
      const r = ch.row, p = ch.prev, uid = S(r[10]), user = S(r[0]);
      if (ch.op === 'remove') {
        const who = (await c.query('SELECT id FROM nguoi_dung WHERE id::text=$1::text OR ten_dang_nhap=$2::citext LIMIT 1', [uid, user])).rows[0];
        if (who && await managedElsewhere(c, who.id)) throw deny(DENY_MANAGED);
        const q = await c.query("DELETE FROM quyen_ung_dung WHERE ung_dung='khaosat' AND nguoi_dung_id = (SELECT id FROM nguoi_dung WHERE id::text=$1::text OR ten_dang_nhap=$2::citext LIMIT 1) RETURNING nguoi_dung_id", [uid, user]);
        if (q.rowCount) await log(c, actor, 'bo_quyen', user, { ung_dung: 'khaosat', nguon: 'khaosat' });
        continue;
      }
      let ex = (isUuid(uid) ? await c.query('SELECT id FROM nguoi_dung WHERE id=$1::uuid OR ten_dang_nhap=$2 ORDER BY (id=$1::uuid) DESC LIMIT 1', [uid, user])
        : await c.query('SELECT id FROM nguoi_dung WHERE ten_dang_nhap=$1 LIMIT 1', [user])).rows[0];
      const col = (i, prevVal) => !p || S(r[i]) !== S(p[i]);
      if (ex && await managedElsewhere(c, ex.id)) {
        // chỉ cho: quyền khaosat (3,4,5), đăng nhập cuối (8); chính họ tự đổi MK → thêm 1 (băm), 9 (phiên), 11 (cờ buộc đổi)
        const cur = (await c.query('SELECT ten_dang_nhap FROM nguoi_dung WHERE id=$1', [ex.id])).rows[0];
        const isSelf = !!p && self && S(cur.ten_dang_nhap).toLowerCase() === self;
        const allowed = new Set(p ? [3, 4, 5, 8].concat(isSelf ? [1, 9, 11] : []) : []);
        for (let i = 0; i < 12; i++) if (i !== 10 && col(i) && !allowed.has(i)) throw deny(DENY_MANAGED);
      }
      if (!ex) {
        const id = isUuid(uid) ? uid : crypto.randomUUID();
        await c.query(`INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, trang_thai, het_han, buoc_doi_mk, mat_khau_bam, phien_ban, dang_nhap_cuoi, tao_boi, sua_boi)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`, [id, user, S(r[2]), S(r[6]) === 'khoa' ? 'khoa' : 'hoat_dong', parseHetHan(r[7]), S(r[11]) === '1' || r[11] === true,
          S(r[1]) || hashPassword(crypto.randomBytes(16).toString('hex')), Number(r[9]) > 0 ? Number(r[9]) : 1, parseTs(r[8]), actor]);
        ex = { id };
        await log(c, actor, 'tao', user, { nguon: 'khaosat' });
      } else {
        const set = [], vals = [ex.id], add = (sql, v) => { vals.push(v); set.push(sql.replace('?', '$' + vals.length)); };
        if (col(0)) add('ten_dang_nhap=?', user);
        if (col(1) && S(r[1])) add('mat_khau_bam=?', S(r[1]));
        if (col(2)) add('ho_ten=?', S(r[2]));
        if (col(6)) add('trang_thai=?', S(r[6]) === 'khoa' ? 'khoa' : 'hoat_dong');
        if (col(7)) add('het_han=?', parseHetHan(r[7]));
        if (col(8)) add('dang_nhap_cuoi=?', parseTs(r[8]));
        if (col(9)) add('phien_ban=?', Number(r[9]) > 0 ? Number(r[9]) : 1);
        if (col(11)) add('buoc_doi_mk=?', S(r[11]) === '1' || r[11] === true);
        const meaningful = set.filter(x => !/^dang_nhap_cuoi=/.test(x)).length;
        if (set.length) {
          if (meaningful) { add('sua_boi=?', actor); set.push('sua_luc=now()'); }
          await c.query('UPDATE nguoi_dung SET ' + set.join(', ') + ' WHERE id=$1', vals);
          const what = [];
          if (col(1)) what.push('mật khẩu'); if (col(6)) what.push('trạng thái=' + S(r[6])); if (col(2)) what.push('họ tên'); if (col(0)) what.push('tên đăng nhập');
          if (col(7)) what.push('hết hạn'); if (col(9)) what.push('phiên'); if (col(11)) what.push('buộc đổi MK=' + (S(r[11]) === '1'));
          if (meaningful) await log(c, actor, col(6) ? (S(r[6]) === 'khoa' ? 'khoa' : 'mo_khoa') : 'sua', user, { nguon: 'khaosat', thay_doi: what });
          else if (col(8)) await log(c, actor, 'dang_nhap', user, { ung_dung: 'khaosat' });
        }
      }
      if (!p || col(3) || col(4) || col(5)) {
        await c.query(`INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, vung, nhom) VALUES ($1,'khaosat',$2,$3,$4)
          ON CONFLICT (nguoi_dung_id, ung_dung) DO UPDATE SET vai_tro=EXCLUDED.vai_tro, vung=EXCLUDED.vung, nhom=EXCLUDED.nhom, sua_luc=now()`,
          [ex.id, S(r[3]).toLowerCase() || 'demo', S(r[4]), S(r[5])]);
        if (p) await log(c, actor, 'gan_quyen', user, { ung_dung: 'khaosat', vai_tro: S(r[3]), vung: S(r[4]), nhom: S(r[5]), nguon: 'khaosat' });
      }
    }
    const v = await bump(c);
    await c.query('COMMIT');
    return v;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

module.exports = { DENY_MANAGED, ALGO, ITER, TK_HEADER, readSecret, migrate, hashWith, hashPassword, verifyPassword, checkPolicy, tempPassword, bump, version, log, tkRows, tkApply, isUuid };
