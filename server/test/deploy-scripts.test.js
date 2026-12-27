// Kiểm định b33992e: backup.sh chạy dưới lvpadmin KHÔNG sudo; rollback-khaosat.sh từ chối khi thiếu mốc / chưa ghim caddy.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const DEP = path.join(__dirname, '..', 'deploy');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lvp-'));
  const bin = path.join(root, 'bin'); fs.mkdirSync(bin);
  const base = path.join(root, 'opt'); for (const d of ['secrets', 'caddy', 'apps']) fs.mkdirSync(path.join(base, d), { recursive: true });
  fs.writeFileSync(path.join(base, 'secrets', 'pg_apps_password'), 'x', { mode: 0o600 });
  fs.writeFileSync(path.join(base, 'caddy', 'Caddyfile'), 'https://cstm.lavipco.com:8443 {\n\timport chi_tls_alpn\n\treverse_proxy cstm:3001\n}\n\nhttps://khaosat.lavipco.com:8443 {\n\timport chi_tls_alpn\n\thandle /api/* {\n\t\treverse_proxy ls-api:3000\n\t}\n}\n');
  fs.writeFileSync(path.join(base, 'compose.yml'), 'services:\n  caddy:\n    image: caddy:2@sha256:' + 'a'.repeat(64) + '\n');
  const log = path.join(root, 'docker.log');
  // docker giả: ghi lệnh; "run … -v <dir>:/o … /o/<tên>" tạo tệp tương ứng
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
echo "$*" >> ${log}
case "$*" in *psql*) exit 0;; *"volume inspect"*) exit 0;; esac
if [ "$1" = run ]; then o=""; for a in "$@"; do case "$a" in *:/o) o="\${a%:/o}";; esac; done
  for n in $(echo "$*" | grep -oE '/o/[A-Za-z_]+\\.tgz' | sort -u); do [ -n "$o" ] && echo data > "$o/\${n#/o/}"; done; fi
exit 0
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/sh\necho "sudo bị gọi: $*" >&2; exit 99\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, LVP_BASE: base };
  return { root, base, log, env };
}

test('A. backup.sh --test-dir chạy không sudo, có secrets.tgz + ảnh + SHA256SUMS', () => {
  const s = sandbox(); const out = path.join(s.root, 'bk');
  const r = spawnSync('bash', [path.join(DEP, 'backup.sh'), '--test-dir', out], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stderr, /sudo bị gọi/);
  const d = path.join(out, fs.readdirSync(out)[0]);
  // quyền: thư mục 700, tệp không cho người khác đọc
  assert.strictEqual(fs.statSync(d).mode & 0o777, 0o700);
  for (const f of fs.readdirSync(d)) assert.strictEqual(fs.statSync(path.join(d, f)).mode & 0o077, 0, f + ' không được cho nhóm/người khác đọc');
  for (const f of ['secrets.tgz', 'ls_images.tgz', 'ls_files.tgz', 'caddy_data.tgz', 'SHA256SUMS']) assert.ok(fs.existsSync(path.join(d, f)), f);
  const log = fs.readFileSync(s.log, 'utf8');
  assert.match(log, /run --rm -v .*:\/s:ro .*tar czf \/o\/secrets\.tgz -C \/s secrets caddy compose\.yml && chown \d+:\d+/);
  // alpine ghim digest; ls_files không đóng gói tab nhạy cảm tạm
  for (const l of log.split('\n').filter(l => /^run /.test(l))) assert.match(l, /alpine@sha256:[0-9a-f]{64}/, l);
  assert.match(log, /ls_files:\/d:ro .*--exclude=\.\/sensitive-json/);
});

test('B. backup.sh (NAS) từ chối khi NAS chưa gắn', () => {
  const s = sandbox();
  const r = spawnSync('bash', [path.join(DEP, 'backup.sh')], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 3); assert.match(r.stderr, /NAS chua gan/);
});

test('C. rollback --export (chuyển hẳn): thiếu tệp mốc → dừng, KHÔNG đổi Caddy, KHÔNG xuất toàn bộ', () => {
  const s = sandbox(); const cf = path.join(s.base, 'caddy', 'Caddyfile'); const before = fs.readFileSync(cf, 'utf8');
  const r = spawnSync('bash', [path.join(DEP, 'rollback-khaosat.sh'), '--export'], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 6, r.stderr + r.stdout); assert.match(r.stderr, /THIẾU tệp mốc/);
  assert.strictEqual(fs.readFileSync(cf, 'utf8'), before);
  assert.ok(!fs.existsSync(s.log) || !/export-changes/.test(fs.readFileSync(s.log, 'utf8')));
});

test('D. rollback --export: có mốc → đổi Caddy bằng caddy đã ghim digest + xuất từ đúng mốc', () => {
  const s = sandbox(); fs.writeFileSync(path.join(s.base, 'apps', 'ls-cutover-at'), '2027-01-05T22:00:00+07:00\n');
  const r = spawnSync('bash', [path.join(DEP, 'rollback-khaosat.sh'), '--export'], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const cf = fs.readFileSync(path.join(s.base, 'caddy', 'Caddyfile'), 'utf8');
  // khối khaosat (đúng tiêu đề thật https://…:8443) → 302, giữ import TLS; khối khác (cstm) không đổi
  assert.match(cf, /https:\/\/khaosat\.lavipco\.com:8443 \{\n\timport chi_tls_alpn\n\t# ĐƯỜNG LÙI[^\n]*\n\tredir https:\/\/neo-era\.github\.io\/lighting-survey\{uri\} 302\n\}/);
  assert.match(cf, /https:\/\/cstm\.lavipco\.com:8443 \{\n\timport chi_tls_alpn\n\treverse_proxy cstm:3001\n\}/);
  assert.ok(!/ls-api:3000/.test(cf));
  const log = fs.readFileSync(s.log, 'utf8');
  assert.match(log, /caddy:2@sha256:a{64} caddy validate/);
  assert.match(log, /export-changes\.js --since 2027-01-05T22:00:00\+07:00/);
});

test('E. rollback-khaosat.sh: compose chưa ghim digest caddy → dừng', () => {
  const s = sandbox(); fs.writeFileSync(path.join(s.base, 'compose.yml'), 'services:\n  caddy:\n    image: caddy:2\n');
  fs.writeFileSync(path.join(s.base, 'apps', 'ls-cutover-at'), '2027-01-05T22:00:00+07:00');
  const r = spawnSync('bash', [path.join(DEP, 'rollback-khaosat.sh')], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 5);
});

test('F. rollback mặc định (song song): chỉ đổi Caddy → 302, không cần mốc, không xuất gì; --undo trả lại', () => {
  const s = sandbox(); const cf = path.join(s.base, 'caddy', 'Caddyfile'); const before = fs.readFileSync(cf, 'utf8');
  const r = spawnSync('bash', [path.join(DEP, 'rollback-khaosat.sh')], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(fs.readFileSync(cf, 'utf8'), /https:\/\/khaosat\.lavipco\.com:8443 \{\n\timport chi_tls_alpn\n\t# ĐƯỜNG LÙI[^\n]*\n\tredir https:\/\/neo-era\.github\.io\/lighting-survey\{uri\} 302\n\}/);
  assert.ok(!/export-changes/.test(fs.readFileSync(s.log, 'utf8')));
  const u = spawnSync('bash', [path.join(DEP, 'rollback-khaosat.sh'), '--undo'], { env: s.env, encoding: 'utf8' });
  assert.strictEqual(u.status, 0, u.stderr + u.stdout);
  assert.strictEqual(fs.readFileSync(cf, 'utf8'), before);
});
