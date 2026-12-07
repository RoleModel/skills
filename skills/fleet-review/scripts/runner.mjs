#!/usr/bin/env node
// Fleet review runner: runs the review pipeline deterministically and serves a live view.
//
//   node runner.mjs preflight [--base <ref>]   check there is a diff to review; prints branch, base, size
//   node runner.mjs start [--base <ref>]       run the pipeline and serve the live view
//   node runner.mjs resume                    continue the latest incomplete run on the same diff
//   node runner.mjs wait [--timeout <sec>]     block until the latest run in this repo finishes, print the report
//   node runner.mjs status                     print the latest run's phase and URL
//
// Pipeline: core reviewers use Sonnet high; Opus selects conditional roles and their tiers;
// findings are traced to the commits and pull requests that introduced them; Sol validates,
// checks existing PR comments, and sorts out quick tidies and behavior notes, with Astra as needed;
// Sonnet dedupes into the final report.

import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

// ---- configuration --------------------------------------------------------------------------
const AGENTS = {
  triage: { provider: 'claude', model: 'claude-opus-5-5', effort: 'medium', label: 'Opus 5.5 · medium' },
  astra: { provider: 'codex', model: 'gpt-6-astra', effort: 'medium', label: 'Astra 6 · medium', sandbox: 'workspace-write' },
  sol: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'high', label: 'Sol 6.2 · high', sandbox: 'workspace-write' },
  final: { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', label: 'Sonnet 5.5 · medium' },
};
const REVIEWERS = {
  'terra-high': { provider: 'codex', model: 'gpt-6.1-terra', effort: 'high', label: 'Terra · high' },
  'sonnet-medium': { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium', label: 'Sonnet · medium' },
  'terra-xhigh': { provider: 'codex', model: 'gpt-6.1-terra', effort: 'xhigh', label: 'Terra · xhigh' },
  'sonnet-high': { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'high', label: 'Sonnet · high' },
};
const SONNET_HIGH_TIER = 'sonnet-high';
const CONDITIONAL_FALLBACK_TIER = 'sonnet-medium';
const MIN = 60_000;
const TIMEOUTS = { triage: 15 * MIN, role: 30 * MIN, validator: 45 * MIN, final: 15 * MIN };
const KEEP_ALIVE_MS = 120 * MIN; // keep the live view up this long after the run ends
const PORTS = Array.from({ length: 20 }, (_, i) => 4517 + i);
const ACTIVITY_CAP = 60;
const SEVERITY_ORDER = { high: 0, med: 1, low: 2 };
// Sol can settle a finding without a second opinion: drop it, keep it as a quick tidy, or keep it
// as a behavior note (the behavior changed without introducing a meaningful regression).
const SOL_ONLY_VERDICTS = ['low_risk', 'tidy', 'behavior_note'];
const EVIDENCE_EXTENSIONS = /\.(png|jpe?g|gif|webp|webm|mp4|mov)$/i;
const END_PHASES = ['done', 'partial', 'failed'];

// ---- small helpers --------------------------------------------------------------------------
function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function git(args, opts = {}) {
  const output = execFileSync('git', args, { cwd: opts.cwd || process.cwd(), encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return opts.keepWhitespace ? output.replace(/\n$/, '') : output.trim();
}

function gitOk(args) {
  try { git(args); return true; } catch { return false; }
}

function requireProviderClis() {
  const directories = (process.env.PATH ?? '').split(path.delimiter);
  const missing = ['claude', 'codex'].filter((cli) => !directories.some((dir) => {
    const candidate = path.join(dir, cli);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }));
  if (missing.length) throw new Error(`Missing required CLI on PATH: ${missing.join(', ')}. Fleet Review requires claude and codex.`);
}

function fill(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? String(vars[k]) : ''));
}

function checkpointKey(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function readPrompt(name) {
  return fs.readFileSync(path.join(SCRIPT_DIR, '..', 'templates', `${name}.md`), 'utf8');
}

function bySeverity(a, b) {
  return (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
}

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT' || k === 'CLAUDE_AGENT_SDK_VERSION') delete env[k];
  }
  return env;
}

// ---- repo / diff ----------------------------------------------------------------------------
function detectBase(explicit = arg('--base')) {
  if (explicit) {
    if (!gitOk(['rev-parse', '--verify', '--quiet', explicit])) throw new Error(`Base ref not found: ${explicit}`);
    return explicit;
  }
  try {
    const head = git(['rev-parse', '--abbrev-ref', 'origin/HEAD']);
    if (head && head !== 'origin/HEAD') return head;
  } catch {}
  for (const c of ['origin/main', 'origin/master', 'main', 'master']) {
    if (gitOk(['rev-parse', '--verify', '--quiet', c])) return c;
  }
  throw new Error('Could not find a base branch. Pass --base <ref>.');
}

function collectDiff(baseRef) {
  const repo = git(['rev-parse', '--show-toplevel']);
  const gitDir = git(['rev-parse', '--absolute-git-dir']);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = git(['rev-parse', 'HEAD']);
  const base = detectBase(baseRef);
  const mergeBase = git(['merge-base', 'HEAD', base]);
  let patch = git(['diff', '--no-color', '--no-ext-diff', mergeBase], { cwd: repo, keepWhitespace: true });
  const untracked = git(['ls-files', '--others', '--exclude-standard'], { cwd: repo }).split('\n').filter(Boolean);
  for (const file of untracked.slice(0, 300)) {
    try {
      if (fs.statSync(path.join(repo, file)).size > 1024 * 1024) continue;
      git(['diff', '--no-color', '--no-index', '--', '/dev/null', file], { cwd: repo });
    } catch (e) {
      if (e.stdout) patch += (patch ? '\n' : '') + String(e.stdout).replace(/\n$/, '');
    }
  }
  const files = new Set();
  let insertions = 0;
  let deletions = 0;
  for (const line of patch.split('\n')) {
    const m = line.match(/^diff --git a\/(.+?) b\//);
    if (m) files.add(m[1]);
    else if (line.startsWith('+') && !line.startsWith('+++')) insertions++;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
  }
  return { repo, gitDir, branch, head, base, mergeBase, patch, files: files.size, insertions, deletions, untracked: untracked.length };
}

function gh(args) {
  return execFileSync('gh', args, { cwd: state.run.repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
}

// ---- where each finding came from ------------------------------------------------------------
function parseLocations(location) {
  const out = [];
  for (const m of String(location || '').matchAll(/([\w@./[\]-]+):(\d+)/g)) out.push({ file: m[1], line: Number(m[2]) });
  return out;
}

function makeAttributor() {
  const { repo, mergeBase } = state.run;
  let nameWithOwner = null;
  let ghError = null;
  try { nameWithOwner = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']); } catch (e) { ghError = (e.stderr || e.message || '').toString().trim().split('\n')[0]; }
  const commits = new Map();

  // Ask GitHub first: local remote-tracking refs go stale whenever a stack is restacked.
  const baseContains = (ref, sha) => {
    try {
      const status = gh(['api', `repos/${nameWithOwner}/compare/${encodeURIComponent(ref)}...${sha}`, '--jq', '.status']);
      return status === 'behind' || status === 'identical';
    } catch {}
    for (const candidate of [`origin/${ref}`, ref]) {
      if (gitOk(['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`])) return gitOk(['merge-base', '--is-ancestor', sha, candidate]);
    }
    return false;
  };

  const commitInfo = (sha) => {
    if (commits.has(sha)) return commits.get(sha);
    const info = { sha, subject: '', preexisting: false, uncommitted: /^0+$/.test(sha), pr: null };
    if (!info.uncommitted) {
      try { info.subject = git(['log', '-1', '--format=%s', sha], { cwd: repo }); } catch {}
      info.preexisting = gitOk(['merge-base', '--is-ancestor', sha, mergeBase]);
      if (!info.preexisting && nameWithOwner) {
        try {
          // GitHub lists every PR whose branch contains the commit, so in a stack every layer above
          // matches too. The PR that introduced it is the one whose base doesn't contain it.
          const prs = JSON.parse(gh(['api', `repos/${nameWithOwner}/commits/${sha}/pulls`]));
          const open = prs.filter((p) => p.state === 'open');
          const pick = open.find((p) => !baseContains(p.base.ref, sha))
            || prs.filter((p) => p.merged_at).sort((a, b) => a.number - b.number)[0]
            || open.sort((a, b) => a.number - b.number)[0];
          if (pick) info.pr = { number: pick.number, title: pick.title, url: pick.html_url };
        } catch {}
      }
    }
    commits.set(sha, info);
    return info;
  };

  const attribute = (finding) => {
    const seen = new Map();
    for (const { file, line } of parseLocations(finding.location)) {
      try {
        const out = git(['blame', '--porcelain', '-L', `${line},${line}`, '--', file], { cwd: repo });
        const sha = out.split('\n')[0].split(' ')[0];
        if (sha && !seen.has(sha)) seen.set(sha, commitInfo(sha));
      } catch {}
    }
    return [...seen.values()];
  };

  return { attribute, nameWithOwner, ghError };
}

function originLabel(origin = []) {
  if (!origin.length) return '';
  const parts = [];
  for (const o of origin) {
    let label;
    if (o.uncommitted) label = 'uncommitted changes';
    else if (o.pr) label = `#${o.pr.number}`;
    else label = `${o.sha.slice(0, 10)} "${o.subject}"`;
    if (o.preexisting) label = `pre-existing (${o.sha.slice(0, 10)})`;
    if (!parts.includes(label)) parts.push(label);
  }
  return parts.join(', ');
}

// ---- comments already on the PRs being reviewed ----------------------------------------------
const PR_COMMENTS_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
  reviewThreads(first:100){nodes{isResolved comments(first:20){nodes{author{login __typename} body path line originalLine url}}}}
  reviews(first:100){nodes{author{login __typename} body url state}}
  comments(first:100){nodes{author{login __typename} body url}}}}}`;

function collectPrComments(attributor, prNumbers) {
  if (!attributor.nameWithOwner) return { comments: [], note: `Couldn't load PR comments (${attributor.ghError || 'no GitHub repo found'}).` };
  try {
    const current = gh(['pr', 'view', '--json', 'number', '--jq', '.number']);
    if (current) prNumbers.add(Number(current));
  } catch {}
  if (!prNumbers.size) return { comments: [], note: 'No pull requests found for this diff, so no existing comments were checked.' };
  const [owner, name] = attributor.nameWithOwner.split('/');
  const clip = (s) => (s.length > 1500 ? s.slice(0, 1497) + '…' : s);
  const commentDetails = (c) => ({
    author: c.author?.login ?? null,
    automated: c.author?.__typename === 'Bot' || /\[bot\]$/.test(c.author?.login ?? ''),
    url: c.url,
    body: clip(c.body),
  });
  const comments = [];
  const failed = [];
  for (const number of [...prNumbers].sort((a, b) => a - b).slice(0, 30)) {
    try {
      const pr = JSON.parse(gh(['api', 'graphql', '-f', `query=${PR_COMMENTS_QUERY}`, '-F', `owner=${owner}`, '-F', `name=${name}`, '-F', `number=${number}`])).data.repository.pullRequest;
      for (const t of pr.reviewThreads.nodes) {
        t.comments.nodes.forEach((c, i) => {
          if (!c.body.trim()) return;
          comments.push({ pr: number, kind: i ? 'thread reply' : 'review thread', resolved: t.isResolved, path: c.path, line: c.line ?? c.originalLine, ...commentDetails(c) });
        });
      }
      for (const r of pr.reviews.nodes) if (r.body.trim()) comments.push({ pr: number, kind: 'review', ...commentDetails(r) });
      for (const c of pr.comments.nodes) if (c.body.trim()) comments.push({ pr: number, kind: 'comment', ...commentDetails(c) });
    } catch { failed.push(`#${number}`); }
  }
  const prs = [...prNumbers].sort((a, b) => a - b).map((n) => `#${n}`).join(', ');
  const note = `${comments.length} existing comment${comments.length === 1 ? '' : 's'} from ${prs}${failed.length ? ` (couldn't load ${failed.join(', ')})` : ''}.`;
  return { comments, note };
}

function latestPointer(gitDir) {
  return path.join(gitDir, 'fleet-review', 'latest');
}

function readLatestState() {
  const gitDir = git(['rev-parse', '--absolute-git-dir']);
  const ptr = latestPointer(gitDir);
  if (!fs.existsSync(ptr)) return null;
  let dir = fs.readFileSync(ptr, 'utf8').trim();
  // A resume claims its predecessor before publishing latest. Follow the claim if it was interrupted.
  for (let claim = path.join(dir, 'resumed-to'); fs.existsSync(claim); claim = path.join(dir, 'resumed-to')) {
    dir = fs.readFileSync(claim, 'utf8').trim();
  }
  return readSavedState(dir);
}

function readSavedState(dir) {
  const file = path.join(dir, 'state.json');
  if (!fs.existsSync(file)) return null;
  return { runDir: dir, state: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

// ---- schemas (strict, so both providers accept them) ----------------------------------------
const SEVERITY = { type: 'string', enum: ['high', 'med', 'low'] };

const CONDITIONAL_TIERS = Object.keys(REVIEWERS);

function triageSchema(conditionalIds) {
  return {
    type: 'object', additionalProperties: false, required: ['conditional'],
    properties: {
      conditional: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['role', 'applies', 'tier', 'reason'],
          properties: {
            role: { type: 'string', enum: conditionalIds }, applies: { type: 'boolean' },
            tier: { type: 'string', enum: CONDITIONAL_TIERS }, reason: { type: 'string' },
          },
        },
      },
    },
  };
}

const FINDINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['location', 'title', 'problem', 'impact', 'severity', 'evidence'],
        properties: {
          location: { type: 'string', description: 'file:line' },
          title: { type: 'string', description: 'One-line summary' },
          problem: { type: 'string', description: "What's wrong" },
          impact: { type: 'string', description: 'Why it matters' },
          severity: SEVERITY,
          evidence: { type: 'string', description: 'Evidence or a repro idea' },
        },
      },
    },
  },
};

function validatorSchema(ids, primary) {
  const verdicts = ['confirmed', 'rejected', 'unverifiable'];
  if (primary) verdicts.push(...SOL_ONLY_VERDICTS);
  const primaryFields = primary
    ? {
      second_opinion: { type: 'boolean', description: 'Request an independent check of these finding IDs' },
      already_raised: { type: 'string', description: 'URL of an existing PR comment that already raises this issue, or an empty string' },
    }
    : {};
  return {
    type: 'object', additionalProperties: false, required: ['results'],
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false,
          required: ['finding_ids', 'verdict', 'reason', 'title', 'severity', 'location', 'evidence_files', ...Object.keys(primaryFields)],
          properties: {
            finding_ids: { type: 'array', items: { type: 'string', enum: ids } },
            verdict: { type: 'string', enum: verdicts },
            reason: { type: 'string', description: 'Evidence and reasoning for the verdict' },
            title: { type: 'string' },
            severity: SEVERITY,
            location: { type: 'string' },
            evidence_files: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of screenshots or videos that show the problem; empty when none' },
            ...primaryFields,
          },
        },
      },
    },
  };
}

