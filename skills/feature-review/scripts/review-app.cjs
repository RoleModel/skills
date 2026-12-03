#!/usr/bin/env node
/**
 * review-app.cjs: run the reviewed commit of a Rails app so the review page's
 * Checks step can open it in a side pane.
 *
 * Usage:
 *   node review-app.cjs --rev <sha> --name pr-211 [--seed tmp/review/pr-211.seed.rb] [--port 3400]
 *
 * 1. Checks <rev> out in a worktree at tmp/review/<name>-app (gitignored tmp/),
 *    copying the untracked keys and .env files the app needs to boot.
 * 2. Clones the development database with PostgreSQL 18's
 *    `STRATEGY = FILE_COPY` + `file_copy_method = clone` (a copy-on-write
 *    clone, near instant on APFS/Btrfs/XFS), so the review never touches your
 *    own data. Postgres needs no other session on the source database while it
 *    copies: stop your dev server first if it is running. With no development
 *    database on the server, it builds one from the schema (db:prepare) instead.
 * 3. Migrates the clone (the PR's migrations), then runs the seed file, if any,
 *    with `bin/rails runner`.
 * 4. Starts `bin/dev` on --port, and a proxy on --port + 1 that drops
 *    X-Frame-Options and CSP frame-ancestors so the page can frame it. The
 *    proxy and the review page are both on 127.0.0.1, so they are the same
 *    site and the app's Lax session cookie works inside the frame.
 *
 * 5. Signs in without a form: runs the project's .feature-review/login.rb (or
 *    --login, else a Rails 8 authentication default) for each --as email, which
 *    prints a cookie that signs that user in. The proxy's
 *    /__review/login?as=<email>&next=<path> sets that cookie and redirects, so
 *    the pane opens each check already signed in, as the check's `as` user.
 *
 * Prints `app: <proxy url>` once the app answers; pass that to build-review
 * as --app-url. Ctrl-C, or the review server once the review is submitted
 * (POST /__review/stop), stops the app, drops the clone and removes the worktree.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { execFileSync, spawn } = require('child_process');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i === -1 ? d : argv[i + 1]; };
const rev = opt('--rev');
const name = opt('--name', rev && rev.slice(0, 10));
const port = +opt('--port', 3400);
const seed = opt('--seed');
const as = (opt('--as') || '').split(',').filter(Boolean);
if (!rev) { console.error('usage: review-app.cjs --rev <sha> --name <slug> [--seed file.rb] [--port 3400] [--as a@x,b@y] [--login file.rb]'); process.exit(2); }

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const dir = path.join(root, 'tmp/review', `${name}-app`);
// The worktree's own tool versions: an activated mise puts the main checkout's Ruby on PATH, which a
// child inherits whatever its cwd, so app commands go through `mise exec` when mise is installed.
const hasMise = (() => { try { execFileSync('mise', ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } })();
const inApp = (cmd, args) => (hasMise ? ['mise', ['exec', '--', cmd, ...args]] : [cmd, args]);
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...o });
const shApp = (cmd, args, o = {}) => sh(...inApp(cmd, args), { cwd: dir, ...o });
let status = 'Getting ready';
const step = (s) => { status = s; console.error(`app: ${s}`); };

// The proxy starts first, so the review page's pane shows progress instead of a refused connection.
const sessions = new Map();
let signInFailed = false;
const unframe = (headers) => {
  const h = { ...headers };
  delete h['x-frame-options'];
  for (const k of ['content-security-policy', 'content-security-policy-report-only']) {
    if (h[k]) h[k] = String(h[k]).split(';').filter((d) => !/^\s*frame-ancestors\b/i.test(d)).join(';');
  }
  return h;
};
// Loopback Host only, as in serve-review.cjs: a DNS-rebound hostname must not get a sign-in cookie.
const loopback = (req) => ['127.0.0.1', 'localhost'].map((h) => `${h}:${port + 1}`).includes((req.headers.host || '').toLowerCase());
// Injected into each HTML page: report the location to the review page, and reload when it asks.
const bridge = `<script>(function(){if(parent===window)return;var t=function(){parent.postMessage({reviewApp:location.href},'*')};t();addEventListener('turbo:load',t);addEventListener('popstate',t);addEventListener('message',function(e){if(e.source===parent&&e.data==='review:reload')location.reload()})})()</script>`;
// Cookies ignore ports, so the app's cookies live in the browser under a per-proxy prefix: a session made
// here never reaches another app on 127.0.0.1 (your own bin/dev), and theirs never reach this one.
const pre = `rv${port + 1}_`;
const inCookies = (c) => (c || '').split(/;\s*/).filter((p) => p.startsWith(pre)).map((p) => p.slice(pre.length)).join('; ');
const outCookies = (h) => { if (h['set-cookie']) h['set-cookie'] = [].concat(h['set-cookie']).map((c) => pre + c); return h; };
const forApp = (req) => { const h = { ...req.headers }; const c = inCookies(h.cookie); if (c) h.cookie = c; else delete h.cookie; return h; };
const proxy = http.createServer((req, res) => {
  if (!loopback(req)) { res.writeHead(403); return res.end('bad host'); }
  const u = new URL(req.url, 'http://x');
  // The review server calls this once the review is submitted. The custom header needs a CORS preflight,
  // which this proxy never answers, so no other page in the browser can send it.
  if (u.pathname === '/__review/stop' && req.method === 'POST' && req.headers['x-review-stop'] === '1') {
    res.writeHead(204);
    res.end();
    return setTimeout(() => process.kill(process.pid, 'SIGTERM'), 50);
  }
  if (u.pathname === '/__review/login') {
    if (!sessions.size && !signInFailed) return waiting(res);
    let next = (u.searchParams.get('next') || '/').replace(/^(?!\/)/, '/');
    if (/^\/[\/\\]/.test(next)) next = '/'; // //host and /\host leave the app
    const cookie = sessions.get(u.searchParams.get('as')) || sessions.values().next().value;
    res.writeHead(302, { Location: next, ...(cookie ? { 'Set-Cookie': `${pre}${cookie}; Path=/; HttpOnly; SameSite=Lax` } : {}) });
    return res.end();
  }
  // Uncompressed, so HTML can be edited on the way through.
  const headers = forApp(req);
  delete headers['accept-encoding'];
  const up = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers }, (r) => {
    const h = outCookies(unframe(r.headers));
    if (!/^text\/html/.test(h['content-type'] || '')) { res.writeHead(r.statusCode, h); return r.pipe(res); }
    // Dark Reader restyles the framed app; its lock tag keeps the app looking as it ships.
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => {
      const html = Buffer.concat(chunks).toString('utf8').replace(/<head[^>]*>/i, (m) => `${m}<meta name="darkreader-lock">${bridge}`);
      delete h['content-length'];
      res.writeHead(r.statusCode, h);
      res.end(html);
    });
  });
  // Until Rails answers: a page that says what setup is doing and checks again every two seconds.
  up.on('error', () => waiting(res));
  req.pipe(up);
});
function waiting(res) {
  res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta http-equiv="refresh" content="2"><meta name="darkreader-lock"><body style="font:15px system-ui;color:#555;display:grid;place-items:center;height:90vh;margin:0"><div><b>Starting the app…</b><br>${status.replace(/[<&]/g, '')}</div>`);
}
// Websockets (Action Cable, Turbo streams) pass straight through.
proxy.on('upgrade', (req, socket, head) => {
  if (!loopback(req)) return socket.destroy();
  const up = net.connect(port, '127.0.0.1', () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(forApp(req)).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
    up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});
proxy.listen(port + 1, '127.0.0.1');

// 1. The reviewed code, apart from your working tree.
if (fs.existsSync(dir)) sh('git', ['-C', dir, 'checkout', '--quiet', '--detach', rev]);
else sh('git', ['worktree', 'add', '--quiet', '--detach', dir, rev], { cwd: root });
const secrets = ['config/master.key', '.env', '.env.development', '.env.local'];
const credDir = path.join(root, 'config/credentials');
if (fs.existsSync(credDir)) fs.readdirSync(credDir).filter((f) => f.endsWith('.key')).forEach((f) => secrets.push(`config/credentials/${f}`));
secrets.filter((f) => fs.existsSync(path.join(root, f))).forEach((f) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.copyFileSync(path.join(root, f), path.join(dir, f));
});
step('installing gems and packages');
shApp('bundle', ['install', '--quiet']);
if (fs.existsSync(path.join(dir, 'yarn.lock'))) shApp('yarn', ['install', '--frozen-lockfile', '--silent']);

// 2. A copy-on-write clone of the development database.
// The database name and the server it lives on, as Rails connects to it.
const cfg = JSON.parse(execFileSync(...inApp('bin/rails', ['runner', 'print ActiveRecord::Base.connection_db_config.configuration_hash.slice(:database, :host, :port, :username, :password).to_json']),
  { cwd: dir, encoding: 'utf8', env: { ...process.env, RAILS_ENV: 'development' } }).trim().split('\n').pop());
const source = cfg.database;
const pgEnv = { ...process.env, ...(cfg.host && { PGHOST: String(cfg.host) }), ...(cfg.port && { PGPORT: String(cfg.port) }),
  ...(cfg.username && { PGUSER: String(cfg.username) }), ...(cfg.password && { PGPASSWORD: String(cfg.password) }) };
// Bounded and always distinct from the source, so a long source name never truncates the suffix away.
const tag = require('crypto').createHash('sha1').update(name).digest('hex').slice(0, 8);
const clone = `${source.slice(0, 40)}_review_${tag}`;
if (clone === source) { console.error('app: clone name equals the source database; refusing'); process.exit(1); }
const q = (id) => `"${id.replace(/"/g, '""')}"`;
const psql = (...sql) => sh('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', ...sql.flatMap((s) => ['-c', s])], { env: pgEnv });
const dropClone = () => { try { psql(`DROP DATABASE IF EXISTS ${q(clone)} WITH (FORCE)`); } catch (e) { /* best effort */ } };
// Until the app starts, a failed or interrupted setup drops the clone; stop() takes over below.
let app = null;
const stop = (code = 0) => {
  step('stopping: the app, its database and the worktree');
  if (app) { try { process.kill(-app.pid, 'SIGTERM'); } catch (e) { /* gone */ } }
  dropClone();
  try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: root, stdio: 'ignore' }); } catch (e) { /* best effort */ }
  process.exit(code);
};
['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((s) => process.once(s, () => stop(0)));
process.on('uncaughtException', (e) => { console.error(`app: ${e.message}`); stop(1); });
psql(`DROP DATABASE IF EXISTS ${q(clone)} WITH (FORCE)`);
const exists = execFileSync('psql', ['-X', '-Atc', `SELECT 1 FROM pg_database WHERE datname = '${source.replace(/'/g, "''")}'`, 'postgres'], { encoding: 'utf8', env: pgEnv }).trim() === '1';
if (exists) {
  step(`cloning ${source} to ${clone}`);
  try {
    psql('SET file_copy_method = clone', `CREATE DATABASE ${q(clone)} TEMPLATE ${q(source)} STRATEGY = FILE_COPY`);
  } catch (e) {
    console.error(`app: could not clone ${source}. Postgres 18+ is needed, and nothing else may be connected to it (stop your dev server).`);
    stop(1);
  }
} else {
  // No development data on this server: start from the schema, and let the seed file supply the data.
  step(`${source} is not on this server; building ${clone} from the schema`);
}
const dbUrl = new URL('postgres://');
if (cfg.host) dbUrl.hostname = String(cfg.host);
if (cfg.port) dbUrl.port = String(cfg.port);
if (cfg.username) dbUrl.username = encodeURIComponent(cfg.username);
if (cfg.password) dbUrl.password = encodeURIComponent(cfg.password);
dbUrl.pathname = '/' + encodeURIComponent(clone);
const env = { ...process.env, RAILS_ENV: 'development', DATABASE_URL: dbUrl.href, PORT: String(port) };

// 3. The PR's migrations, then the review's own data.
shApp('bin/rails', [exists ? 'db:migrate' : 'db:prepare'], { env });
if (seed) { step(`seeding from ${seed}`); shApp('bin/rails', ['runner', path.resolve(seed)], { env }); }

// 5. A sign-in cookie per user, so the pane opens signed in. The project's own .feature-review/login.rb
// (or --login) knows how its app signs people in; without one, Rails 8 authentication is assumed. The
// script reads REVIEW_AS (comma-separated emails, maybe empty) and prints `email<TAB>cookie name<TAB>value` lines.
const RAILS8_LOGIN = `
emails = ENV.fetch('REVIEW_AS', '').split(',')
emails = [User.order(:id).first!.email_address] if emails.empty?
emails.each do |email|
  session = User.find_by!(email_address: email).sessions.create!(user_agent: 'feature-review', ip_address: '127.0.0.1')
  jar = ActionDispatch::Request.new(Rails.application.env_config.merge('HTTP_HOST' => '127.0.0.1')).cookie_jar
  jar.signed[:session_id] = session.id
  puts [email, 'session_id', jar[:session_id]].join("\\t")
end`;
const loginFile = opt('--login') || ['.feature-review/login.rb'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
try {
  const out = execFileSync(...inApp('bin/rails', ['runner', loginFile ? path.resolve(loginFile) : RAILS8_LOGIN]),
    { cwd: dir, env: { ...env, REVIEW_AS: as.join(',') }, encoding: 'utf8' });
  out.trim().split('\n').map((l) => l.split('\t')).filter((p) => p.length === 3)
    .forEach(([email, name, value]) => sessions.set(email, `${name}=${value}`));
  step(`signed in as ${[...sessions.keys()].join(', ')}${loginFile ? ` (${path.relative(root, path.resolve(loginFile))})` : ''}`);
} catch (e) {
  signInFailed = true;
  console.error(`app: could not make a sign-in cookie${loginFile ? '' : ' (not Rails 8 authentication? write .feature-review/login.rb)'}; sign in inside the pane`);
}

// 4. The app, and a proxy that lets the review page frame it.
app = spawn(...inApp('bin/dev', []), { cwd: dir, env, stdio: ['ignore', 'ignore', 'inherit'], detached: true });
// Stopping (Ctrl-C, or the review server once the review is submitted) leaves nothing behind: the app,
// its database clone and the worktree all go (stop, above).
app.on('exit', (code) => { console.error(`app: bin/dev exited (${code})`); app = null; stop(1); });



// Report the URL once Rails answers.
const ready = () => http.get({ host: '127.0.0.1', port, path: '/' }, (r) => {
  r.resume();
  console.log(`app: http://127.0.0.1:${port + 1}`);
}).on('error', () => setTimeout(ready, 1000));
ready();
