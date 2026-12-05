#!/usr/bin/env node
/**
 * submit-review.cjs: post a review exported from the review page to GitHub as
 * one pull request review, through the gh CLI.
 *
 * Usage:
 *   node submit-review.cjs review.json [--dry-run]
 *   pbpaste | node submit-review.cjs - [--dry-run]
 *
 * The page is the approval step; this only delivers what it was given. Before
 * posting it checks each comment against the diff GitHub will anchor it to:
 * a comment GitHub would reject (a line outside the PR diff, a range across
 * hunks) is moved into the review summary with its file and line, instead of
 * failing the whole review. Whole-file comments and replies to existing
 * threads go through GraphQL onto the same pending review, since the REST
 * review endpoint only takes new line comments.
 *
 * GitHub has no API for uploading attachments. Attached files are written to
 * disk and their links replaced with a placeholder; the result lists them so
 * they can be dragged into the posted comments.
 *
 * Diagrams on the recommendations the reviewer said yes to come as PNGs the page
 * drew. After the review posts, they go up in one follow-up PR comment through
 * `gh pr comment --attach`, the one way gh can upload images.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseDiff, commentableLines, anchorProblem } = require('./lib/diff-parse.cjs');

const short = (sha) => String(sha || '').slice(0, 10);
const ATT_LINK = (id) => new RegExp('!?\\[([^\\]]*)\\]\\(attachment:' + id + '\\)', 'g');

function cmdError(e) {
  const out = [e.stdout, e.stderr].map((s) => (s ? s.toString().trim() : '')).filter(Boolean).join('\n');
  return out || e.message;
}

// Review JSON can be pasted in by hand, so the parts that become file names must not climb out of outDir.
function plainName(value, what, pattern) {
  if (!pattern.test(value) || /^\.+$/.test(value)) throw new Error(`Refusing ${what} ${JSON.stringify(value)}: it must be a plain file name.`);
  return value;
}
const slugOf = (review) => plainName(review.slug || 'review', 'slug', /^[\w.-]+$/);

// Write a review's attachments next to the page and point Markdown at them.
function writeAttachments(review, outDir) {
  const dir = path.join(outDir, `${slugOf(review)}-attachments`);
  const saved = {};
  const all = (review.attachments || []).concat(...(review.comments || []).map((c) => c.attachments || []));
  for (const a of all) {
    if (!a || !a.data || saved[a.id]) continue;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${plainName(String(a.id), 'attachment id', /^[\w-]+$/)}-${String(a.name || 'file').replace(/[^\w.-]+/g, '_')}`);
    fs.writeFileSync(file, Buffer.from(a.data.split(',')[1] || '', 'base64'));
    saved[a.id] = { name: a.name, file: path.resolve(file) };
  }
  return saved;
}

// Save the review as JSON (attachment data replaced by paths) and Markdown, for an agent or a human to pick up.
function saveReview(review, outDir) {
  const saved = writeAttachments(review, outDir);
  const base = path.join(outDir, slugOf(review));
  let md = review.markdown || '';
  for (const [id, a] of Object.entries(saved)) md = md.replace(ATT_LINK(id), (m, alt) => m.replace(`attachment:${id}`, a.file));
  const strip = (list) => (list || []).map((a) => ({ id: a.id, name: a.name, type: a.type, file: saved[a.id] && saved[a.id].file }));
  const json = Object.assign({}, review, {
    markdown: md,
    attachments: strip(review.attachments),
    comments: (review.comments || []).map((c) => Object.assign({}, c, { attachments: strip(c.attachments) })),
  });
  fs.writeFileSync(`${base}.review.json`, JSON.stringify(json, null, 2));
  fs.writeFileSync(`${base}.review.md`, md);
  return { json: path.resolve(`${base}.review.json`), markdown: path.resolve(`${base}.review.md`), attachments: Object.values(saved) };
}

// Write each diagram PNG and post them all in one PR comment, each under its recommendation's title and
// labelled "Diagram N: …" with the number the review's comments point at.
// A failure here leaves the review posted and says where the images are.
function postDiagrams(review, { repo, number, outDir, run, notes }) {
  const list = (review.diagrams || []).filter((d) => d && /^data:image\/png;base64,/.test(d.data || ''));
  if (!list.length) return null;
  const dir = path.join(outDir, `${slugOf(review)}-diagrams`);
  fs.mkdirSync(dir, { recursive: true });
  const parts = ['### Diagrams for this review'], args = ['pr', 'comment', String(number), '--repo', repo, '--body-file', '-'];
  let lastTitle = null;
  list.forEach((d, i) => {
    const n = d.n || i + 1, file = path.join(dir, `diagram-${n}.png`);
    fs.writeFileSync(file, Buffer.from(d.data.split(',')[1], 'base64'));
    const alt = String(d.alt || d.title || d.rec || `Diagram ${n}`).replace(/[\[\]#\n]/g, ' ').trim();
    if (d.rec !== lastTitle) { parts.push(`**${d.rec || 'Across the change'}**`); lastTitle = d.rec; }
    parts.push(`**Diagram ${n}:** ${alt}`, `![${alt}](${file})`);
    args.push('--attach', `${file}#${alt}`);
  });
  try {
    const out = run('gh', args, parts.join('\n\n') + '\n');
    return (out.match(/https:\/\/\S+/) || [null])[0];
  } catch (e) {
    notes.push(`The review posted, but the diagrams comment failed (${cmdError(e).split('\n')[0]}). The images are in ${dir}.`);
    return null;
  }
}

function submitReview(review, opts = {}) {
  const result = postReview(review, opts);
  if (result.dryRun) {
    const n = (review.diagrams || []).length;
    if (n) result.notes.push(`${n} diagram(s) will be posted as images in one PR comment after the review.`);
    return result;
  }
  const { cwd = process.cwd(), outDir = path.join(cwd, 'tmp', 'review') } = opts;
  const run = (cmd, args, input) => execFileSync(cmd, args, { cwd, encoding: 'utf8', input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
  result.diagramsUrl = postDiagrams(review, { repo: `${review.pr.owner}/${review.pr.repo}`, number: review.pr.number, outDir, run, notes: result.notes });
  if (result.diagramsUrl) result.notes.push(`Diagrams posted in a comment: ${result.diagramsUrl}`);
  return result;
}

function postReview(review, opts = {}) {
  const { dryRun = false, cwd = process.cwd(), outDir = path.join(cwd, 'tmp', 'review') } = opts;
  const pr = review.pr;
  if (!pr) throw new Error('This review has no pull request linked, so there is nothing to post. Copy it as Markdown or save it instead.');
  const repo = `${pr.owner}/${pr.repo}`;
  const run = (cmd, args, input) => execFileSync(cmd, args, { cwd, encoding: 'utf8', input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
  const gh = (args, input) => {
    try { return run('gh', args, input); } catch (e) { throw new Error(cmdError(e)); }
  };

  const live = JSON.parse(gh(['pr', 'view', String(pr.number), '--repo', repo, '--json', 'author,headRefOid,baseRefOid,state,url']));
  const me = gh(['api', 'user', '--jq', '.login']).trim();
  const event = review.event || 'COMMENT';
  if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(event)) throw new Error(`Unknown review event ${event}`);
  if (live.author && live.author.login === me && event !== 'COMMENT') {
    throw new Error(`GitHub does not let you ${event === 'APPROVE' ? 'approve' : 'request changes on'} your own pull request. Choose "Comment" instead.`);
  }
  const commitId = review.commit_id || live.headRefOid;
  const notes = [];
  if (live.state !== 'OPEN') notes.push(`The PR is ${live.state.toLowerCase()}.`);
  if (commitId !== live.headRefOid) {
    notes.push(`Reviewed at ${short(commitId)}, but the PR head is now ${short(live.headRefOid)}; GitHub may mark comments as outdated.`);
  }

  // The diff GitHub anchors comments to: the PR base merged with the reviewed commit.
  let prDiff;
  try { prDiff = run('git', ['diff', '--no-color', '--no-ext-diff', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/', `${live.baseRefOid}...${commitId}`]); }
  catch (e) {
    prDiff = gh(['pr', 'diff', String(pr.number), '--repo', repo, '--color', 'never']);
    if (commitId !== live.headRefOid) notes.push('Could not diff the reviewed commit locally; checked lines against the current PR diff instead.');
  }
  const anchors = new Map(parseDiff(prDiff).map((f) => [f.name, commentableLines(f)]));

  // Attachments: GitHub can't take them over the API, so leave a marker and list the files.
  const saved = dryRun ? {} : writeAttachments(review, outDir);
  const unattach = (body, list) => (list || []).reduce((b, a) => b.replace(ATT_LINK(a.id), (m, alt) => `**[attachment: ${alt || a.name}]**`), body || '');
  if (dryRun) {
    const n = (review.attachments || []).length + (review.comments || []).reduce((k, c) => k + (c.attachments || []).length, 0);
    if (n) notes.push(`${n} attachment(s) will be saved locally and replaced with a placeholder; GitHub has no upload API, so they have to be dragged into the posted comments.`);
  }
  for (const a of Object.values(saved)) notes.push(`Attachment "${a.name}" saved to ${a.file}; GitHub has no upload API, so drag it into the comment on GitHub.`);

  const inline = [], files = [], replies = [], folded = [];
  for (const c of review.comments || []) {
    const body = unattach(c.body, c.attachments).trim();
    if (!body) continue;
    if (c.subject === 'reply') {
      if (c.thread_id) replies.push({ thread: c.thread_id, body, c });
      else folded.push({ c, body, why: 'the thread it replies to is unknown' });
      continue;
    }
    if (c.subject === 'file') {
      if (anchors.has(c.path)) files.push({ path: c.path, body });
      else folded.push({ c, body, why: 'file is not in the PR diff' });
      continue;
    }
    const problem = anchorProblem(anchors.get(c.path), c);
    if (problem) { folded.push({ c, body, why: problem }); continue; }
    const out = { path: c.path, body, line: c.line, side: c.side || 'RIGHT' };
    if (c.start_line != null && c.start_line !== c.line) Object.assign(out, { start_line: c.start_line, start_side: c.start_side || out.side });
    inline.push(out);
  }

  const foldSection = (list) => !list.length ? '' : '\n\n---\n\n**Comments GitHub could not anchor to the diff:**\n\n' + list.map(({ c, body, why }) => {
    if (c.subject === 'reply') return `**Reply on \`${c.path}\`${c.line != null ? ` line ${c.line}` : ''}** _(${why})_\n\n${body}`;
    const where = c.subject === 'file' ? '' : c.start_line != null && c.start_line !== c.line ? ` lines ${c.start_line}-${c.line}` : ` line ${c.line}`;
    return `**\`${c.path}\`${where}${c.side === 'LEFT' ? ' (old)' : ''}** _(${why})_\n\n${body}`;
  }).join('\n\n');
  let body = unattach(review.body, review.attachments).trim() + foldSection(folded);
  body = body.trim();
  if (folded.length) notes.push(`${folded.length} comment(s) will be added to the review summary because GitHub cannot anchor them inline.`);
  // Reactions aren't part of a review on GitHub; they go on each comment after it.
  const reactions = (review.reactions || []).filter((x) => x && x.comment_id && x.content);
  // Earlier threads the reviewer marked Resolved on a re-review: resolved on GitHub after the review.
  const resolves = (review.resolve_threads || []).filter((t) => typeof t === 'string' && t);
  const reviewEmpty = !body && !inline.length && !files.length && !replies.length && event !== 'APPROVE';
  if (reviewEmpty && !reactions.length && !resolves.length) throw new Error('Nothing to submit: add a summary or at least one comment, or approve.');

  const payload = { commit_id: commitId, event, body, comments: inline };
  const result = { dryRun, url: null, inline: inline.length, fileComments: files.length, replies: replies.length, reactions: reactions.length, resolved: resolves.length, folded: folded.length, notes,
    payload, fileThreads: files, threadReplies: replies.map((r) => ({ thread: r.thread, body: r.body })) };
  if (dryRun) return result;

  // After the review: reactions on others' comments, then the threads marked Resolved (after, so a
  // reply on a thread lands before it is resolved).
  const RESOLVE = 'mutation($tid:ID!){resolveReviewThread(input:{threadId:$tid}){thread{isResolved}}}';
  const react = () => {
    reactions.forEach((x) => {
      try { gh(['api', '-X', 'POST', `repos/${repo}/pulls/comments/${x.comment_id}/reactions`, '-f', `content=${x.content}`]); }
      catch (e) { notes.push(`GitHub rejected the ${x.content} reaction on comment ${x.comment_id}.`); }
    });
    resolves.forEach((tid) => {
      try { gh(['api', 'graphql', '-f', `query=${RESOLVE}`, '-f', `tid=${tid}`]); }
      catch (e) { notes.push(`Could not resolve thread ${tid} on GitHub; resolve it there by hand.`); }
    });
  };
  if (reviewEmpty) { react(); return result; }
  const reviews = `repos/${repo}/pulls/${pr.number}/reviews`;
  if (!files.length && !replies.length) {
    const res = JSON.parse(gh(['api', '-X', 'POST', reviews, '--input', '-'], JSON.stringify(payload)));
    result.url = res.html_url;
    react();
    return result;
  }

  // Whole-file comments and replies: open a pending review, add them to it over GraphQL, then submit it.
  let pending;
  try { pending = JSON.parse(gh(['api', '-X', 'POST', reviews, '--input', '-'], JSON.stringify({ commit_id: commitId, comments: inline }))); }
  catch (e) {
    throw new Error(e.message + (/pending review/i.test(e.message) ? '\nYou already have a pending review on this PR; submit or discard it on GitHub first.' : ''));
  }
  const Q = 'mutation($rid:ID!,$path:String!,$body:String!){addPullRequestReviewThread(input:{pullRequestReviewId:$rid,path:$path,body:$body,subjectType:FILE}){thread{id}}}';
  const failed = [];
  for (const f of files) {
    try { gh(['api', 'graphql', '-f', `query=${Q}`, '-f', `rid=${pending.node_id}`, '-f', `path=${f.path}`, '-f', `body=${f.body}`]); }
    catch (e) { failed.push({ c: { path: f.path, subject: 'file' }, body: f.body, why: 'GitHub rejected the file comment' }); }
  }
  const R = 'mutation($rid:ID!,$tid:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewId:$rid,pullRequestReviewThreadId:$tid,body:$body}){comment{id}}}';
  for (const r of replies) {
    try { gh(['api', 'graphql', '-f', `query=${R}`, '-f', `rid=${pending.node_id}`, '-f', `tid=${r.thread}`, '-f', `body=${r.body}`]); }
    catch (e) { failed.push({ c: r.c, body: r.body, why: 'GitHub rejected the reply' }); }
  }
  if (failed.length) {
    body = (body + foldSection(failed)).trim();
    notes.push(`${failed.length} file comment(s) or replies were moved into the summary because GitHub rejected them.`);
  }
  try {
    const res = JSON.parse(gh(['api', '-X', 'POST', `${reviews}/${pending.id}/events`, '--input', '-'], JSON.stringify({ event, body })));
    result.url = res.html_url;
    react();
  } catch (e) {
    throw new Error(`A pending review (${pending.id}) was created but could not be submitted:\n${e.message}\nOpen ${live.url} to submit or discard it.`);
  }
  return result;
}

module.exports = { submitReview, saveReview };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const src = argv.find((a) => !a.startsWith('--'));
  if (!src) { console.error('usage: submit-review.cjs <review.json|-> [--dry-run]'); process.exit(2); }
  let review;
  try { review = JSON.parse(fs.readFileSync(src === '-' ? 0 : src, 'utf8')); }
  catch (e) { console.error(`error: cannot read review JSON: ${e.message}`); process.exit(2); }
  try {
    const r = submitReview(review, { dryRun: argv.includes('--dry-run') });
    if (r.dryRun) console.log(JSON.stringify({ payload: r.payload, fileThreads: r.fileThreads, threadReplies: r.threadReplies, reactions: review.reactions || [], resolve_threads: review.resolve_threads || [] }, null, 2));
    r.notes.forEach((n) => console.error('note: ' + n));
    console.error(`${r.dryRun ? 'would post' : 'posted'}: ${r.inline} inline, ${r.fileComments} file, ${r.replies} repl${r.replies === 1 ? 'y' : 'ies'}, ` +
      `${r.reactions} reaction(s), ${r.resolved} thread(s) resolved, ${r.folded} folded into summary`);
    if (r.url) console.log(r.url);
  } catch (e) {
    console.error('error: ' + e.message);
    process.exit(1);
  }
}