function finalSchema(ids) {
  const item = {
    type: 'object', additionalProperties: false,
    required: ['title', 'severity', 'location', 'summary', 'finding_ids', 'astra', 'sol'],
    properties: {
      title: { type: 'string' },
      severity: SEVERITY,
      location: { type: 'string' },
      summary: { type: 'string', description: "What's wrong and why it matters" },
      finding_ids: { type: 'array', items: { type: 'string', enum: ids } },
      astra: { type: 'string', description: "Astra's verdict and reasoning, one line" },
      sol: { type: 'string', description: "Sol's verdict and reasoning, one line" },
    },
  };
  return {
    type: 'object', additionalProperties: false,
    required: ['confirmed_both', 'confirmed_one', 'disagreements', 'dropped'],
    properties: {
      confirmed_both: { type: 'array', items: item },
      confirmed_one: { type: 'array', items: item },
      disagreements: { type: 'array', items: item },
      dropped: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['title', 'finding_ids', 'reason'],
          properties: { title: { type: 'string' }, finding_ids: { type: 'array', items: { type: 'string', enum: ids } }, reason: { type: 'string' } },
        },
      },
    },
  };
}

// ---- state + live server --------------------------------------------------------------------
let state;
let runDir;
let saveTimer = null;
const clients = new Set();

