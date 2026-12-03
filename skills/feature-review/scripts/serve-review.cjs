#!/usr/bin/env node
/**
 * serve-review.cjs: serve a built review page on localhost so its buttons can
 * reach the disk and gh: "Save for agent" writes the review as Markdown + JSON
 * next to the page, and "Submit review" posts it to the PR.
 *
 * Usage:
 *   node serve-review.cjs tmp/review/ABC-123.html [--port 4823] [--keep-alive]
 *
 * --app-url <url>: the running app (review-app.cjs), which the Checks step opens
 * in a side pane for checks with an `open` path.
 *
 * GET /api/file?path=... returns a file's text at the reviewed commit, which
 * is how the page expands context around hunks. Only files in the page's own
 * diff, only at its head commit.
 *
 * Prints the URL, then one line per save or submit. Exits after a successful
 * submit unless --keep-alive, so an agent running it in the background is
 * notified when the review has gone out.
 *
 * Binds 127.0.0.1 only. Every API call must carry the token injected into the
 * served page, and the Host header must be the loopback address, which keeps
 * other pages in the browser (and DNS rebinding) from posting reviews.
 * The default port is fixed so the page keeps its origin, and with it the
 * viewed checkmarks and drafts held in localStorage, across runs.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { submitReview, saveReview } = require('./submit-review.cjs');
const { parseDiff } = require('./lib/diff-parse.cjs');
const { logDecisions } = require('./lib/decisions.cjs');
const events = require('./lib/events.cjs');

const PLACEHOLDER = '<script id="server-src" type="application/json">null</script>';
const island = (html, id) => {
  const m = html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`));
  return m ? JSON.parse(m[1]) : null;
};

// The yes/no answers feed decision-patterns.cjs. Logging must never get in the way of a review.
function logQuietly(review) {
  try { const n = logDecisions(review); if (n) console.log(`decisions: logged ${n}`); }
  catch (e) { console.error(`decisions: not logged (${e.message})`); }
}

// Tells review-app.cjs to stop its app, drop its database and remove its worktree. Never holds up the exit.
function stopApp(appUrl) {
  if (!appUrl) return Promise.resolve();
  return fetch(appUrl.replace(/\/$/, '') + '/__review/stop', { method: 'POST', headers: { 'X-Review-Stop': '1' }, signal: AbortSignal.timeout(3000) })
    .then(() => console.log('app: stopped'), (e) => console.error(`app: could not stop (${e.message})`));
}

function serve(htmlPath, { port = 4823, keepAlive = false, onListening = null, appUrl = null } = {}) {
  const token = crypto.randomBytes(16).toString('hex');
  const outDir = path.dirname(path.resolve(htmlPath));
  let bound = port;
  // The PR this page reviews, for FEATURE_REVIEW_EVENTS_DIR. Read once: events are best-effort.
  let pr = null;
  try { pr = (island(fs.readFileSync(htmlPath, 'utf8'), 'meta-src') || {}).pr; } catch (e) { /* no events then */ }
  let opened = false;
  if (pr && process.env.FEATURE_REVIEW_EVENTS_DIR) {
    process.once('exit', () => events.emit(pr, 'server_exit'));
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(128 + (sig === 'SIGINT' ? 2 : sig === 'SIGTERM' ? 15 : 1)));
  }

  const send = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 64 * 1024 * 1024) { reject(new Error('review too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${bound}` && host !== `localhost:${bound}`) return send(res, 403, { error: 'bad host' });
    const url = new URL(req.url, `http://${host}`);
    if (req.method === 'GET' && url.pathname === '/') {
      // Re-read each time so a rebuilt page (new reading guide) shows up on refresh, and rebuild the
      // shell from the skill's current page/ assets so an updated skill does too.
      const built = fs.readFileSync(htmlPath, 'utf8');
      let fresh = built;
      try { delete require.cache[require.resolve('./lib/page.cjs')]; fresh = require('./lib/page.cjs').fromBuilt(built); }
      catch (e) { console.error(`page: serving the built page as is (${e.message})`); }
      const html = fresh.replace(PLACEHOLDER,
        `<script id="server-src" type="application/json">${JSON.stringify({ token, appUrl })}</script>`);
      if (!opened) { opened = true; events.emit(pr, 'opened'); }
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (req.headers['x-review-token'] !== token) return send(res, 403, { error: 'bad token; reload the page' });
    if (req.method === 'GET' && url.pathname === '/api/file') {
      try {
        const html = fs.readFileSync(htmlPath, 'utf8');
        const meta = island(html, 'meta-src') || {};
        const file = url.searchParams.get('path');
        if (!meta.headRev) return send(res, 404, { error: 'this page was built without a commit, so there is no file to read' });
        if (!parseDiff(island(html, 'diff-src') || '').some((f) => f.name === file)) return send(res, 403, { error: 'not a file in this diff' });
        const text = execFileSync('git', ['show', `${meta.headRev}:${file}`],
          { cwd: meta.repoRoot || process.cwd(), encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
        return send(res, 200, text, 'text/plain; charset=utf-8');
      } catch (e) {
        return send(res, 400, { error: (e.stderr || e.message).toString().trim() });
      }
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    try {
      const review = JSON.parse(await readBody(req));
      const action = url.pathname.slice(5);
      if (action === 'save') {
        const saved = saveReview(review, outDir);
        console.log(`saved: ${saved.markdown}`);
        logQuietly(review);
        return send(res, 200, saved);
      }
      if (action === 'check') return send(res, 200, submitReview(review, { dryRun: true, outDir }));
      if (action === 'submit') {
        saveReview(review, outDir);
        const result = submitReview(review, { outDir });
        logQuietly(review);
        console.log(`submitted: ${result.url}`);
        events.emit(pr, 'submitted', { review_url: result.url, commit_id: result.payload ? result.payload.commit_id : review.commit_id || null });
        result.notes.forEach((n) => console.log(`note: ${n}`));
        send(res, 200, result);
        // The review is done: stop the app it was tried in (review-app.cjs), unless the page is kept up.
        if (!keepAlive) stopApp(appUrl).finally(() => setTimeout(() => process.exit(0), 300));
        return;
      }
      return send(res, 404, { error: 'unknown action' });
    } catch (e) {
      console.error(`error: ${e.message}`);
      return send(res, 400, { error: e.message });
    }
  });

  // One 'listening' handler for all attempts: a callback passed to each listen() call would stay
  // registered after EADDRINUSE and fire too, printing the URL once per port tried.
  server.once('listening', () => {
    bound = server.address().port;
    console.log(`serving http://127.0.0.1:${bound}/ (Ctrl-C to stop${keepAlive ? '' : '; exits after submit'})`);
    if (onListening) onListening(`http://127.0.0.1:${bound}/`);
  });
  const listen = (p, triesLeft) => {
    server.once('error', (e) => {
      if (e.code === 'EADDRINUSE' && triesLeft) listen(p + 1, triesLeft - 1);
      else { console.error(`error: ${e.message}`); process.exit(1); }
    });
    server.listen(p, '127.0.0.1');
  };
  listen(port, 10);
  return server;
}

module.exports = { serve };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const file = argv.find((a, i) => !a.startsWith('--') && !['--port', '--app-url'].includes(argv[i - 1]));
  if (!file || !fs.existsSync(file)) { console.error('usage: serve-review.cjs <page.html> [--port N] [--keep-alive]'); process.exit(2); }
  const i = argv.indexOf('--port');
  const a = argv.indexOf('--app-url');
  serve(file, { port: i === -1 ? 4823 : +argv[i + 1], keepAlive: argv.includes('--keep-alive'), appUrl: a === -1 ? null : argv[a + 1] });
}
