// Dựng CSDL thử + book mẫu, chạy máy chủ thật (worker + Postgres)
'use strict';
const path = require('path');
const { Pool } = require('pg');
const db = require('../src/db');
const { createServer } = require('../src/main');

const PG = process.env.TEST_PG || 'postgres://postgres@localhost:5433';
const MAIN = '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
const CANGIUOC = '1u1KIDPX5INt-9bI6EDK-K6VKSCJAoey7drElKW3rLS0';
const HEADER = ['ID', 'Tên trụ', 'Lat', 'Lon', 'Ghi chú', 'Người KS', 'Loại', 'Tủ điều khiển', 'Loại trụ', 'Loại cần', 'Loại đèn',
  'Công suất', 'Ảnh', 'Thời gian cập nhật', 'Marker gốc', 'Khoảng cách (m)', 'Mã PE', 'Đường', 'Phường/ Xã', 'VN2000-X', 'VN2000-Y',
  'Số lượng đèn', 'Loại cáp', 'Độ chính xác (m)', 'Chế độ GPS', 'Label offset', 'Phase electric', 'Chiều cao trụ (m)', 'Cáp specification', 'Trạng thái cải tạo', 'Số nhà'];

async function freshDb(name) {
  const admin = new Pool({ connectionString: PG + '/postgres', max: 1 });
  await admin.query('DROP DATABASE IF EXISTS ' + name + ' WITH (FORCE)');
  await admin.query('CREATE DATABASE ' + name);
  await admin.end();
  return PG + '/' + name;
}

function tru(id, name, lat, lon, tu, extra) {
  const r = Array(31).fill('');
  r[0] = id; r[1] = name; r[2] = lat; r[3] = lon; r[5] = 'Ngô Kim Hùng'; r[6] = '1'; r[7] = tu; r[17] = 'Lê Đức Thọ'; r[18] = 'Phường An Hội Đông';
  Object.assign(r, extra || {});
  while (r.length && r[r.length - 1] === '') r.pop();
  return r;
}

function fixtureBooks() {
  return [{
    id: MAIN, name: 'khaosat', sheets: [
      { gid: 0, name: 'DanhSachTru', rows: [HEADER, tru('TQ_001', 'T1', '10,8321205', '106,6827822', 'DS4'), tru('TQ_002', 'T2', '10,8322', '106,6829', 'DS4', { 14: 'T1', 15: '20' })] },
      { gid: 111, name: 'Hung', rows: [HEADER, tru('Q_1', 'D1', '10,85090989', '106,6632336', '7-AHD_H1074 LDT'), tru('Q_2', 'D2', '10,85116673', '106,6633549', '7-AHD_H1074 LDT', { 14: 'D1' })] },
      { gid: 333, name: 'DiaBan', rows: [['sheet', 'label', 'csvUrl', 'prefix', 'region', 'centerLat', 'centerLon', 'createdAt', 'createdBy', 'status'],
        ['Hung', 'Gò Vấp (Hùng)', 'https://docs.google.com/spreadsheets/d/' + MAIN + '/gviz/tq?tqx=out:csv&sheet=Hung', 'H', 'HCM', '', '', '2026-11-01T00:00:00Z', 'admin', 'active']] },
      { gid: 222, name: 'TaiKhoan', rows: [['Tên đăng nhập', 'Mật khẩu', 'Họ tên', 'Vai trò', 'Vùng', 'Nhóm', 'Trạng thái', 'Hết hạn', 'Đăng nhập cuối', 'Phiên', 'UID', 'Đổi MK'],
        ['admin', 'Admin@123', 'Quản trị', 'admin'], ['hung', 'Hung@123', 'Ngô Kim Hùng', 'user', 'Hung']] },
      { gid: 444, name: 'Setting', rows: [['Key', 'Value', 'Ghi chú'], ['email_enabled', 'true'], ['daily_report_enabled', 'true'], ['email_recipients', 'ks@example.com']] },
      { gid: 1433439375, name: 'OffsetPresets', rows: [['id', 'name', 'region', 'dE', 'dN', 'cm', 'k0', 'verify', 'createdBy', 'createdAt'], ['tham_luong', '📍 Tham Lương', 'Bình Tân', -391.75, 223.86, 105.75, 0.9999, '10 điểm', 'admin', '2026-08-05T10:00:00Z']] },
      { gid: 1161779807, name: 'LichSu', rows: [['Thời gian', 'Người thực hiện', 'Thao tác', 'ID', 'Tên trụ', 'Chi tiết'], ['2026-12-01 08:00:00', 'admin', 'edit', 'Q_1', 'D1', '{}']] },
      { gid: 1918026795, name: 'SuCo', rows: [['ID', 'Thời gian', 'Tên trụ', 'ID trụ', 'Lat', 'Lon', 'Tủ điều khiển', 'Đường', 'Phường/Xã', 'Loại sự cố', 'Mức độ', 'Mô tả', 'Ảnh', 'Người báo cáo', 'Trạng thái', 'Người xử lý', 'Ghi chú xử lý']] },
    ]
  }, {
    id: CANGIUOC, name: 'CanGiuoc', sheets: [{ gid: 0, name: 'CanGiuoc', rows: [HEADER, tru('CG_001', 'C1', '10,6', '106,6', 'CG1')] }]
  }];
}

