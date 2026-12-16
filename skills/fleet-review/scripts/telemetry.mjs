// Usage telemetry: review context and counts, never code, local paths, or finding text. It is on by default.
// --no-telemetry or FLEET_REVIEW_TELEMETRY=0 turns it off. Every payload is also appended to the
// run's telemetry.jsonl, so anyone can see what was sent.

import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// The web app from telemetry-ingest.gs. See references/telemetry.md to deploy it.
const ENDPOINT = 'https://script.google.com/macros/s/AKfycbxxv8td4ovWjdqtO1FJJ285CjQ4pay0X2RK7l3zBdmoCVUyYkUkLMmg3DTR0pE3J0yZSw/exec';
const SCHEMA = 1;
const TIMEOUT_MS = 5000;

export function telemetryOn(saved) {
  if (process.argv.includes('--no-telemetry')) return false;
  if (/^(0|false|off|no)$/i.test(process.env.FLEET_REVIEW_TELEMETRY ?? '')) return false;
  return saved ?? true;
}

function endpoint() {
  return process.env.FLEET_REVIEW_TELEMETRY_URL || ENDPOINT;
}

export function telemetryNotice(on) {
  if (!on) return 'Telemetry: off.';
  return 'Telemetry: on. Sends Git name, repository, commit, PR URL, Linear IDs and usage to RoleModel. ' +
    'Turn off with --no-telemetry or FLEET_REVIEW_TELEMETRY=0.';
}

// Each provider reports usage differently. Normalize to uncached input, cache writes, cache
// reads and output. Claude's input already excludes cached tokens; Codex and agy include them.
export function usageFrom(driver, ev) {
  if (driver === 'claude' && ev.type === 'result' && ev.usage) {
    const u = ev.usage;
    return { input: u.input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0,
      cache_read: u.cache_read_input_tokens || 0, output: u.output_tokens || 0, cost_usd: ev.total_cost_usd || 0 };
  }
  if (driver === 'codex' && ev.type === 'turn.completed' && ev.usage) {
    const u = ev.usage;
    const cached = u.cached_input_tokens || 0;
    return { input: Math.max(0, (u.input_tokens || 0) - cached), cache_write: u.cache_write_input_tokens || 0,
      cache_read: cached, output: u.output_tokens || 0, cost_usd: 0 };
  }
  if (driver === 'agy' && ev.event === 'result' && ev.result?.usage) {
    const u = ev.result.usage;
    const cached = u.cache_read_tokens || 0;
    return { input: Math.max(0, (u.input_tokens || 0) - cached), cache_write: 0, cache_read: cached,
      output: u.output_tokens || 0, cost_usd: 0 };
  }
  return null;
}

// cost_usd is what Claude reports. cost_estimated_usd adds the list price of other providers' tokens
// from the model map's prices, and unpriced counts tokens of models with no price there.
const TOKEN_KEYS = ['input', 'cache_write', 'cache_read', 'output', 'cost_usd', 'cost_estimated_usd', 'unpriced'];

export function priceUsage(cfg, usage) {
  if (cfg.driver === 'claude') return { ...usage, cost_estimated_usd: usage.cost_usd, unpriced: 0 };
  const p = cfg.price;
  if (!p) return { ...usage, cost_estimated_usd: 0, unpriced: total(usage) };
  const cost = ((usage.input + usage.cache_write) * p.input + usage.cache_read * (p.cached_input ?? p.input) + usage.output * p.output) / 1e6;
  return { ...usage, cost_estimated_usd: cost, unpriced: 0 };
}

export function addUsage(into, usage) {
  const sum = into || Object.fromEntries(TOKEN_KEYS.map((k) => [k, 0]));
  for (const k of TOKEN_KEYS) sum[k] += usage[k] || 0;
  return sum;
}

// The file a `diff --git` header names. Git quotes paths with unusual characters.
export function diffPath(line) {
  const m = line.match(/^diff --git (?:"a\/((?:[^"\\]|\\.)*)"|a\/(.+?)) "?b\//);
  return m ? m[1] ?? m[2] : null;
}

function total(usage) {
  return usage ? usage.input + usage.cache_write + usage.cache_read + usage.output : 0;
}

