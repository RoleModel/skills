---
name: diagram-kit
description: >-
  Draw diagrams as data and render them to one offline HTML page: flows, state
  machines, structure maps, sequences, data models, clickable screen journeys,
  tables, timelines, and hand-drawn sketches or SVG with arrows and
  measurements. Save the page or any one diagram as a PNG to share. Use when
  you need to explain a design, change, feature or system with a picture:
  "diagram this", "draw the flow", "sketch the screens", "show the data model",
  "make a picture of how this works", "give me an image of this I can paste".
  feature-review and prebuild draw with this kit and need it installed.
allowed-tools: Bash Read Write Edit
compatibility: Needs node. The rendered page works offline in any modern browser.
metadata:
  author: rolemodel
  version: '1.0'
  triggers: "diagram, draw the flow, sketch the screens, data model picture, state machine, sequence diagram, journey, flowchart, picture of how this works"
license: MIT
---

# Diagram kit

Describe diagrams as JSON and render them to one self-contained HTML page. No
Mermaid, no network: the layout is fixed arithmetic, so it looks the same
everywhere, works in light and dark mode, and opens from a file.

This skill owns the renderer. `feature-review` and `prebuild` load
`scripts/diagrams.js` and `scripts/diagrams.css` from here at run time, so a
fix or a new kind lands in all three at once. Change it here, never in a copy.

## Steps

1. **Pick the picture.** Ask what the reader would otherwise have to imagine
   from your words, and draw that. Read `references/format.md` for the kinds
   and when each fits; a hand-drawn `html` or `svg` sketch is fine whenever
   none of the others suit.
2. **Write the JSON** next to whatever it explains, or in `tmp/`:

   ```json
   { "title": "Projects belong to a company",
     "intro": "One line on what these pictures show.",
     "diagrams": [ { "kind": "flow", "title": "…", "nodes": [], "edges": [] } ] }
   ```

   Mark what is `new`, `changed` or `removed` when the picture is about a
   change. Give a diagram an `id` and other diagrams' parts can `link` to it.
3. **Render it:**

   ```bash
   node <this skill's folder>/scripts/render.cjs diagrams.json -o diagrams.html --open
   ```

   It exits 1 with the problem when a diagram can't be drawn (an edge to a
   node that doesn't exist, a link to a missing id) and warns when one will
   read badly (a web of lines). Fix and render again.
4. **Look at it** before handing it over: open the page, or screenshot it
   with a browser tool, and check each picture says its title at a glance.

`examples/showcase.json` uses every kind; render it to see what they look like.

## Saving and sharing

The page is one HTML file with every image, video and script inlined, so the
file itself is the thing to share: attach it, drop it in a drive, or publish
it as an Artifact where that tool exists (ask first; publishing is outward).

- **Save page** (top right) downloads that same single file, named from the title.
- **Copy image** and **Save PNG** under each diagram give a 2x PNG of just
  that picture, for pasting into a PR, a Linear card or a chat. Videos have no
  image buttons.
- Keep the JSON beside the HTML: it is the source, and re-rendering it is how
  a diagram gets changed. Don't hand-edit the HTML.
- Printing hides the buttons, so "Print to PDF" gives a clean document.

## For skills that draw with this kit

A skill that uses the kit names it in its `compatibility` line and resolves
it at run time, in this order: `$DIAGRAM_KIT_DIR`, the `diagram-kit` folder
beside the skill's real (symlink-resolved) folder, beside the folder it was
loaded from, then `~/.claude/skills/diagram-kit` and
`~/.agents/skills/diagram-kit`. If none has `scripts/diagrams.js` it stops
with an error saying to install `diagram-kit`; never fall back to drawing
without it. See `feature-review/scripts/lib/diagram-kit.cjs` and
`prebuild/serve.py` for the two implementations.

In the browser, `DIAG` exposes `render(d, md)` (a `<figure>`), `body(d)` (the
drawing only), `problems(d)` and `advice(d)` (what `render.cjs` checks),
and `png(d, md)` (a PNG data URL). Load `tokens.css` too unless the host page
already defines the colour tokens (`--paper`, `--ink`, `--rule`, `--pos`…).

## Gotchas

- `diagrams.js` is browser source that also runs under node (the checks).
  Keep it free of `require`, and never measure the DOM in layout: sizes come
  from character counts so node and the browser agree.
- `png()` paints through an SVG `foreignObject`. Images from another origin
  taint the canvas; inline them as data URLs (`render.cjs` does this for `src`).
- Clipboard writes need a secure context. From a `file://` page **Copy image**
  can fail where **Save PNG** works; say so instead of retrying.