function save(now = false) {
  const write = () => {
    saveTimer = null;
    state.updatedAt = Date.now();
    const json = JSON.stringify(state);
    fs.writeFileSync(path.join(runDir, 'state.json.tmp'), json);
    fs.renameSync(path.join(runDir, 'state.json.tmp'), path.join(runDir, 'state.json'));
    for (const res of clients) res.write(`data: ${json}\n\n`);
  };
  if (now) { if (saveTimer) clearTimeout(saveTimer); write(); return; }
  if (!saveTimer) saveTimer = setTimeout(write, 150);
}

function startServer() {
  const uiPath = path.join(SCRIPT_DIR, 'ui.html');
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    const host = (req.headers.host || '').toLowerCase();
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const url = (req.url || '/').split('?')[0];
    if (url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(uiPath));
    } else if (url === '/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(state));
    } else if (url === '/evidence') {
      const evidenceRoot = path.join(runDir, 'evidence') + path.sep;
      const file = path.resolve(new URL(req.url, 'http://x').searchParams.get('path') || '');
      if (!file.startsWith(evidenceRoot) || !EVIDENCE_EXTENSIONS.test(file) || !fs.existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime' }[ext];
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    } else if (url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else {
      res.writeHead(404); res.end('Not found');
    }
  });
  setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15_000).unref();
  return new Promise((resolve, reject) => {
    let i = 0;
    const onError = (error) => {
      if (error.code !== 'EADDRINUSE') return reject(error);
      i++;
      if (i === PORTS.length) return reject(new Error('No free port for the live view'));
      server.listen(PORTS[i], '127.0.0.1');
    };
    server.on('error', onError);
    server.once('listening', () => {
      server.off('error', onError);
      resolve(server.address().port);
    });
    server.listen(PORTS[i], '127.0.0.1');
  });
}

// ---- running agents -------------------------------------------------------------------------
const children = new Set();
const quotaErrors = new Map();
const QUOTA_ERROR = /out of credits|hit your (?:\w+ )?limit|weekly usage limit|usage limit reached/i;

function activity(node, text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return;
  node.activity.push({ t: Date.now(), text: t.length > 240 ? t.slice(0, 237) + '…' : t });
  if (node.activity.length > ACTIVITY_CAP) node.activity.splice(0, node.activity.length - ACTIVITY_CAP);
  save();
}

function describeTool(name, input = {}) {
  const rel = (p) => (p && state ? String(p).replace(state.run.repo + '/', '') : p);
  switch (name) {
    case 'Read': return `Read ${rel(input.file_path)}`;
    case 'Grep': return `Grep "${input.pattern}"${input.path ? ` in ${rel(input.path)}` : ''}`;
    case 'Glob': return `Glob ${input.pattern}`;
    case 'Bash': return `$ ${input.command}`;
    case 'StructuredOutput': return 'Reporting results';
    default: return name;
  }
}

