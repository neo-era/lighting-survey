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
  // docker giả: ghi lệnh; "run … -v <dir>:/o … /o/<tên>" tạo tệp tương ứng; psql trả danh sách DB; pg_dump in dữ liệu.
  // FAKE_FAIL=<mẫu>: lệnh khớp mẫu → ghi dở rồi thoát 1. FAKE_EMPTY=<mẫu>: tạo tệp rỗng. FAKE_NODB=1: danh sách DB rỗng.
  fs.writeFileSync(path.join(bin, 'docker'), `#!/usr/bin/env bash
echo "$*" >> ${log}
o=""; for a in "$@"; do case "$a" in *:/o) o="\${a%:/o}";; esac; done
if [ -n "\${FAKE_FAIL:-}" ] && [[ "$*" == *"$FAKE_FAIL"* ]]; then
  for n in $(echo "$*" | grep -oE '/o/[A-Za-z_]+\\.tgz' | sort -u); do [ -n "$o" ] && echo dở > "$o/\${n#/o/}"; done
  echo "Input/output error (giả)" >&2; exit 1; fi
case "$*" in *psql*) [ -n "\${FAKE_NODB:-}" ] || printf 'lighting_survey\\nlvp_accounts\\n'; exit 0;;
  *pg_dump*) echo "PGDMP \${@: -1}"; exit 0;; *pg_restore*) cat >/dev/null; exit 0;; *"volume inspect"*) exit 0;; esac
if [ "$1" = run ]; then
  for n in $(echo "$*" | grep -oE '/o/[A-Za-z_]+\\.tgz' | sort -u); do
    if [ -n "\${FAKE_EMPTY:-}" ] && [[ "$*" == *"$FAKE_EMPTY"* ]]; then : > "$o/\${n#/o/}"; else [ -n "$o" ] && echo data > "$o/\${n#/o/}"; fi; done; fi
exit 0
`, { mode: 0o755 });
  // sync giả: FAKE_CORRUPT=<tên tệp> → làm hỏng tệp đó sau khi đã lập SHA256SUMS (mô phỏng NAS ghi hỏng)
  fs.writeFileSync(path.join(bin, 'sync'), `#!/usr/bin/env bash
if [ -n "\${FAKE_CORRUPT:-}" ]; then for f in "$@"; do d=$(dirname "$f"); [ -f "$d/$FAKE_CORRUPT" ] && echo hỏng >> "$d/$FAKE_CORRUPT"; done; fi
exit 0
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'mountpoint'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/sh\necho "sudo bị gọi: $*" >&2; exit 99\n', { mode: 0o755 });
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, LVP_BASE: base };
  return { root, base, log, env, bin };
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
  for (const f of ['secrets.tgz', 'ls_images.tgz', 'ls_files.tgz', 'caddy_data.tgz', 'lighting_survey.dump', 'lvp_accounts.dump', 'SHA256SUMS']) assert.ok(fs.existsSync(path.join(d, f)), f);
  assert.strictEqual(fs.readFileSync(path.join(d, 'SHA256SUMS'), 'utf8').trim().split('\n').length, 6);
  assert.match(r.stdout, /^OK .*sha256 khớp/m);
  const log = fs.readFileSync(s.log, 'utf8');
  assert.match(log, /run --rm -v .*:\/s:ro .*tar czf \/o\/secrets\.tgz -C \/s secrets caddy compose\.yml && chown \d+:\d+/);
  // alpine ghim digest; ls_files không đóng gói tab nhạy cảm tạm
  for (const l of log.split('\n').filter(l => /^run /.test(l))) assert.match(l, /alpine@sha256:[0-9a-f]{64}/, l);
  assert.match(log, /ls_files:\/d:ro .*--exclude=\.\/sensitive-json/);
});

test('B. backup.sh (NAS) từ chối khi NAS chưa gắn', () => {
  const s = sandbox(); fs.unlinkSync(path.join(s.bin, 'mountpoint'));
  const r = spawnSync('bash', [path.join(DEP, 'backup.sh')], { env: { ...s.env, LVP_BACKUP_NAS: path.join(s.root, 'nas-chua-gan') }, encoding: 'utf8' });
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

// ===== Sao lưu báo TRƯỢT thật (lỗi thật 28/12 07:49: I/O error trên NAS mà vẫn in OK) =====
function runFail(env, step) {
  const s = sandbox(); const out = path.join(s.root, 'bk');
  const r = spawnSync('bash', [path.join(DEP, 'backup.sh'), '--test-dir', out], { env: { ...s.env, ...env }, encoding: 'utf8' });
  assert.notStrictEqual(r.status, 0, 'phải thoát ≠0\n' + r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /^OK /m);
  assert.match(r.stderr, new RegExp('TRƯỢT ở bước: ' + step));
  const dirs = fs.readdirSync(out);
  assert.strictEqual(dirs.length, 1); assert.match(dirs[0], /^\d{4}-\d\d-\d\d_\d{4}_LOI$/, 'thư mục phải đổi tên _LOI');
  const d = path.join(out, dirs[0]);
  for (const f of fs.readdirSync(d)) assert.strictEqual(fs.statSync(path.join(d, f)).mode & 0o077, 0, 'bản lỗi vẫn phải 600: ' + f);
  return { r, d };
}
test('G. tar ls_images lỗi (I/O) → TRƯỢT, mã ≠0, thư mục _LOI', () => { runFail({ FAKE_FAIL: 'ls_images:/d' }, 'tar ls_images\\.tgz'); });
test('H. pg_dump lỗi → TRƯỢT', () => { runFail({ FAKE_FAIL: 'pg_dump -U postgres -Fc lighting_survey' }, 'pg_dump lighting_survey'); });
test('I. không lấy được danh sách CSDL → TRƯỢT (không im lặng bỏ qua dump)', () => { runFail({ FAKE_NODB: '1' }, 'liệt kê CSDL'); });
test('J. tệp hỏng sau khi ghi (NAS) → sha256sum -c trên đích bắt được', () => {
  const { r } = runFail({ FAKE_CORRUPT: 'ls_images.tgz' }, 'sha256sum -c'); assert.match(r.stdout + r.stderr, /ls_images\.tgz/);
});
test('K. tệp rỗng → TRƯỢT ở bước kiểm đủ tệp', () => { runFail({ FAKE_EMPTY: 'ls_files:/d' }, 'kiểm đủ tệp'); });
test('L. kiểm pg_restore -l dump lỗi → TRƯỢT', () => { runFail({ FAKE_FAIL: 'pg_restore -l' }, 'kiểm lighting_survey\\.dump'); });

test('M. NAS: lỗi → KHÔNG xoá bản cũ; ĐẠT → chỉ xoá bản tốt > 30 ngày, giữ *_LOI và chamcong/', () => {
  const s = sandbox(); const nas = path.join(s.root, 'nas'); const root = path.join(nas, 'lvp-apps');
  const old = ['2026-10-01_0130', '2026-10-01_0749_LOI', 'chamcong', '2026-10-02_0130x'];
  for (const n of old) { fs.mkdirSync(path.join(root, n), { recursive: true }); const t = new Date('2026-10-01'); fs.utimesSync(path.join(root, n), t, t); }
  const env = { ...s.env, LVP_BACKUP_NAS: nas };
  const f = spawnSync('bash', [path.join(DEP, 'backup.sh')], { env: { ...env, FAKE_FAIL: 'ls_images:/d' }, encoding: 'utf8' });
  assert.notStrictEqual(f.status, 0);
  for (const n of old) assert.ok(fs.existsSync(path.join(root, n)), 'lỗi mà xoá ' + n);
  const ok = spawnSync('bash', [path.join(DEP, 'backup.sh')], { env, encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, ok.stderr + ok.stdout);
  assert.ok(!fs.existsSync(path.join(root, '2026-10-01_0130')), 'bản tốt cũ phải được xoá');
  for (const n of old.slice(1)) assert.ok(fs.existsSync(path.join(root, n)), 'không được xoá ' + n);
  assert.strictEqual(fs.readdirSync(root).filter(n => /_LOI$/.test(n)).length, 2);   // bản cũ + bản lỗi vừa rồi
});

// Sự cố 28/12/2026: deploy-ls.sh chạy "compose up -d --remove-orphans" → gỡ chamcong-api/-sync, kehoach (khai ở compose.<app>.yml riêng).
// Khu /opt/lvp-apps dùng chung nhiều app: mọi lệnh compose trong server/deploy phải chỉ định đúng service của mình.
test('N. server/deploy: không --remove-orphans, không compose down, mọi "compose up" đều chỉ định service', () => {
  const files = fs.readdirSync(DEP).filter(f => /\.(sh|service|timer|mjs|js)$/.test(f));
  assert.ok(files.includes('deploy-ls.sh'));
  for (const f of files) {
    const lines = fs.readFileSync(path.join(DEP, f), 'utf8').split('\n');
    lines.forEach((raw, i) => {
      const l = raw.replace(/(^|\s)#.*$/, '');          // bỏ chú thích
      const at = f + ':' + (i + 1) + ' → ' + raw.trim();
      assert.doesNotMatch(l, /--remove-orphans/, at);
      assert.doesNotMatch(l, /\bcompose\b[^|;&]*\s(down|rm|kill)\b/, at);
      const m = l.match(/\bcompose\b([^|;&]*)\sup\b([^|;&>]*)/);
      if (m) {
        const svcs = m[2].replace(/"[^"]*"|'[^']*'/g, '').split(/\s+/).filter(t => t && !t.startsWith('-') && !/^\d/.test(t));
        assert.ok(svcs.length > 0, 'compose up phải chỉ định service: ' + at);
        assert.ok(!svcs.some(t => /chamcong|kehoach/.test(t)), 'không đụng service app khác: ' + at);
      }
    });
  }
  const d = fs.readFileSync(path.join(DEP, 'deploy-ls.sh'), 'utf8');
  assert.match(d, /up -d --no-deps ls-api accounts-admin acc-mailer caddy(\s|$)/);
  assert.match(d, /up -d --no-recreate postgres-apps/);
});

// Sự cố 28/12/2026: deploy-ls chạy egress-fw.sh dựng lại LVP-EGRESS → mất luật 465 mà lvp-egress-465.service (chamcong) chèn lúc khởi động.
test('O. egress-fw.sh giữ cổng 465 khi đang mở / có egress-465.sh; không thì không mở', () => {
  const run = (has465, env = {}) => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ipt-')), logf = path.join(bin, 'log');
    fs.writeFileSync(path.join(bin, 'iptables'), `#!/bin/sh\necho "$@" >> ${logf}\ncase "$*" in "-C LVP-EGRESS -p tcp --dport 465 -j RETURN") exit ${has465 ? 0 : 1};; -C*|-D*) exit 1;; esac\nexit 0\n`, { mode: 0o755 });
    const r = spawnSync('bash', [path.join(DEP, 'egress-fw.sh')], { env: { PATH: bin + ':' + process.env.PATH, ...env }, encoding: 'utf8' });
    const log = fs.readFileSync(logf, 'utf8'); fs.rmSync(bin, { recursive: true, force: true });
    return { r, opened: /-A LVP-EGRESS -p tcp --dport 465 -j RETURN/.test(log), log };
  };
  const scriptThere = fs.existsSync('/opt/lvp-apps/scripts/egress-465.sh');
  const a = run(true); assert.strictEqual(a.r.status, 0, a.r.stderr); assert.ok(a.opened, 'luật 465 đang có → phải giữ');
  const b = run(false, { EGRESS_SMTP: '1' }); assert.ok(b.opened);
  if (!scriptThere) { const c = run(false); assert.ok(!c.opened, 'không ai mở 465 → không mở'); }
  assert.ok(a.log.indexOf('-A LVP-EGRESS -p tcp --dport 465') < a.log.lastIndexOf('-A LVP-EGRESS -j DROP'), '465 đứng trước DROP cuối');
});
