// Mục 8: hẹn giờ thay trigger GAS — chạy đúng giờ Asia/Ho_Chi_Minh, không chạy lặp, chế độ khô (runner giả).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers');
let S;
test.before(async () => { S = await startServer('ls_sched'); });
test.after(async () => { await S.app.close(); });

const at = iso => new Date(iso);
const dry = fired => async fn => { fired.push(fn); return { ms: 0 }; };

test('8. setup*Trigger của GAS tạo 3 trigger; tick bắn đúng giờ VN', async () => {
  for (const f of ['setupDailyBackupTrigger', 'setupDailyReportTrigger', 'setupMonthlyReportTrigger']) {
    const r = await S.app.runJob(f); assert.ok(!r.error, f + ': ' + r.error);
  }
  const q = await S.sql("SELECT v FROM script_kv WHERE scope='trigger'");
  assert.deepStrictEqual(q.rows.map(r => JSON.parse(r.v).fn).sort(), ['dailyBackup', 'sendDailyReport', 'sendMonthlyReport']);
  const f = [];
  // 2027-01-01 00:30 VN (= 31/12 17:30Z): chưa tới giờ nào
  assert.deepStrictEqual(await S.app.tick(at('2026-12-31T17:30:00Z'), dry(f)), []);
  // 01:00 VN = 18:00Z hôm trước → dailyBackup
  assert.deepStrictEqual(await S.app.tick(at('2026-12-31T18:00:00Z'), dry(f)), ['dailyBackup']);
  // cùng giờ, phút sau: không chạy lại
  assert.deepStrictEqual(await S.app.tick(at('2026-12-31T18:40:00Z'), dry(f)), []);
  // 06:00 VN ngày 1 = 23:00Z → báo cáo tháng
  assert.deepStrictEqual(await S.app.tick(at('2026-12-31T23:00:00Z'), dry(f)), ['sendMonthlyReport']);
  // 18:00 VN = 11:00Z → báo cáo ngày (giờ mặc định daily_report_hour 18)
  assert.deepStrictEqual(await S.app.tick(at('2027-01-01T11:00:00Z'), dry(f)), ['sendDailyReport']);
  // 06:00 VN ngày 2: không phải ngày 1 → không gửi báo cáo tháng
  assert.deepStrictEqual(await S.app.tick(at('2027-01-01T23:00:00Z'), dry(f)), []);
  // hôm sau 01:00 VN → sao lưu lại
  assert.deepStrictEqual(await S.app.tick(at('2027-01-01T18:00:00Z'), dry(f)), ['dailyBackup']);
});

test('8b. khởi động lại trong cùng giờ không chạy lặp (mốc lưu trong CSDL)', async () => {
  const { createServer } = require('../src/main');
  const path = require('path');
  const app2 = await createServer({ databaseUrl: S.url, gasFile: path.join(__dirname, '..', '..', 'gas-khaosat.js'), noScheduler: true });
  try {
    const f = [];
    assert.deepStrictEqual(await app2.tick(at('2027-01-01T18:30:00Z'), dry(f)), []);
  } finally { await app2.close(); }
});

test('8c. chạy thật dailyBackup (không runner giả): tạo bản sao, thư vào mail_outbox nếu có', async () => {
  const before = (await S.gas({ action: 'login', username: 'admin', password: 'Admin@123' }));
  const fired = await S.app.tick(at('2027-01-02T18:00:00Z'));
  assert.deepStrictEqual(fired, ['dailyBackup']);
  const l = await S.gas({ action: 'list_backups' }, before.token);
  assert.ok(l.items && l.items.length >= 1, JSON.stringify(l).slice(0, 200));
});
