#!/usr/bin/env node
// Tạo tài khoản quản trị ĐẦU TIÊN trong lvp_accounts (chạy 1 lần). Mật khẩu tạm sinh ngẫu nhiên, ghi vào tệp --out (600),
// KHÔNG in ra màn hình/nhật ký. Người này: quyền taikhoan/quan_tri + khaosat/admin (mọi địa bàn), buộc đổi mật khẩu.
//   node tools/accounts-bootstrap.js --user maivulam --ho-ten "Mai Vũ Lâm" --out /data/files/tk-admin.txt
//   node tools/accounts-bootstrap.js --user thu.maychu --khaosat-only --pass-file /run/pw   (tài khoản thử, mật khẩu có sẵn, không buộc đổi)
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { Pool } = require('pg');
const acc = require('../accounts/lib');
(async () => {
  const a = process.argv.slice(2), arg = n => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  const user = arg('user'); if (!user) throw new Error('Thiếu --user');
  const pool = new Pool({ connectionString: acc.readSecret('ACCOUNTS_DATABASE_URL', '') });
  await acc.migrate(pool);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if ((await c.query('SELECT 1 FROM nguoi_dung WHERE ten_dang_nhap=$1', [user])).rowCount) { console.log('Đã có ' + user + ' — không đổi gì'); await c.query('ROLLBACK'); return; }
    let pw, must = true;
    if (arg('pass-file')) { pw = fs.readFileSync(arg('pass-file'), 'utf8').trim(); must = false; }
    else { pw = acc.tempPassword(); if (!arg('out')) throw new Error('Thiếu --out <tệp ghi mật khẩu tạm>'); }
    const id = crypto.randomUUID();
    await c.query(`INSERT INTO nguoi_dung(id, ten_dang_nhap, ho_ten, mat_khau_bam, buoc_doi_mk, tao_boi, sua_boi, ghi_chu) VALUES ($1,$2,$3,$4,$5,'hệ thống','hệ thống',$6)`,
      [id, user, arg('ho-ten') || user, acc.hashPassword(pw), must, a.includes('--khaosat-only') ? 'Tài khoản thử máy chủ' : 'Quản trị đầu tiên']);
    if (!a.includes('--khaosat-only')) await c.query("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro) VALUES ($1,'taikhoan','quan_tri')", [id]);
    await c.query("INSERT INTO quyen_ung_dung(nguoi_dung_id, ung_dung, vai_tro, vung) VALUES ($1,'khaosat','admin','*')", [id]);
    await acc.log(c, 'hệ thống', 'tao', user, { khoi_tao: true, quan_tri: !a.includes('--khaosat-only') });
    await acc.bump(c);
    await c.query('COMMIT');
    if (arg('out')) {
      fs.writeFileSync(arg('out'), `Tài khoản quản trị: ${user}\r\nMật khẩu tạm (phải đổi ở lần đăng nhập đầu): ${pw}\r\nTạo lúc: ${new Date().toISOString()}\r\n`, { mode: 0o600 });
      console.log('Đã tạo ' + user + '; mật khẩu tạm ghi vào tệp (không in ra).');
    } else console.log('Đã tạo ' + user + '.');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
