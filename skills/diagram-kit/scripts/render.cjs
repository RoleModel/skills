#!/usr/bin/env node
/**
 * Renders diagrams described as data into one offline HTML page.
 *
 *   node render.cjs diagrams.json [-o out.html] [--title "Title"] [--open]
 *
 * The input is { "title", "intro", "diagrams": [...] } or a bare array of diagrams; the
 * format is the one in references/format.md. Images and videos named by `src` (relative
 * to the JSON file) are inlined, so the page needs nothing but itself. Exits 1 and prints
 * the problems when a diagram can't be drawn (an edge to an unknown node, a link to a
 * missing diagram), and prints warnings for diagrams that will draw but read badly.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const DIAG = require('./diagrams.js');

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i === -1 ? null : args.splice(i, 2)[1]; };
const out = flag('-o') || flag('--out');
const titleArg = flag('--title');
const open = args.includes('--open') && args.splice(args.indexOf('--open'), 1);
const input = args[0];
if (!input) { console.error('usage: node render.cjs diagrams.json [-o out.html] [--title "Title"] [--open]'); process.exit(2); }

const raw = JSON.parse(fs.readFileSync(input, 'utf8'));
const doc = Array.isArray(raw) ? { diagrams: raw } : raw;
const diagrams = doc.diagrams || [];
const title = titleArg || doc.title || 'Diagrams';
const base = path.dirname(path.resolve(input));

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
function inline(d) {
  if (!d) return;
  if (d.kind === 'compare') { inline(d.before); inline(d.after); return; }
  if ((d.kind === 'image' || d.kind === 'video') && d.src && !d.data) {
    const file = path.resolve(base, d.src), type = MIME[path.extname(file).slice(1).toLowerCase()];
    if (fs.existsSync(file) && type) d.data = 'data:' + type + ';base64,' + fs.readFileSync(file).toString('base64');
  }
}
diagrams.forEach(inline);

// Check every diagram, and every link against the diagrams that have ids.
const ids = new Map();
diagrams.flatMap((d) => (d && d.kind === 'compare' ? [d, d.before, d.after] : [d])).forEach((d) => { if (d && d.id) ids.set(d.id, DIAG.partIds(d)); });
let bad = 0;
diagrams.forEach((d, i) => {
  const at = 'diagram ' + (i + 1) + (d && d.title ? ' "' + d.title + '"' : '');
  for (const p of DIAG.problems(d, at, { ids })) { console.error(p); bad++; }
  for (const w of DIAG.advice(d, at)) console.error('warning: ' + w);
});
if (bad) process.exit(1);

const here = __dirname;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// JSON in a <script> block: keep a "</script>" inside a sketch from closing it.
const safe = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${['tokens.css', 'diagrams.css', 'page.css'].map((f) => fs.readFileSync(path.join(here, f), 'utf8')).join('\n')}</style>
</head><body><main>
<div class="dkbar"><h1>${esc(title)}</h1><button type="button" data-save="page" title="Download this page as one HTML file that opens anywhere, offline">Save page</button></div>${doc.intro ? '<p class="lede">' + esc(doc.intro) + '</p>' : ''}
<div id="diagrams"></div>
</main>
<script>${fs.readFileSync(path.join(here, 'diagrams.js'), 'utf8')}</script>
<script>${fs.readFileSync(path.join(here, 'page.js'), 'utf8')}</script>
<script>DIAGRAM_PAGE(${safe(diagrams)}, ${safe(title)});</script>
</body></html>
`;

const dest = out || input.replace(/\.json$/i, '') + '.html';
fs.writeFileSync(dest, html);
console.log(dest + ' (' + diagrams.length + ' diagram' + (diagrams.length === 1 ? '' : 's') + ')');
if (open) {
  const [cmd, args] = { darwin: ['open', [dest]], win32: ['cmd', ['/c', 'start', '', dest]] }[process.platform] || ['xdg-open', [dest]];
  try { execFileSync(cmd, args, { stdio: 'ignore' }); } catch { console.error('could not open it; open ' + dest + ' in a browser'); }
}