function runAgent(node, cfg, prompt, schema, { timeout, addDirs = [] }) {
  if (quotaErrors.has(cfg.provider)) {
    node.status = 'failed';
    node.error = quotaErrors.get(cfg.provider);
    return Promise.resolve({ ok: false, output: null, error: node.error });
  }
  return new Promise((resolve) => {
    node.status = 'running';
    node.startedAt = Date.now();
    save();
    const cwd = state.run.repo;
    const tag = node.id;
    let args;
    let cmd;
    let lastFile = null;
    if (cfg.provider === 'claude') {
      cmd = 'claude';
      args = ['-p', '--model', cfg.model, '--output-format', 'stream-json', '--verbose',
        '--json-schema', JSON.stringify(schema), '--permission-mode', 'dontAsk',
        '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash',
        '--disallowedTools', 'Edit', 'Write', 'NotebookEdit', 'Task', 'Agent',
        '--strict-mcp-config', '--no-session-persistence'];
      if (cfg.effort) args.push('--effort', cfg.effort);
      for (const d of addDirs) args.push('--add-dir', d);
    } else {
      cmd = 'codex';
      const schemaFile = path.join(runDir, 'agents', `${tag}.schema.json`);
      lastFile = path.join(runDir, 'agents', `${tag}.out.json`);
      fs.writeFileSync(schemaFile, JSON.stringify(schema));
      args = ['exec', '-m', cfg.model, '-s', cfg.sandbox || 'read-only', '--json', '--skip-git-repo-check',
        '--output-schema', schemaFile, '-o', lastFile, '-C', cwd];
      if (cfg.effort) args.push('-c', `model_reasoning_effort="${cfg.effort}"`);
      // Validators may need a local app server and a headless browser to capture evidence.
      if (cfg.sandbox === 'workspace-write') args.push('-c', 'sandbox_workspace_write.network_access=true');
      for (const d of addDirs) args.push('--add-dir', d);
      args.push('-');
    }
    fs.writeFileSync(path.join(runDir, 'agents', `${tag}.prompt.md`), prompt);
    const log = fs.createWriteStream(path.join(runDir, 'agents', `${tag}.jsonl`));
    const child = spawn(cmd, args, { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(child);
    let output = null;
    let error = null;
    let stderr = '';
    let buf = '';
    let finished = false;

    const handle = (line) => {
      let ev;
      try { ev = JSON.parse(line); } catch { return; }
      if (cfg.provider === 'claude') {
        if (ev.type === 'assistant' && ev.message?.content) {
          for (const c of ev.message.content) {
            if (c.type === 'tool_use') activity(node, describeTool(c.name, c.input));
            else if (c.type === 'text' && c.text?.trim()) activity(node, c.text);
          }
        } else if (ev.type === 'result') {
          if (ev.structured_output) output = ev.structured_output;
          else if (ev.is_error) error = String(ev.result || ev.subtype || 'Agent error');
          else { try { output = JSON.parse(ev.result); } catch { error = 'No structured output returned'; } }
        }
      } else {
        const item = ev.item;
        if (ev.type === 'item.started' && item?.type === 'command_execution') {
          activity(node, '$ ' + String(item.command).replace(/^\/bin\/(?:ba|z)?sh -lc '?(.*?)'?$/, '$1'));
        } else if (ev.type === 'item.completed' && item?.type === 'agent_message') {
          if (!/^\s*[{[]/.test(item.text || '')) activity(node, item.text);
        } else if (ev.type === 'item.completed' && item?.type === 'file_change') {
          activity(node, 'Changed files: ' + (item.changes || []).map((c) => c.path).join(', '));
        } else if (ev.type === 'turn.failed' || ev.type === 'error') {
          error = ev.error?.message || ev.message || 'Agent error';
        }
      }
    };

    child.stdout.on('data', (d) => {
      log.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) > -1) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);

    const timer = setTimeout(() => {
      error = `Timed out after ${Math.round(timeout / MIN)} min`;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, timeout);

    const done = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      children.delete(child);
      if (buf.trim()) handle(buf);
      log.end();
      if (cfg.provider === 'codex' && !output && lastFile && fs.existsSync(lastFile)) {
        try { output = JSON.parse(fs.readFileSync(lastFile, 'utf8')); } catch { error = error || 'Could not parse the agent output'; }
      }
      if (!output && !error) error = `Exited with code ${code}. ${stderr.trim().split('\n').slice(-3).join(' ')}`.trim();
      if (!output && QUOTA_ERROR.test(error)) quotaErrors.set(cfg.provider, error);
      node.finishedAt = Date.now();
      node.status = output ? 'done' : 'failed';
      if (!output) node.error = error;
      save();
      resolve({ ok: !!output, output, error });
    };
    child.on('close', done);
    child.on('error', (e) => { error = e.message; done(-1); });
  });
}

// ---- pipeline -------------------------------------------------------------------------------
function makeNode(id, kind, name, cfg, extra = {}) {
  return { id, kind, name, model: cfg ? cfg.label : null, status: 'pending', startedAt: null, finishedAt: null, activity: [], error: null, ...extra };
}

function baseVars() {
  const r = state.run;
  return { diffPath: path.join(runDir, 'diff.patch'), branch: r.branch, base: r.base, mergeBase: r.mergeBase.slice(0, 12) };
}

// A missing triage decision defaults to running the role at the fallback tier.
async function runTriage(roles) {
  const node = state.nodes.triage;
  const out = {};
  for (const r of roles.core) {
    out[r.id] = {
      applies: true, tier: SONNET_HIGH_TIER, reviewer: REVIEWERS[SONNET_HIGH_TIER].label,
      reason: 'Fixed assignment for core roles.',
    };
  }
  node.decisions = out;
  if (!roles.conditional.length) {
    node.status = 'skipped';
    node.summary = 'No conditional roles';
    save();
    return out;
  }

  const list = (rs) => rs.map((r) => `- \`${r.id}\` **${r.name}**: ${r.brief}`).join('\n');
  const prompt = fill(readPrompt('triage'), { ...baseVars(), coreRoles: list(roles.core), conditionalRoles: list(roles.conditional) });
  const schema = triageSchema(roles.conditional.map((r) => r.id));
  const res = await runAgent(node, AGENTS.triage, prompt, schema, { timeout: TIMEOUTS.triage, addDirs: [runDir] });
  const picked = {};
  if (res.ok) {
    for (const v of res.output.conditional || []) {
      if (CONDITIONAL_TIERS.includes(v.tier)) picked[v.role] = { applies: !!v.applies, tier: v.tier, reason: v.reason };
    }
  }
  const fallback = res.ok ? 'Triage returned no decision for this role' : 'Triage failed';
  for (const r of roles.conditional) {
    const decision = picked[r.id] || { applies: true, tier: CONDITIONAL_FALLBACK_TIER, reason: fallback, fallback: true };
    out[r.id] = { ...decision, reviewer: REVIEWERS[decision.tier].label };
  }
  const applies = roles.conditional.filter((r) => out[r.id].applies).length;
  node.summary = res.ok ? `${applies} of ${roles.conditional.length} apply` : 'failed: all roles kept';
  save();
  return out;
}

async function runRole(role, roles, tier) {
  const node = state.nodes[role.id];
  const reviewer = REVIEWERS[tier];
  node.effort = reviewer.effort;
  node.model = reviewer.label;
  let roleList = '';
  if (role.needsRoleList) {
    const all = [...roles.core, ...roles.conditional].filter((r) => r.id !== role.id);
    roleList = '\nThe other roles, so you know what they already cover:\n' + all.map((r) => `- **${r.name}**: ${r.brief}`).join('\n') + '\n';
  }
  const prompt = fill(readPrompt('role'), { ...baseVars(), roleName: role.name, roleBrief: role.brief, roleList });
  const res = await runAgent(node, reviewer, prompt, FINDINGS_SCHEMA, { timeout: TIMEOUTS.role, addDirs: [runDir] });
  node.findings = res.ok ? (res.output.findings || []).slice().sort(bySeverity) : [];
  save(true);
}

async function runValidator(id, findings, prComments, checkpoints) {
  const node = state.nodes[id];
  const primary = id === 'sol';
  const scratchDir = path.join(os.tmpdir(), 'fleet-review', state.run.id, id);
  const evidenceDir = path.join(runDir, 'evidence', id);
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.mkdirSync(evidenceDir, { recursive: true });
  const validationFocus = primary
    ? fill(readPrompt('sol-risk'), { prCommentsNote: prComments.note, prCommentsPath: prComments.path }).trim()
    : 'You are giving an independent second opinion on the findings below. Review only these finding IDs.';
  const prompt = fill(readPrompt('validator'), {
    ...baseVars(), scratchDir, evidenceDir, validationFocus, findingsJson: JSON.stringify(findings),
  });
  const inputKey = checkpointKey([AGENTS[id], prompt.replaceAll(scratchDir, '{{scratchDir}}').replaceAll(runDir, '{{runDir}}'),
    primary ? prComments.comments : null]);
  const saved = checkpoints(id).find((old) => old.inputKey === inputKey);
  if (saved) {
    Object.assign(node, saved);
  } else {
    const res = await runAgent(node, AGENTS[id], prompt, validatorSchema(findings.map((f) => f.id), primary), {
      timeout: TIMEOUTS.validator, addDirs: [scratchDir, evidenceDir],
    });
    node.results = res.ok ? (res.output.results || []).slice().sort(bySeverity) : [];
  }
  node.inputKey = inputKey;
  for (const r of node.results) r.evidence_files = keepEvidence(r, evidenceDir);
  const verdicts = findingVerdicts(node.results);
  node.verdicts = verdicts;
  node.counts = { confirmed: 0, rejected: 0, unverifiable: 0, low_risk: 0, tidy: 0, behavior_note: 0 };
  for (const v of Object.values(verdicts)) node.counts[v] = (node.counts[v] || 0) + 1;
  save(true);
  return node.status === 'done' ? node.results : null;
}

// Keep evidence that exists, copying anything outside the run's evidence folder into it so it
// outlives the scratch directory.
function keepEvidence(result, evidenceDir) {
  const kept = [];
  for (const raw of result.evidence_files || []) {
    const file = path.resolve(state.run.repo, String(raw));
    if (!EVIDENCE_EXTENSIONS.test(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    if (file.startsWith(evidenceDir + path.sep)) { kept.push(file); continue; }
    const dest = path.join(evidenceDir, result.finding_ids.join('-'), path.basename(file));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    kept.push(dest);
  }
  return kept;
}

function findingVerdicts(results) {
  return Object.fromEntries(results.flatMap((r) => r.finding_ids.map((id) => [id, r.verdict])));
}

// Keep verdicts available if the final deduplication step fails.
function fallbackBuckets(findings, secondOpinionIds, va = {}, vs = {}) {
  const out = { confirmed_both: [], confirmed_one: [], disagreements: [], dropped: [] };
  for (const f of findings) {
    const a = va[f.id] || (secondOpinionIds.has(f.id) ? 'no verdict' : 'not requested');
    const s = vs[f.id] || 'no verdict';
    const item = { title: f.title, severity: f.severity, location: f.location, summary: `${f.problem} ${f.impact}`.trim(), finding_ids: [f.id], astra: a, sol: s };
    const conf = [a, s].filter((v) => v === 'confirmed').length;
    if (conf === 2) out.confirmed_both.push(item);
    else if (conf === 1 && [a, s].includes('rejected')) out.disagreements.push(item);
    else if (conf === 1) out.confirmed_one.push(item);
    else out.dropped.push({ title: f.title, finding_ids: [f.id], reason: `Astra: ${a}, Sol: ${s}` });
  }
  return out;
}

function emptyFinal() {
  return { confirmed_both: [], confirmed_one: [], disagreements: [], behavior_notes: [], tidy: [], already_raised: [], dropped: [] };
}

// Origins and evidence follow finding ids, so they survive deduplication.
function decorate(item) {
  const ids = item.finding_ids || [];
  const origin = new Map();
  for (const f of state.findings) if (ids.includes(f.id)) for (const o of f.origin || []) origin.set(o.sha, o);
  const evidence = new Set(item.evidence_files || []);
  for (const id of ['sol', 'astra']) {
    for (const r of state.nodes[id].results || []) if (r.finding_ids.some((x) => ids.includes(x))) for (const e of r.evidence_files || []) evidence.add(e);
  }
  return { ...item, origin: [...origin.values()], evidence_files: [...evidence] };
}

function settledItem(r) {
  return { title: r.title, severity: r.severity, location: r.location, summary: r.reason, finding_ids: r.finding_ids, url: r.already_raised || '', sol: r.verdict, evidence_files: r.evidence_files || [] };
}

// Every reviewer finding gets exactly one line saying where it ended up.
function accountFor(final) {
  const buckets = [
    ['confirmed_both', 'Confirmed by both'], ['confirmed_one', 'Confirmed by one'], ['disagreements', 'Disagreement'],
    ['behavior_notes', 'Behavior note (not a regression)'], ['tidy', 'Quick tidy'], ['already_raised', 'Already raised on GitHub'], ['dropped', 'Dropped'],
  ];
  return state.findings.map((f) => {
    for (const [key, label] of buckets) {
      const item = (final[key] || []).find((it) => (it.finding_ids || []).includes(f.id));
      if (!item) continue;
      const others = item.finding_ids.filter((x) => x !== f.id);
      const detail = ['dropped', 'behavior_notes', 'tidy'].includes(key) ? item.reason || item.summary || '' : key === 'already_raised' ? item.url : '';
      return { id: f.id, role: f.role, title: f.title, origin: originLabel(f.origin), status: label, merged: others, detail };
    }
    return { id: f.id, role: f.role, title: f.title, origin: originLabel(f.origin), status: 'No verdict returned', merged: [], detail: '' };
  });
}

function renderReport(final, note = '') {
  const r = state.run;
  const lines = [`## Fleet review: \`${r.branch}\` vs \`${r.base}\``, ''];
  if (note) lines.push(`> ${note}`, '');
  const evidence = (it) => {
    for (const file of it.evidence_files || []) lines.push(`   ![${(it.finding_ids || []).join(', ')} ${path.basename(file, path.extname(file))}](${file})`);
  };
  const section = (title, items, { withBoth = false, tag = null, hideEmpty = false } = {}) => {
    if (hideEmpty && !items.length) return;
    lines.push(`### ${title} (${items.length})`, '');
    if (!items.length) { lines.push('None.', ''); return; }
    items.slice().sort(bySeverity).forEach((it, i) => {
      const t = tag || it.severity.toUpperCase();
      const where = originLabel(it.origin);
      lines.push(`${i + 1}. **[${t}] ${it.title}** \`${it.location}\`${where ? ` · introduced in ${where}` : ''}`);
      lines.push(`   ${it.summary}`);
      if (it.url) lines.push(`   - Already raised: ${it.url} (Sol: ${it.sol})`);
      if (withBoth) lines.push(`   - Astra: ${it.astra}`, `   - Sol: ${it.sol}`);
      evidence(it);
    });
    lines.push('');
  };
  section('Confirmed by both', final.confirmed_both);
  section('Confirmed by one', final.confirmed_one, { withBoth: true });
  section('Disagreements', final.disagreements, { withBoth: true });
  section('Behavior notes: changed, but not regressions', final.behavior_notes, { tag: 'NOTE', hideEmpty: true });
  section('Quick tidies', final.tidy, { tag: 'TIDY', hideEmpty: true });
  section('Already raised on GitHub', final.already_raised, { tag: 'RAISED', hideEmpty: true });
  const accounting = accountFor(final);
  state.accounting = accounting;
  if (accounting.length) {
    lines.push(`### Every finding (${accounting.length})`, '');
    for (const a of accounting) {
      const bits = [a.role, a.origin].filter(Boolean).join(' · ');
      const merged = a.merged.length ? ` (merged with ${a.merged.join(', ')})` : '';
      const detail = a.detail ? `: ${a.detail.length > 220 ? a.detail.slice(0, 217) + '…' : a.detail}` : '';
      lines.push(`- **${a.id}** ${a.title} · ${bits}. **${a.status}**${merged}${detail}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function finish(report, phase = 'done') {
  if (phase === 'done' && Object.values(state.nodes).some((node) => node.status === 'failed')) {
    phase = 'partial';
    report = report.replace('\n\n', '\n\n> Partial review. Use `resume` after the failed stages are available again.\n\n');
  }
  state.report = report;
  state.run.phase = phase;
  state.run.finishedAt = Date.now();
  fs.writeFileSync(path.join(runDir, 'report.md'), report + '\n');
  save(true);
}

async function pipeline(roles, previous) {
  const history = [];
  for (let saved = previous; saved; ) {
    history.push(saved.state.nodes);
    const dir = saved.state.run.resumedFrom;
    saved = dir ? readSavedState(dir) : null;
  }
  const checkpoints = (id) => history.map((nodes) => nodes[id]).filter((node) => node?.status === 'done');
  state.run.phase = 'triage';
  save();
  const savedTriage = checkpoints('triage').find((node) => [...roles.core, ...roles.conditional].every((r) => node.decisions?.[r.id]));
  const decisions = savedTriage ? savedTriage.decisions : await runTriage(roles);
  if (savedTriage) state.nodes.triage = savedTriage;
  const selected = [];
  for (const r of [...roles.core, ...roles.conditional]) {
    const node = state.nodes[r.id];
    const d = decisions[r.id];
    node.triage = d;
    if (d.applies) selected.push(r);
    else { node.status = 'skipped'; node.reason = `Triage: ${d.reason}`; }
  }
  state.run.roster = { core: roles.core.length, conditional: selected.length - roles.core.length, total: roles.core.length + roles.conditional.length };
  state.run.phase = 'review';
  const missing = selected.filter((r) => {
    const old = checkpoints(r.id).find((node) => node.triage?.tier === decisions[r.id].tier && Array.isArray(node.findings));
    if (!old) return true;
    state.nodes[r.id] = { ...old, triage: decisions[r.id] };
    return false;
  });
  save(true);
  await Promise.all(missing.map((r) => runRole(r, roles, decisions[r.id].tier)));

  const findings = [];
  const attributor = makeAttributor();
  const prNumbers = new Set();
  for (const r of [...roles.core, ...roles.conditional]) {
    for (const f of state.nodes[r.id].findings || []) {
      f.id = `F${findings.length + 1}`;
      f.origin = attributor.attribute(f);
      for (const o of f.origin) if (o.pr) prNumbers.add(o.pr.number);
      findings.push({ id: f.id, role: r.name, ...f });
    }
  }
  state.findings = findings;
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify(findings, null, 2));
  const failedRoles = [...roles.core, ...roles.conditional].filter((r) => state.nodes[r.id].status === 'failed').map((r) => r.name);
  const roleNote = [
    state.nodes.triage.status === 'failed' ? 'Triage failed. Conditional roles used fallback assignments.' : '',
    failedRoles.length ? `These reviewers failed and are missing from this report: ${failedRoles.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  save();
  if (!findings.length) {
    for (const id of ['astra', 'sol', 'final']) state.nodes[id].status = 'skipped';
    state.final = emptyFinal();
    if (!selected.some((role) => state.nodes[role.id].status === 'done')) {
      state.run.error = 'No reviewer completed successfully.';
      return finish(renderReport(state.final, [state.run.error, roleNote].filter(Boolean).join(' ')), 'failed');
    }
    return finish(renderReport(state.final, ['No reviewer reported any findings.', roleNote].filter(Boolean).join(' ')));
  }

  state.run.phase = 'validate';
  save();
  const prComments = collectPrComments(attributor, prNumbers);
  prComments.path = path.join(runDir, 'pr-comments.json');
  fs.writeFileSync(prComments.path, JSON.stringify(prComments.comments, null, 2));
  state.run.prComments = prComments.note;
  save();
  const rs = await runValidator('sol', findings, prComments, checkpoints);
  const results = rs || [];
  const isRaised = (r) => /^https?:\/\//.test((r.already_raised || '').trim());
  const settles = (r) => isRaised(r) || ['tidy', 'behavior_note'].includes(r.verdict) || (r.verdict === 'low_risk' && r.second_opinion === false);
  // A finding stays in review if any result for it asks for more checking.
  const reviewIds = new Set(results.filter((r) => !settles(r)).flatMap((r) => r.finding_ids));
  const settledBy = (pred) => results.filter((r) => settles(r) && pred(r))
    .map((r) => ({ ...r, finding_ids: r.finding_ids.filter((id) => !reviewIds.has(id)) }))
    .filter((r) => r.finding_ids.length);
  const raised = settledBy(isRaised).map((r) => decorate(settledItem(r)));
  const tidy = settledBy((r) => !isRaised(r) && r.verdict === 'tidy').map((r) => decorate(settledItem(r)));
  const notes = settledBy((r) => !isRaised(r) && r.verdict === 'behavior_note').map((r) => decorate(settledItem(r)));
  const filtered = settledBy((r) => !isRaised(r) && r.verdict === 'low_risk')
    .map(({ title, finding_ids, reason }) => ({ title, finding_ids, reason: `Sol filtered for low practical risk. ${reason}` }));
  const settledIds = new Set([...raised, ...tidy, ...notes, ...filtered].flatMap((r) => r.finding_ids));
  const remaining = findings.filter((f) => !settledIds.has(f.id));
  const filteredIds = new Set(filtered.flatMap((r) => r.finding_ids));
  const riskNote = [
    filteredIds.size ? `Sol dropped ${filteredIds.size} of ${findings.length} findings for low practical risk.` : '',
    tidy.length ? `${tidy.length} quick tid${tidy.length === 1 ? 'y' : 'ies'}.` : '',
    raised.length ? `${raised.length} already raised on GitHub.` : '',
    prComments.note,
  ].filter(Boolean).join(' ');
  const solResults = results.filter((r) => !settles(r) || r.finding_ids.some((id) => reviewIds.has(id)));
  const resolvedIds = new Set(solResults
    .filter((r) => !r.second_opinion && ['confirmed', 'rejected'].includes(r.verdict))
    .flatMap((r) => r.finding_ids));
  const referredIds = new Set(solResults
    .filter((r) => r.second_opinion || r.verdict === 'unverifiable')
    .flatMap((r) => r.finding_ids));
  const secondOpinion = remaining.filter((f) => !resolvedIds.has(f.id) || referredIds.has(f.id));
  const secondOpinionIds = new Set(secondOpinion.map((f) => f.id));
  const astra = state.nodes.astra;
  astra.requestedFindingIds = [...secondOpinionIds];
  if (!secondOpinion.length) {
    astra.status = 'skipped';
    astra.reason = 'No second opinion requested.';
  }
  const settledFinal = (base) => ({ ...emptyFinal(), ...base, behavior_notes: notes, tidy, already_raised: raised, dropped: [...(base.dropped || []), ...filtered] });
  if (!remaining.length) {
    state.nodes.final.status = 'skipped';
    state.final = settledFinal({});
    return finish(renderReport(state.final, [riskNote, roleNote].filter(Boolean).join(' ')));
  }
  const ra = secondOpinion.length ? await runValidator('astra', secondOpinion, prComments, checkpoints) : null;
  if (!ra && !rs) {
    state.nodes.final.status = 'skipped';
    const list = findings.map((f, i) => `${i + 1}. **[${f.severity.toUpperCase()}] ${f.title}** \`${f.location}\` (${f.role}${originLabel(f.origin) ? `, ${originLabel(f.origin)}` : ''})\n   ${f.problem}`).join('\n');
    return finish(`## Fleet review: \`${state.run.branch}\` vs \`${state.run.base}\`\n\n> Both validators failed, so these findings are unvalidated. ${roleNote}\n\n${list}`, 'failed');
  }

  state.run.phase = 'final';
  save();
  const ids = remaining.map((f) => f.id);
  const validationNotes = [
    !rs ? 'Sol failed. Astra was asked to validate all findings.' : '',
    secondOpinion.length && !ra ? 'Astra failed. Its requested second opinions are unavailable.' : '',
  ].filter(Boolean);
  // The runner attaches evidence by finding ID after deduplication.
  const verdicts = (items) => items.map(({ evidence_files, ...item }) => item);
  const prompt = fill(readPrompt('final'), {
    secondOpinionIds: JSON.stringify([...secondOpinionIds]),
    findingsJson: JSON.stringify(remaining),
    astraResults: JSON.stringify(verdicts(ra || [])),
    solResults: JSON.stringify(verdicts(solResults)),
  });
  const final = state.nodes.final;
  const inputKey = checkpointKey([AGENTS.final, prompt]);
  const oldFinal = checkpoints('final').find((node) => node.inputKey === inputKey && node.output);
  const res = oldFinal
    ? { ok: true, output: oldFinal.output }
    : await runAgent(final, AGENTS.final, prompt, finalSchema(ids), { timeout: TIMEOUTS.final });
  let note = [riskNote, roleNote, ...validationNotes].filter(Boolean).join(' ');
  let base;
  if (res.ok) {
    if (res.output === oldFinal?.output) Object.assign(final, oldFinal);
    final.inputKey = inputKey;
    final.output = res.output;
    base = { ...res.output };
  } else {
    base = fallbackBuckets(remaining, secondOpinionIds, astra.verdicts, findingVerdicts(solResults));
    note = `The final dedupe step failed (${res.error}). The report lists each finding separately. ${note}`;
  }
  for (const key of ['confirmed_both', 'confirmed_one', 'disagreements']) base[key] = base[key].map(decorate);
  state.final = settledFinal(base);
  finish(renderReport(state.final, note.trim()));
}

function prepareResume() {
  const previous = readLatestState();
  if (!previous) throw new Error('No saved Fleet Review run to resume.');
  const { run, nodes } = previous.state;
  if (!END_PHASES.includes(run.phase)) {
    if (!run.pid) throw new Error('The saved run may still be active. Stop it before resuming.');
    try {
      process.kill(run.pid, 0);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      return previous;
    }
    throw new Error('The saved run is still active. Wait for it or stop it before resuming.');
  }
  if (run.phase === 'done' && Object.values(nodes).every((node) => node.status !== 'failed')) {
    throw new Error('The latest Fleet Review run is complete.');
  }
  return previous;
}

function checkResume(previous, diff, roles) {
  const old = previous.state.run;
  if (arg('--base') && arg('--base') !== old.base) throw new Error(`Resume uses the saved base ${old.base}. Start a new review to change the base.`);
  const patch = fs.readFileSync(path.join(previous.runDir, 'diff.patch'), 'utf8');
  const samePatch = patch === diff.patch + '\n' || (!old.head && patch === diff.patch.trim() + '\n');
  if (diff.repo !== old.repo || diff.branch !== old.branch || diff.mergeBase !== old.mergeBase
    || (old.head && diff.head !== old.head) || !samePatch) {
    throw new Error('The review diff or checkout changed. Start a new Fleet Review.');
  }
  const sameRoles = ['core', 'conditional'].every((kind) =>
    isDeepStrictEqual(roles[kind].map((r) => r.id), previous.state.roles[kind])
    && roles[kind].every((r) => {
      const saved = previous.state.nodes[r.id];
      return saved?.name === r.name && saved.brief === r.brief;
    }));
  if (!sameRoles || (old.rolesConfig && !isDeepStrictEqual(old.rolesConfig, roles))) {
    throw new Error('The reviewer roster changed. Start a new Fleet Review.');
  }
}

async function start(previous) {
  const file = arg('--roles');
  const roles = !file && previous?.state.run.rolesConfig
    ? structuredClone(previous.state.run.rolesConfig)
    : JSON.parse(fs.readFileSync(file ? path.resolve(file) : path.join(SCRIPT_DIR, 'roles.json'), 'utf8'));
  for (const r of roles.core) r.core = true;
  const d = collectDiff(previous?.state.run.base);
  if (previous) checkResume(previous, d, roles);
  if (!d.patch.trim()) {
    console.error(`No changes between HEAD and ${d.base}. Nothing to review.`);
    process.exit(1);
  }
  requireProviderClis();
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  runDir = path.join(d.gitDir, 'fleet-review', id);
  fs.mkdirSync(path.dirname(runDir), { recursive: true });
  fs.mkdirSync(runDir);
  fs.mkdirSync(path.join(runDir, 'agents'));
  fs.writeFileSync(path.join(runDir, 'diff.patch'), d.patch + '\n');

  const nodes = {
    diff: makeNode('diff', 'input', 'Diff', null, { status: 'done' }),
    triage: makeNode('triage', 'triage', 'Triage', AGENTS.triage),
    astra: makeNode('astra', 'validator', 'Validator', AGENTS.astra),
    sol: makeNode('sol', 'validator', 'Validator', AGENTS.sol),
    final: makeNode('final', 'final', 'Final report', AGENTS.final),
  };
  for (const r of roles.core) nodes[r.id] = makeNode(r.id, 'core', r.name, null, { brief: r.brief, findings: [], triage: null });
  for (const r of roles.conditional) nodes[r.id] = makeNode(r.id, 'conditional', r.name, null, { brief: r.brief, findings: [], triage: null });

  state = {
    run: {
      id, pid: process.pid, repo: d.repo, runDir, branch: d.branch, head: d.head, base: d.base, mergeBase: d.mergeBase,
      files: d.files, insertions: d.insertions, deletions: d.deletions, untracked: d.untracked,
      rolesConfig: roles, resumedFrom: previous?.runDir ?? null,
      startedAt: Date.now(), finishedAt: null, phase: 'starting', url: null, roster: null,
    },
    roles: { core: roles.core.map((r) => r.id), conditional: roles.conditional.map((r) => r.id) },
    nodes, findings: [], final: null, report: null,
  };
  save(true);
  const latest = latestPointer(d.gitDir);
  const pointerTemp = path.join(runDir, 'latest.tmp');
  fs.writeFileSync(pointerTemp, runDir + '\n');
  if (previous) {
    if (readLatestState()?.runDir !== previous.runDir) throw new Error('Another Fleet Review has already started.');
    try {
      fs.linkSync(pointerTemp, path.join(previous.runDir, 'resumed-to'));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      throw new Error('Another Fleet Review has already started.');
    }
  }
  fs.renameSync(pointerTemp, latest);

  const port = await startServer();
  state.run.url = `http://localhost:${port}`;
  save(true);
  console.log(`Live view: ${state.run.url}`);
  console.log(`Run dir: ${runDir}`);
  if (previous) console.log(`Resuming from: ${previous.runDir}`);

  const stop = (sig) => {
    for (const c of children) c.kill('SIGTERM');
    if (!END_PHASES.includes(state.run.phase)) {
      state.run.phase = 'failed';
      state.run.error = `Stopped (${sig})`;
      state.run.finishedAt = Date.now();
    }
    save(true);
    process.exit(0);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  try {
    await pipeline(roles, previous);
  } catch (e) {
    state.run.phase = 'failed';
    state.run.error = e.stack || String(e);
    state.run.finishedAt = Date.now();
    save(true);
    console.error(e);
  }
  console.log(`Review ${state.run.phase}. Live view stays up for ${KEEP_ALIVE_MS / MIN} min: ${state.run.url}`);
  setTimeout(() => process.exit(0), KEEP_ALIVE_MS);
}

async function wait() {
  const timeoutSec = Number(arg('--timeout', '7000'));
  const until = Date.now() + timeoutSec * 1000;
  let shown = false;
  for (;;) {
    const latest = readLatestState();
    if (latest) {
      const { state: s, runDir: dir } = latest;
      if (!shown && s.run.url) { console.log(`Live view: ${s.run.url}`); shown = true; }
      if (END_PHASES.includes(s.run.phase)) {
        if (s.run.error) console.log(`Run failed: ${s.run.error}`);
        const report = path.join(dir, 'report.md');
        if (fs.existsSync(report)) console.log('\n' + fs.readFileSync(report, 'utf8'));
        console.log(`Run dir: ${dir}`);
        process.exit(s.run.phase === 'done' ? 0 : 1);
      }
    }
    if (Date.now() > until) {
      console.log(`Still running${latest ? ` (phase: ${latest.state.run.phase})` : ''}. Run wait again to keep waiting.`);
      process.exit(2);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function status() {
  const latest = readLatestState();
  if (!latest) { console.log('No review runs in this repo yet.'); return; }
  const r = latest.state.run;
  console.log(`Phase: ${r.phase}\nBranch: ${r.branch} vs ${r.base}\nStarted: ${new Date(r.startedAt).toLocaleString()}\nLive view: ${r.url || '(not up)'}\nRun dir: ${latest.runDir}`);
}

function preflight() {
  const d = collectDiff();
  if (!d.patch.trim()) {
    console.log(`No changes between HEAD and ${d.base}. Nothing to review.`);
    process.exit(1);
  }
  requireProviderClis();
  console.log(`Branch: ${d.branch}\nBase: ${d.base} (merge base ${d.mergeBase.slice(0, 12)})\nDiff: ${d.files} file${d.files === 1 ? '' : 's'}, +${d.insertions} -${d.deletions}${d.untracked ? ` (includes ${d.untracked} untracked)` : ''}`);
}

const cmd = process.argv[2];
try {
  if (cmd === 'start') await start();
  else if (cmd === 'resume') await start(prepareResume());
  else if (cmd === 'wait') await wait();
  else if (cmd === 'status') status();
  else if (cmd === 'preflight') preflight();
  else { console.log('Usage: runner.mjs preflight|start|resume|wait|status [--base <ref>] [--timeout <sec>]'); process.exit(64); }
} catch (e) {
  console.error(e.message || e);
  process.exit(1);
}
