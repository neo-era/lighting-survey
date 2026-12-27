// Đoạn đóng băng Apps Script: chặn ghi, cho đọc/đăng nhập, cho full_update/delete_row có freezeKey đúng.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'gas-freeze-guard.js'), 'utf8');
function guard(props) {
  const PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] ?? null }) };
  const ContentService = { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => JSON.parse(t) }) };
  return new Function('PropertiesService', 'ContentService', src + '; return _freezeGuard;')(PropertiesService, ContentService);
}
const ev = b => ({ postData: { contents: JSON.stringify(b) } });
test('không cờ → không chặn gì', () => { assert.strictEqual(guard({})(ev({ action: 'full_update' })), null); });
test('đóng băng: chặn ghi, cho đọc + login', () => {
  const g = guard({ WRITE_FROZEN: '1', WRITE_FROZEN_KEY: 'K9' });
  for (const a of ['full_update', 'delete_row', 'batch_import', 'report_suco', 'save_road', 'upload_image']) assert.strictEqual(g(ev({ action: a })).code, 'frozen', a);
  for (const a of ['login', 'whoami', 'list_dia_ban']) assert.strictEqual(g(ev({ action: a })), null, a);
  assert.strictEqual(g({ postData: { contents: 'rác' } }).code, 'frozen');
});
test('đẩy ngược: freezeKey đúng chỉ mở full_update/delete_row', () => {
  const g = guard({ WRITE_FROZEN: '1', WRITE_FROZEN_KEY: 'K9' });
  assert.strictEqual(g(ev({ action: 'full_update', freezeKey: 'K9' })), null);
  assert.strictEqual(g(ev({ action: 'delete_row', freezeKey: 'K9' })), null);
  assert.strictEqual(g(ev({ action: 'batch_import', freezeKey: 'K9' })).code, 'frozen');
  assert.strictEqual(g(ev({ action: 'full_update', freezeKey: 'sai' })).code, 'frozen');
  assert.strictEqual(guard({ WRITE_FROZEN: '1' })(ev({ action: 'full_update', freezeKey: '' })).code, 'frozen', 'không đặt khoá → không mở');
});
