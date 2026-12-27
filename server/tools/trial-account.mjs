#!/usr/bin/env node
// Bản thử: tạo tab TaiKhoan chỉ có 1 tài khoản quản trị thử (KHÔNG chép tài khoản thật).
//   node tools/trial-account.mjs <tên đăng nhập> <tệp chứa mật khẩu>
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const [user, pwFile] = process.argv.slice(2);
const pw = fs.readFileSync(pwFile, 'utf8').trim();
const BOOK = process.env.MAIN_SPREADSHEET_ID || '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
const pool = new Pool({ connectionString: fs.readFileSync(process.env.DATABASE_URL_FILE, 'utf8').trim() });
const c = await pool.connect();
try {
  await c.query('BEGIN');
  let s = await c.query("SELECT gid FROM ws_sheets WHERE book_id=$1 AND name='TaiKhoan'", [BOOK]);
  let gid;
  if (s.rows.length) gid = s.rows[0].gid;
  else {
    gid = 1910917043;
    const mx = await c.query('SELECT coalesce(max(idx),0)+1 i FROM ws_sheets WHERE book_id=$1', [BOOK]);
    await c.query('INSERT INTO ws_sheets(book_id,gid,name,idx,frozen) VALUES ($1,$2,$3,$4,1)', [BOOK, gid, 'TaiKhoan', mx.rows[0].i]);
  }
  // AN TOÀN: lệnh này XOÁ cả tab TaiKhoan → chỉ cho bản thử (tab trống hoặc chỉ có tài khoản thử)
  const ex = await c.query('SELECT vals->>0 u FROM ws_rows WHERE book_id=$1 AND gid=$2 AND r>1', [BOOK, gid]);
  if (ex.rows.some(x => x.u && x.u !== user)) throw new Error('TaiKhoan đã có tài khoản thật — từ chối ghi đè (chỉ dùng cho bản thử)');
  await c.query('DELETE FROM ws_rows WHERE book_id=$1 AND gid=$2', [BOOK, gid]);
  const H = ['Tên đăng nhập', 'Mật khẩu', 'Họ tên', 'Vai trò', 'Vùng', 'Nhóm', 'Trạng thái', 'Hết hạn', 'Đăng nhập cuối', 'Phiên', 'UID', 'Đổi MK'];
  await c.query('INSERT INTO ws_rows(book_id,gid,r,vals) VALUES ($1,$2,1,$3),($1,$2,2,$4)', [BOOK, gid, JSON.stringify(H), JSON.stringify([user, pw, 'Tài khoản thử máy chủ', 'admin', '', '', 'hoat_dong'])]);
  await c.query('COMMIT');
  console.log('Đã tạo tài khoản thử', user);
} finally { c.release(); await pool.end(); }