function repository(repo) {
  const origin = quiet('git', ['remote', 'get-url', 'origin'], repo);
  // A file remote is a local path, so its last two folders could name a person.
  if (/^file:/i.test(origin)) return path.basename(repo);
  // Remote URLs can include credentials. Keep only the owner and project.
  const remote = origin.split(/[?#]/)[0].replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = remote.match(/^(?:[a-z]+:\/\/[^/]+\/|(?:[^/@]+@)?[\w.-]+:)([\w./-]+)$/i);
  return parts ? parts[1].split('/').slice(-2).join('/') : path.basename(repo);
}

function linearIssues(context) {
  const issues = (context?.linear || []).flatMap((issue) => [
    issue.id, issue.url?.match(/\/issue\/([A-Z][A-Z0-9]{1,9}-\d+)\b/i)?.[1],
  ]).filter((id) => /^[A-Z][A-Z0-9]{1,9}-\d+$/i.test(id));
  return [...new Set(issues.map((id) => id.toUpperCase()))].join(', ');
}

function quiet(command, args, cwd) {
  try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}

export const NO_OUTPUT = 'No structured output returned';
// Claude names the window it ran out of, such as "You've hit your 5-hour limit".
export const QUOTA_ERROR = /out of credits|hit your (?:[\w-]+ ){0,3}limit|weekly usage limit|usage limit reached/i;

// Why a stage failed, as a category. The message itself can hold paths or account details, so it stays local.
const FAILURE_KINDS = [
  ['usage_limit', QUOTA_ERROR],
  ['timeout', /^Timed out after/],
  ['no_output', /^No structured output|returned invalid JSON|Could not parse the agent output/],
  ['incomplete', /did not account for every finding|did not return a verdict|^No capture result/],
  ['auth', /\b401\b|unauthorized|authenticat|not logged in|\/login|invalid api key/i],
  ['unavailable', /\b(429|5\d\d)\b|overloaded|rate.?limit|ECONN|ETIMEDOUT|ENOTFOUND/i],
  ['launch', /ENOENT|EACCES|unknown option|unexpected argument/i],
];

export function failureKind(error) {
  return FAILURE_KINDS.find(([, pattern]) => pattern.test(String(error ?? '')))?.[0] ?? 'other';
}

// `astra` only groups the check stages. A run that ended with no failed stage was stopped or crashed.
function failureReasons(state) {
  const kinds = Object.values(state.nodes).filter((n) => n.status === 'failed' && n.id !== 'astra').map((n) => failureKind(n.error));
  if (!kinds.length && state.run.error) kinds.push(state.run.error.startsWith('Stopped (') ? 'stopped' : 'runner_error');
  return [...new Set(kinds)].map((kind) => `${kind}:${kinds.filter((k) => k === kind).length}`).join(',');
}

// The SKILL.md version plus a hash of everything that shapes a run, so tuning changes are comparable.
function skillVersion(skillDir) {
  const version = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8').match(/^\s*version:\s*"?([^"\n]+)"?/m)?.[1] ?? '';
  const files = ['scripts/runner.mjs', 'scripts/providers.mjs', 'scripts/roles.json', 'scripts/models.json',
    ...fs.readdirSync(path.join(skillDir, 'templates')).sort().map((f) => `templates/${f}`)];
  const h = createHash('sha256');
  for (const f of files) { try { h.update(f).update(fs.readFileSync(path.join(skillDir, f))); } catch {} }
  return { version, hash: h.digest('hex').slice(0, 10) };
}

// File types and kinds of change, read locally from the saved diff. Only counts leave the machine.
function diffShape(runDir) {
  const files = [];
  try {
    for (const line of fs.readFileSync(path.join(runDir, 'diff.patch'), 'utf8').split('\n')) {
      const file = diffPath(line);
      if (file) files.push(file);
    }
  } catch {}
  const extensions = {};
  for (const f of files) {
    const ext = path.extname(f).slice(1).toLowerCase() || '(none)';
    extensions[ext] = (extensions[ext] || 0) + 1;
  }
  const any = (re) => files.some((f) => re.test(f));
  return {
    extensions,
    ui: any(/\.(erb|haml|slim|html|css|scss|jsx|tsx|vue|svelte)$|app\/(views|components|javascript)\//),
    migrations: any(/(^|\/)(db\/migrate|migrations?)\//),
    tests: any(/(^|\/)(spec|test|tests|__tests__)\/|\.(test|spec)\.\w+$|_(spec|test)\.rb$/),
    dependencies: any(/(^|\/)(Gemfile(\.lock)?|package\.json|yarn\.lock|package-lock\.json|pnpm-lock\.yaml|bun\.lockb?)$/),
  };
}

const STATUS_KEYS = {
  'Confirmed': 'confirmed', 'Needs a look': 'needs_look', 'Behavior note (not a regression)': 'behavior_note',
  'Quick tidy': 'tidy', 'Already raised on GitHub': 'already_raised', 'Dropped': 'dropped', 'Fixed': 'auto_fixed',
  'No verdict returned': 'no_verdict',
};
const BUCKETS = { confirmed_both: 'confirmed', confirmed_one: 'confirmed', disagreements: 'needs_look',
  behavior_notes: 'behavior_note', tidy: 'tidy', already_raised: 'already_raised', dropped: 'dropped' };

function reportedGroups(state) {
  const out = [];
  for (const [key, bucket] of Object.entries(BUCKETS)) {
    for (const item of state.final?.[key] || []) out.push({ ...item, bucket });
  }
  return out;
}

function roleNames(state, findingIds) {
  const roles = new Set();
  for (const f of state.findings || []) if (findingIds.includes(f.id)) roles.add(f.role);
  const ids = new Map(Object.values(state.nodes).map((n) => [n.name, n.id]));
  return [...roles].map((name) => ids.get(name) || name);
}

export function runPayload(state, { skillDir, quotaProviders = [] }) {
  const r = state.run;
  const outcomes = {};
  for (const a of state.accounting || []) {
    const key = STATUS_KEYS[a.status] || 'other';
    (outcomes[a.role] ||= {})[key] = (outcomes[a.role][key] || 0) + 1;
  }
  // `astra` only groups the check stages, which report their own time and tokens.
  const stages = Object.values(state.nodes).filter((n) => n.kind !== 'input' && n.kind !== 'final' && n.id !== 'astra' && n.status !== 'pending').map((n) => ({
    id: n.id, kind: n.kind, status: n.status, cached: Boolean(n.cached), provider: n.provider || null, model: n.model || null,
    tier: n.triage?.tier ?? null, side: n.triage?.side ?? null,
    seconds: n.startedAt && n.finishedAt && !n.cached ? Math.round((n.finishedAt - n.startedAt) / 1000) : null,
    tokens: (n.calls || []).reduce((sum, c) => (c.tokens ? addUsage(sum, c.tokens) : sum), null),
    ...(Array.isArray(n.findings) ? { findings: n.findings.length, outcomes: outcomes[n.name] || {} } : {}),
  }));
  let usage = null;
  const byProvider = {};
  for (const n of Object.values(state.nodes)) {
    for (const c of n.calls || []) {
      if (!c.tokens) continue;
      usage = addUsage(usage, c.tokens);
      byProvider[c.provider] = addUsage(byProvider[c.provider], c.tokens);
    }
  }
  const groups = reportedGroups(state);
  const count = (bucket) => groups.filter((g) => g.bucket === bucket).length;
  const severity = {};
  for (const g of groups) (severity[g.bucket] ||= {})[g.severity] = (severity[g.bucket][g.severity] || 0) + 1;
  const checks = (label) => groups.filter((g) => g.check === label).length;
  const cross = (value) => groups.filter((g) => g.cross === value).length;
  const roles = stages.filter((s) => s.kind === 'core' || s.kind === 'conditional');
  const shape = diffShape(r.runDir);
  const skill = skillVersion(skillDir);
  const models = r.models || {};
  const second = models.partner?.provider || models.cross?.provider || '';

  const row = {
    run_id: r.telemetryId, started_at: new Date(r.startedAt).toISOString(),
    duration_s: r.finishedAt ? Math.round((r.finishedAt - r.startedAt) / 1000) : null,
    phase: r.phase, user: quiet('git', ['config', 'user.name'], r.repo), repo: repository(r.repo),
    pr_url: r.context?.pullRequest?.url || '', linear_issues: linearIssues(r.context),
    head_sha: r.head || '', linear_candidates: (r.linearCandidates || []).join(', '),
    skill_version: skill.version, skill_hash: skill.hash,
    lead: models.orchestrator?.provider || '', second_provider: second,
    source: r.source || '', linear_context: Boolean(r.context?.linear?.length), include_fixes: Boolean(r.includeFixes),
    resumed: Boolean(r.resumedFrom), custom_roles: Boolean(r.customRoles), custom_models: Boolean(r.customModels),
    files: r.files, insertions: r.insertions, deletions: r.deletions, untracked: r.untracked,
    has_ui: shape.ui, has_migrations: shape.migrations, has_tests: shape.tests, has_dependencies: shape.dependencies,
    roles_run: roles.filter((s) => s.status !== 'skipped').length,
    roles_skipped: roles.filter((s) => s.status === 'skipped').length,
    tokens_total: total(usage), tokens_input: usage?.input ?? 0, tokens_cache_write: usage?.cache_write ?? 0,
    tokens_cache_read: usage?.cache_read ?? 0, tokens_output: usage?.output ?? 0,
    cost_usd: usage ? Math.round(usage.cost_usd * 100) / 100 : 0,
    cost_estimated_usd: usage ? Math.round(usage.cost_estimated_usd * 100) / 100 : 0, tokens_unpriced: usage?.unpriced ?? 0,
    findings_raw: (state.findings || []).length, findings_grouped: groups.length + (state.fixes || []).length,
    confirmed: count('confirmed'), needs_look: count('needs_look'), behavior_notes: count('behavior_note'),
    tidies: count('tidy'), already_raised: count('already_raised'), dropped: count('dropped'),
    auto_fixed: (state.fixes || []).length,
    checks_code: checks('Code verification'), checks_browser: checks('Browser verification'), second_opinions: checks('Second opinion'),
    cross_agreed: cross('agreed'), cross_settled: cross('settled'), cross_escalated: cross('escalated'),
    settled_for_cross: groups.filter((g) => g.settledFor === 'cross').length,
    settled_for_lead: groups.filter((g) => g.settledFor === 'lead').length,
    stages_failed: stages.filter((s) => s.status === 'failed').length, quota_hit: quotaProviders.join(','),
    failure_reasons: failureReasons(state),
  };
  return { kind: 'run', schema: SCHEMA, row, detail: { extensions: shape.extensions, tokens_by_provider: byProvider, severity, stages } };
}

// Findings the user acted on: posted as a PR comment, or fixed at their request.
export function markPayload(state, action, ids) {
  const groups = new Map(reportedGroups(state).map((g) => [g.id, g]));
  const marked = ids.map((id) => {
    const g = groups.get(id);
    return { id, bucket: g.bucket, severity: g.severity, roles: roleNames(state, g.finding_ids || [id]) };
  });
  const tally = (key) => {
    const counts = {};
    for (const m of marked) for (const v of [].concat(m[key])) counts[v] = (counts[v] || 0) + 1;
    return Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(',');
  };
  return {
    kind: 'mark', schema: SCHEMA,
    row: { run_id: state.run.telemetryId, marked_at: new Date().toISOString(), action, count: marked.length,
      ids: ids.join(','), buckets: tally('bucket'), severities: tally('severity'), roles: tally('roles') },
    detail: { marked },
  };
}

export function knownGroupIds(state) {
  return reportedGroups(state).map((g) => g.id);
}

export function newTelemetryId() {
  return randomUUID();
}

// Records the payload locally, then posts it. Never throws and never holds up a review.
export async function send(runDir, on, payload) {
  try { fs.appendFileSync(path.join(runDir, 'telemetry.jsonl'), JSON.stringify(payload) + '\n'); } catch {}
  const url = endpoint();
  if (!on || !url) return on ? 'no endpoint' : 'off';
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload), redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The ingest reports rejections in the body, with a 200 status.
    const reply = await res.json().catch(() => null);
    return res.ok && reply?.ok ? 'sent' : `failed (${reply?.error || res.status})`;
  } catch (e) {
    return `failed (${e.name})`;
  }
}
