// Máy chủ HTTP: /api/gas (thay doPost/doGet), /api/csv (thay link CSV Google), /healthz, /img (dev)
'use strict';
const path = require('path');
const fs = require('fs');
const { Worker, MessageChannel } = require('worker_threads');
const Fastify = require('fastify');
const { Pool } = require('pg');
const db = require('./db');
const codec = require('./codec');

// Tên miền Google mà ls-api không bao giờ được gọi (kiểm cả khi mạng egress còn mở)
const GOOGLE_RX = /(^|\.)(google\.com|googleapis\.com|googleusercontent\.com|gstatic\.com|google\.com\.vn|goo\.gl|ggpht\.com|gvt1\.com)$/i;
const crypto = require('crypto');
function safeEq(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); }
function isGoogleHost(url) { try { return GOOGLE_RX.test(new URL(url).hostname); } catch (e) { return false; } }

function readSecret(name, def) {
  const f = process.env[name + '_FILE'];
  if (f && fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  return process.env[name] || def;
}

async function createServer(opts = {}) {
  const dbUrl = opts.databaseUrl || readSecret('DATABASE_URL', 'postgres://postgres@localhost/lighting_survey');
  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  await db.migrate(pool);
  // CSDL tài khoản dùng chung (lvp_accounts): tab TaiKhoan của khaosat đọc/ghi ở đây (1 nguồn duy nhất)
  const accUrl = opts.accountsUrl || readSecret('ACCOUNTS_DATABASE_URL', '');
  const acc = accUrl ? require('../accounts/lib') : null;
  const accPool = accUrl ? new Pool({ connectionString: accUrl, max: 3 }) : null;
  if (accPool) await acc.migrate(accPool);
  const gasFile = opts.gasFile || process.env.GAS_FILE || path.join(__dirname, '..', 'gas', 'gas-khaosat.js');

  let mailer = null;
  if (process.env.SMTP_HOST) {
    const nodemailer = require('nodemailer');
    mailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 465), secure: (process.env.SMTP_PORT || '465') === '465',
      auth: { user: process.env.SMTP_USER, pass: readSecret('SMTP_PASS', '') }
    });
  }

  const appState = {};
  // ── cầu đồng bộ cho worker ──
  const sab = new SharedArrayBuffer(4);
  const flag = new Int32Array(sab);
  let worker, ready, queue = Promise.resolve();
  const waiters = new Map();
  let seq = 0;

  async function syncHandler(port, msg) {
    let out;
    try {
      const a = msg.args || {};
      if (msg.op === 'loadState') out = { books: await db.loadLive(pool), drive: await db.loadDrive(pool), kv: await db.loadKv(pool) };
      else if (msg.op === 'loadBook') out = (await db.loadBook(pool, a.id)) || {};
      else if (msg.op === 'applyOps') { const fail = appState.failNextApply; appState.failNextApply = false; await db.applyOps(pool, a.ops, { failForTest: fail }); out = { ok: true }; }
      else if (msg.op === 'accVersion') out = { v: await acc.version(accPool) };
      else if (msg.op === 'accRows') out = { rows: await acc.tkRows(accPool), v: await acc.version(accPool) };
      else if (msg.op === 'accApply') out = { v: await acc.tkApply(accPool, a.changes, a.actor, { self: a.self }) };
      else if (msg.op === 'snapList') out = { snaps: await db.loadSnaps(pool, a.bang) };
      else if (msg.op === 'xdList') out = { items: await db.listXungDot(pool, !!a.all) };
      else if (msg.op === 'fetch') {
        try {
          // Bản máy chủ KHÔNG gọi Google (Sheet/Drive/Apps Script) — dữ liệu bản cũ chỉ vào qua job sheet-import
          if (isGoogleHost(a.url)) throw new Error('Bản máy chủ không gọi Google (' + new URL(a.url).hostname + ')');
          const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
          const r = await (opts.fetch || fetch)(a.url, { method: a.method, headers: a.headers, body: a.body, redirect: a.follow ? 'follow' : 'manual', signal: ctl.signal });
          clearTimeout(t);
          out = { status: r.status, text: await r.text(), headers: Object.fromEntries(r.headers.entries()) };
        } catch (e) { out = { error: String(e.message || e) }; }
      } else if (msg.op === 'mail') {
        let sent = false, error = null;
        if (mailer) {
          try {
            await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: a.to, subject: a.subject, text: a.body, html: a.html,
              attachments: (a.attachments || []).map(x => ({ filename: x.filename, content: Buffer.from(x.content, 'base64'), contentType: x.contentType })) });
            sent = true;
          } catch (e) { error = String(e.message || e); }
        } else error = 'SMTP chưa cấu hình — thư chỉ lưu trong mail_outbox';
        await db.applyOps(pool, [{ t: 'mail', to: String(a.to || ''), subject: String(a.subject || ''), body: String(a.body || ''), sent, error }]);
        out = { sent, error };
      } else out = { fatal: 'op lạ ' + msg.op };
    } catch (e) { out = { fatal: String(e && e.message || e) }; }
    port.postMessage(out);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  }

  function startWorker() {
    const ch = new MessageChannel();
    worker = new Worker(path.join(__dirname, 'worker.js'), { workerData: { syncPort: ch.port2, sab, gasFile, accounts: !!accPool }, transferList: [ch.port2], env: process.env });
    ch.port1.on('message', m => syncHandler(ch.port1, m));
    ready = new Promise((res, rej) => {
      worker.once('error', rej);
      worker.on('message', m => {
        if (m.ready) return res();
        const w = waiters.get(m.id); if (w) { waiters.delete(m.id); w(m); }
      });
    });
    worker.on('exit', code => {
      for (const [, w] of waiters) w({ error: 'worker dừng (' + code + ')' });
      waiters.clear();
      if (!stopping) { console.error('worker dừng, khởi động lại'); startWorker(); }
    });
    return ready;
  }
  let stopping = false;
  await startWorker();

  // Mọi yêu cầu xếp hàng tuần tự (như ScriptLock của GAS)
  function run(msg) {
    const p = queue.then(() => ready).then(() => new Promise(res => { const id = ++seq; waiters.set(id, res); worker.postMessage({ ...msg, id }); }));
    queue = p.catch(() => {});
    return p;
  }

  // ── hẹn giờ (thay trigger GAS) ──
  const lastRun = new Map();
  async function tick(nowArg, runner) {
    const fired = [];
    try {
      const r = await pool.query("SELECT k, v FROM script_kv WHERE scope='trigger'");
      const now = nowArg || new Date();
      const local = new Date(now.getTime() + codec.tzOffsetMin('Asia/Ho_Chi_Minh', now) * 60000);
      const H = local.getUTCHours(), D = local.getUTCDate(), dayKey = local.toISOString().slice(0, 10);
      for (const row of r.rows) {
        let t; try { t = JSON.parse(row.v); } catch (e) { continue; }
        let due = false, key = '';
        if (t.at) { due = now >= new Date(t.at); key = 'at'; }
        else if (t.everyMinutes) { key = Math.floor(now / (t.everyMinutes * 60000)); due = true; }
        else if (t.everyHours) { key = Math.floor(now / (t.everyHours * 3600000)); due = true; }
        else if (t.monthDay) { due = D === t.monthDay && H === (t.hour || 0); key = dayKey; }
        else if (t.hour !== undefined) { due = H === t.hour; key = dayKey; }
        if (!due) continue;
        if (!lastRun.has(t.id)) { const q = await pool.query("SELECT v FROM script_kv WHERE scope='trigger_last' AND k=$1", [t.id]); if (q.rows[0]) lastRun.set(t.id, q.rows[0].v); }
        if (lastRun.get(t.id) === String(key)) continue;
        lastRun.set(t.id, String(key));
        // lưu mốc trước khi chạy → khởi động lại trong cùng giờ không gửi thư lặp
        await pool.query("INSERT INTO script_kv(scope,k,v) VALUES ('trigger_last',$1,$2) ON CONFLICT (scope,k) DO UPDATE SET v=EXCLUDED.v", [t.id, String(key)]);
        fired.push(t.fn);
        const res = runner ? await runner(t.fn) : await run({ kind: 'run', fn: t.fn });
        console.log('[trigger]', t.fn, res.error ? 'LỖI ' + res.error.split('\n')[0] : 'ok', res.ms + 'ms');
        if (t.at) await pool.query("DELETE FROM script_kv WHERE scope='trigger' AND k=$1", [t.id]);
      }
    } catch (e) { console.error('tick', e.message); }
    return fired;
  }
  const timer = (opts.noScheduler || process.env.SCHEDULER === 'off') ? null : setInterval(tick, 60000);

  // ── HTTP ──
  const app = Fastify({ logger: false, bodyLimit: 60 * 1024 * 1024 });
  app.addContentTypeParser('*', { parseAs: 'string' }, (req, body, done) => done(null, body));
  app.removeContentTypeParser(['application/json', 'text/plain']);
  app.addContentTypeParser(['application/json', 'text/plain'], { parseAs: 'string' }, (req, body, done) => done(null, body));

  const reply = (rep, out) => {
    if (out.error) { console.error('[gas] lỗi', out.error); return rep.code(200).type('application/json').send(JSON.stringify({ status: 'error', message: 'Lỗi máy chủ: ' + out.error.split('\n')[0] })); }
    return rep.code(out.status || 200).type(out.type || 'application/json').header('cache-control', 'no-store').send(out.body);
  };
  app.post('/api/gas', async (req, rep) => reply(rep, await run({ kind: 'post', body: typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), ctype: req.headers['content-type'] || '', query: req.query })));
  app.get('/api/gas', async (req, rep) => reply(rep, await run({ kind: 'get', query: req.query })));

  // /api/csv?u=<link Google gốc>  hoặc  /api/csv/<tab>
  const pubMap = () => Object.fromEntries(String(process.env.PUB_KEYS || '').split(',').filter(x => x.includes('=')).map(x => x.split('=').map(s => s.trim())));
  const mainId = () => process.env.MAIN_SPREADSHEET_ID || '1qZ5enFXSiDq23JPpgkng5q7bWNNQbeTqRxHDaHTbSf4';
  app.get('/api/csv', async (req, rep) => {
    let u; try { u = new URL(String(req.query.u || '')); } catch (e) { return rep.code(400).send('Thiếu u'); }
    let q = null, m;
    if ((m = u.pathname.match(/^\/spreadsheets\/d\/e\/([^/]+)\/pub/))) { const id = pubMap()[m[1]]; if (id) q = { book: id, gid: u.searchParams.get('gid'), style: 'pub' }; }
    else if ((m = u.pathname.match(/^\/spreadsheets\/d\/([^/]+)\/gviz\/tq/))) q = { book: m[1], sheet: u.searchParams.get('sheet'), gid: u.searchParams.get('gid'), style: 'gviz' };
    else if ((m = u.pathname.match(/^\/spreadsheets\/d\/([^/]+)\/export/))) q = { book: m[1], gid: u.searchParams.get('gid'), style: 'pub' };
    if (!q) return rep.code(404).send('Link không thuộc bảng tính của app');
    return reply(rep, await run({ kind: 'csv', ...q, pub: true }));
  });
  app.get('/api/csv/:tab', async (req, rep) => reply(rep, await run({ kind: 'csv', book: req.query.book || mainId(), sheet: req.params.tab, style: req.query.style === 'gviz' ? 'gviz' : 'pub', pub: true })));
  // Nội bộ (chỉ mạng apps; Caddy không chuyển /internal): job sheet-import gửi CSV của Sheet để NHẬP BỔ SUNG
  const syncKey = () => readSecret('SHEET_SYNC_KEY', '');
  app.post('/internal/sheet-sync', async (req, rep) => {
    const k = syncKey();
    if (!k || req.headers['x-sync-key'] !== k) return rep.code(403).send({ status: 'forbidden' });
    let body; try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (e) { return rep.code(400).send({ status: 'error', message: 'JSON lỗi' }); }
    const out = await run({ kind: 'sheetSync', ...body });
    if (out.error) return rep.code(500).send({ status: 'error', code: 4, message: out.error.split('\n')[0] });
    return rep.code(200).type('application/json').send(out.body);
  });
  // danh mục vai trò / nhóm / địa bàn của khaosat cho app quản trị tài khoản
  // danh mục (chỉ đọc) cho app quản trị — khoá riêng ACCOUNTS_META_KEY, không dùng khoá job sheet-import
  app.get('/internal/khaosat-meta', async (req, rep) => {
    const k = readSecret('ACCOUNTS_META_KEY', '');
    if (!k || !safeEq(req.headers['x-meta-key'], k)) return rep.code(403).send({ status: 'forbidden' });
    return reply(rep, await run({ kind: 'run', fn: '__khaosatMeta' }));
  });
  app.get('/internal/sheets', async (req, rep) => {
    const k = syncKey();
    if (!k || req.headers['x-sync-key'] !== k) return rep.code(403).send({ status: 'forbidden' });
    return reply(rep, await run({ kind: 'sheetList' }));
  });
  app.get('/healthz', async (req, rep) => { await pool.query('SELECT 1'); return { ok: true }; });
  if (process.env.SERVE_IMAGES === '1') {
    app.get('/img/:name', async (req, rep) => {
      const f = path.join(process.env.IMAGE_DIR || '/data/images', path.basename(req.params.name));
      if (!fs.existsSync(f)) return rep.code(404).send('');
      return rep.type(/\.png$/i.test(f) ? 'image/png' : 'image/jpeg').send(fs.readFileSync(f));
    });
  }

  app.addHook('onClose', async () => { stopping = true; if (timer) clearInterval(timer); await worker.terminate(); await pool.end(); if (accPool) await accPool.end(); });
  app.runJob = (fn, args) => run({ kind: 'run', fn, args });
  app.failNextApply = () => { appState.failNextApply = true; };
  app.pool = pool;
  app.tick = tick;
  return app;
}

if (require.main === module) {
  createServer().then(app => app.listen({ host: '0.0.0.0', port: +(process.env.PORT || 3000) }))
    .then(a => console.log('ls-api chạy tại', a))
    .catch(e => { console.error(e); process.exit(1); });
}

module.exports = { isGoogleHost, createServer };