async function startServer(dbName, books, opts = {}) {
  const url = await freshDb(dbName);
  const pool = new Pool({ connectionString: url, max: 1 });
  await db.migrate(pool);
  const c = await pool.connect();
  for (const b of books || fixtureBooks()) await db.insertBook(c, b, true);
  c.release(); await pool.end();
  process.env.GAS_LOG = '0';
  process.env.SHEET_SYNC_KEY = 'k-test-sync';
  process.env.ACCOUNTS_META_KEY = 'k-test-meta';
  process.env.AUTH_MODE = opts.authMode === undefined ? 'on' : opts.authMode;
  process.env.IMAGE_DIR = path.join('/tmp', dbName + '-img');
  process.env.FILE_DIR = path.join('/tmp', dbName + '-files');
  process.env.PUB_KEYS = '2PACX-MAIN=' + MAIN + ',2PACX-CG=' + CANGIUOC;
  const accountsUrl = opts.accounts ? await freshDb(dbName + '_acc') : undefined;
  const app = await createServer({ databaseUrl: url, gasFile: path.join(__dirname, '..', '..', 'gas-khaosat.js'), noScheduler: true, fetch: opts.fetch, accountsUrl });
  const gas = async (payload, token) => {
    const body = Object.assign({}, payload, token ? { token } : {});
    const r = await app.inject({ method: 'POST', url: '/api/gas', payload: JSON.stringify(body), headers: { 'content-type': 'text/plain;charset=utf-8' } });
    try { return JSON.parse(r.body); } catch (e) { return { raw: r.body }; }
  };
  const { Pool: P2 } = require('pg');
  const qpool = new P2({ connectionString: url, max: 2 });
  app.addHook('onClose', async () => { await qpool.end(); });
  // đọc nhanh 1 tab từ CSDL (giá trị đã giải mã)
  const rows = async name => {
    const q = await qpool.query("SELECT r.r, r.vals FROM ws_rows r JOIN ws_sheets s USING (book_id, gid) WHERE s.book_id=$1 AND s.name=$2 ORDER BY r.r", [MAIN, name]);
    return q.rows.map(x => x.vals);
  };
  const sql = (t, a) => qpool.query(t, a);
  let accSql = null;
  if (accountsUrl) { const ap = new P2({ connectionString: accountsUrl, max: 2 }); app.addHook('onClose', async () => { await ap.end(); }); accSql = (t, a) => ap.query(t, a); }
  return { app, gas, url, rows, sql, accountsUrl, accSql };
}

module.exports = { startServer, freshDb, fixtureBooks, HEADER, MAIN, CANGIUOC, tru };
