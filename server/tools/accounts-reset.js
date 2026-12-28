// Lệnh KHÔI PHỤC DỰ PHÒNG: đặt mật khẩu tạm cho 1 tài khoản lvp_accounts khi không vào được trang quản trị / không có email.
//   docker compose -p lvp-apps exec -T accounts-admin node tools/accounts-reset.js --user <tên> --out /tmp/mk.txt
// Đặt mật khẩu tạm ngẫu nhiên, buộc đổi khi đăng nhập, tăng phien_ban (đăng xuất mọi app), mở khoá đếm sai, ghi nhật ký
// dat_lai_mk (ai = "hệ thống (lệnh)"). Mật khẩu CHỈ ghi vào tệp --out (quyền 600), KHÔNG in ra màn hình.
// Không mở khoá tài khoản bị khoá (trang_thai) — việc đó làm ở trang quản trị; trừ khi thêm --mo-khoa.
'use strict';
const fs = require('fs');
const { Pool } = require('pg');
const acc = require('../accounts/lib');

const HELP = `Dùng: node tools/accounts-reset.js --user <tên đăng nhập> --out <tệp> [--mo-khoa]
  --user     tên đăng nhập cần đặt lại mật khẩu
  --out      tệp ghi mật khẩu tạm (tạo mới, quyền 600; đã có thì báo lỗi)
  --mo-khoa  đồng thời mở khoá tài khoản đang bị khoá (trang_thai)
  --help     in hướng dẫn này (không đổi dữ liệu)
Mật khẩu tạm KHÔNG in ra màn hình. Người dùng phải đổi mật khẩu khi đăng nhập lần đầu.`;

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--mo-khoa') o.moKhoa = true;
    else if (a === '--user' || a === '--out') { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new Error('Thiếu giá trị cho ' + a); o[a.slice(2)] = v; }
    else throw new Error('Tham số lạ: ' + a);
  }
  return o;
}

async function resetUser({ databaseUrl, user, out, moKhoa }) {
  if (!/^[A-Za-z0-9._-]{2,40}$/.test(String(user || ''))) throw new Error('Tên đăng nhập không hợp lệ');
  if (!out) throw new Error('Thiếu --out');
  if (fs.existsSync(out)) throw new Error('Tệp --out đã có: ' + out);
  const pool = new Pool({ connectionString: databaseUrl || acc.readSecret('ACCOUNTS_DATABASE_URL', ''), max: 1 });
  const AI = 'hệ thống (lệnh)';
  try {
    await acc.migrate(pool);                    // bảng ma_dat_lai_mk có sẵn kể cả khi accounts-admin chưa chạy bản mới
    const pw = acc.tempPassword();
    const fd = fs.openSync(out, 'wx', 0o600);   // tạo trước (wx: không ghi đè) — lỗi ghi tệp thì chưa đổi gì trong CSDL
    const c = await pool.connect();
    let ten;
    try {
      await c.query('BEGIN');
      const u = (await c.query('SELECT id, ten_dang_nhap, trang_thai FROM nguoi_dung WHERE ten_dang_nhap=$1::citext FOR UPDATE', [user])).rows[0];
      if (!u) throw new Error('Không có tài khoản: ' + user);
      ten = u.ten_dang_nhap;
      await c.query(`UPDATE nguoi_dung SET mat_khau_bam=$2, buoc_doi_mk=true, phien_ban=phien_ban+1, sua_luc=now(), sua_boi=$3${moKhoa ? ", trang_thai='hoat_dong'" : ''} WHERE id=$1`, [u.id, acc.hashPassword(pw), AI]);
      await c.query('DELETE FROM phien_quan_tri WHERE nguoi_dung_id=$1', [u.id]);
      await c.query('DELETE FROM ma_dat_lai_mk WHERE nguoi_dung_id=$1', [u.id]);
      await c.query('DELETE FROM dang_nhap_sai WHERE khoa=$1', [('u:' + String(ten).toLowerCase()).slice(0, 100)]);
      await acc.log(c, AI, 'dat_lai_mk', ten, { buoc_doi_mk: true, cach: 'lenh_may_chu', ...(moKhoa && u.trang_thai !== 'hoat_dong' ? { mo_khoa: true } : {}) }, '');
      await acc.bump(c);
      fs.writeSync(fd, `Tài khoản: ${ten}\nMật khẩu tạm: ${pw}\nĐăng nhập rồi đặt mật khẩu mới ngay (tối thiểu 8 ký tự, có chữ và số).\nXoá tệp này sau khi dùng.\n`);
      fs.fsyncSync(fd);
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      try { fs.closeSync(fd); } catch (er) { /* */ }
      try { fs.unlinkSync(out); } catch (er) { /* */ }
      throw e;
    } finally { c.release(); }
    fs.closeSync(fd);
    return { ten };
  } finally { await pool.end(); }
}
module.exports = { parseArgs, resetUser, HELP };

if (require.main === module) {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message + '\n\n' + HELP); process.exit(2); }
  if (o.help || (!o.user && !o.out)) { console.log(HELP); process.exit(0); }
  if (!o.user || !o.out) { console.error('Cần cả --user và --out\n\n' + HELP); process.exit(2); }
  resetUser(o).then(r => { console.log(`Đã đặt mật khẩu tạm cho "${r.ten}" — xem tệp ${o.out} (không in ra màn hình). Mọi phiên cũ đã bị đăng xuất.`); })
    .catch(e => { console.error('LỖI: ' + e.message); process.exit(1); });
}
