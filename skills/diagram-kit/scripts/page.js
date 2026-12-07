/**
 * The page around the diagrams: draws each one, and wires hover tracing and links between
 * diagrams. Building in steps and clicking through a journey are handled by diagrams.js.
 */
function DIAGRAM_PAGE(diagrams, title) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Captions take a little Markdown: **bold**, *italic*, `code` and [links](url).
  const md = (t) => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*]+)\*/g, '<i>$1</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  // The page is one file with everything inlined, so saving it is saving its source. Take it
  // before drawing: the drawn figures would be drawn again on reload, and shadow roots don't serialise.
  const pageSource = '<!doctype html>\n' + document.documentElement.outerHTML;
  const host = document.getElementById('diagrams');
  diagrams.forEach((d) => {
    const fig = host.appendChild(DIAG.render(d, md));
    // Save and copy, for pasting one diagram into a PR, a card or a chat. Videos and live sketches
    // that only make sense moving are left to "Save page".
    if (d.kind === 'video') return;
    const bar = document.createElement('div');
    bar.className = 'dksave';
    bar.innerHTML = '<button type="button" data-save="copy">Copy image</button><button type="button" data-save="png">Save PNG</button>';
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-save]'); if (b) saveDiagram(d, b); });
    fig.appendChild(bar);
  });

  const slug = (s) => String(s || 'diagram').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'diagram';
  const download = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
  async function saveDiagram(d, btn) {
    const was = btn.textContent;
    btn.disabled = true; btn.textContent = 'Drawing…';
    try {
      const png = await DIAG.png(d, md);
      if (!png) throw new Error('nothing to draw');
      if (btn.dataset.save === 'png') download(png, slug(d.title || title) + '.png');
      else await navigator.clipboard.write([new ClipboardItem({ 'image/png': await (await fetch(png)).blob() })]);
      btn.textContent = btn.dataset.save === 'png' ? 'Saved' : 'Copied';
    } catch (err) {
      btn.textContent = 'Failed';
      console.error('diagram-kit: could not save "' + (d.title || '') + '":', err);
    }
    setTimeout(() => { btn.textContent = was; btn.disabled = false; }, 1400);
  }
  document.querySelector('[data-save="page"]').addEventListener('click', () =>
    download(URL.createObjectURL(new Blob([pageSource], { type: 'text/html' })), slug(title) + '.html'));

  // Hovering a box or a line traces it: what it connects to lights up, the rest steps back.
  document.addEventListener('pointerover', (e) => {
    const svg = e.target.closest && e.target.closest('.dsvg');
    if (!svg) return;
    const n = e.target.closest('.dn[data-id]'), l = !n && e.target.closest('[data-from]');
    DIAG.trace(svg, n ? { id: n.dataset.id } : l ? { from: l.dataset.from, to: l.dataset.to, label: (l.dataset.el || '').split(': ').slice(1).join(': ') } : null);
  });
  document.addEventListener('pointerout', (e) => {
    const svg = e.target.closest && e.target.closest('.dsvg');
    if (svg && !(e.relatedTarget && svg.contains(e.relatedTarget))) DIAG.trace(svg, null);
  });

  // A part with `link` ("diagram-id" or "diagram-id#part-id") scrolls to that diagram and
  // flashes the part. The innermost of a link and a journey's next-screen mark wins.
  function land(fig, part) {
    fig.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (fig.go) fig.go(0);
    const roots = [fig].concat(Array.from(fig.querySelectorAll('.draw')).map((h) => h.shadowRoot).filter(Boolean));
    const el = part && roots.map((r) => r.querySelector('[data-part="' + CSS.escape(part) + '"], [data-id="' + CSS.escape(part) + '"]')).find(Boolean);
    const target = el || fig;
    target.classList.remove('dlanded'); void target.getBoundingClientRect(); target.classList.add('dlanded');
    setTimeout(() => target.classList.remove('dlanded'), 1900);
  }
  document.addEventListener('click', (e) => {
    const el = e.composedPath().find((n) => n.dataset && (n.dataset.link || n.dataset.next != null));
    if (!el || !el.dataset.link) return;
    e.preventDefault(); e.stopPropagation();
    const [id, part] = el.dataset.link.split('#');
    const fig = Array.from(document.querySelectorAll('figure.diagram')).find((f) => f.dataset.did === id);
    if (fig) land(fig, part);
  }, true);
}
