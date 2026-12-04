# Diagram format

**Draw the picture that's missing.** Wherever a reader would have to build an
image in their head from your words, draw it for them instead. There is no
quota and no required form: a diagram is any picture that makes a section
quicker to understand, and the right one is whatever suits that section.

- **Mock what you can't capture.** No screenshot of the new dialog, the PDF
  page, the email, the error state? Sketch it: a rough screen with the changed
  part outlined beats a paragraph describing it. Same for a before/after of a
  screen when only one side can be captured.
- **Draw the data, not just the code.** A record before and after the
  migration, the rows a query now returns, the JSON a request sends, a
  permissions matrix: a small table or a pair of boxes says it at a glance.
- **Draw time.** What happens on save, which job runs when, the order of
  retries: a timeline or a sequence.
- **Draw space.** Geometry, layout, positions, sizes: an SVG with the real
  shapes, old dashed and new solid.
- **Draw amounts.** A query count that drops, a file that doubles, a limit
  that moves: a few bars.
- **Draw the argument.** A risk or a proposal as a picture: the two paths that now disagree, the box that has two jobs, the
  case nobody handles marked with a pin and a note.

Boxes, lines, arrows, labels and notes in any arrangement are fine. Mix forms in
one picture when that's clearer (a sketch of a screen with a note pointing at
the button, next to the request it sends). The `structure` and `sequence`
kinds are shortcuts for two common shapes, not the menu; reach for `html` or
`svg` whenever they don't fit. Keep each picture to one idea, with a title
that says what to notice, and let the caption carry anything it can't show.

Every diagram has `kind`, an optional `title` (say what to notice) and
`caption` (a little Markdown: bold, italic, code, links), and an optional `id`
so other diagrams can link to it. The page draws them in order, one after
another; hovering a box or line in a drawn diagram traces what it connects to.

Screenshots and screen recordings are diagrams too: `{"kind": "image" | "video",
"src": "<file>"}`, with `src` relative to the JSON file; the render inlines
them so the page works offline. Ring the parts that matter with `marks`.

### Parts: steps, pins and marks

Every part of a diagram (a node or edge, an actor or message, a table row, a
timeline event, a mark) can carry:

- `step`: the step it appears in when the diagram builds (a number, or a
  list). See "Diagrams that build".
- `pin`: a number drawn on the part, so prose can say "the button at ②".
- `status`: `new`, `changed`, `removed` or `same`, on every kind, with one
  legend.

Hovering a box traces it: its lines and neighbours light up, and a line under
the picture names it, its `note`, and
what it connects to. Hovering a line lights its two ends. The render fails on a
step that doesn't exist.

**Marks** go on an `image`, `video`, `html` or `svg` diagram:
`"marks": [{ "x": 38, "y": 42, "w": 22, "h": 6, "status": "new", "pin": 1, "label": "Organization: new" }]`.
`x`, `y`, `w` and `h` are percent of the picture; leave out `w` and `h` for a
point. Ring the part that matters with a mark instead of drawing a box into the
screenshot. Marks stay on when the picture opens full size. On an `html` or
`svg` sketch, a mark can name its target instead of coordinates,
`{ "at": ".ui-select", "pin": 1, "label": "New" }`, and is placed around that
element. In a sketch, any element can also carry `data-step="2"` directly.

Pitch a diagram at its reader: for people who use the product, what they
see, do and what happens to their data; for developers, the code's shape.

### Diagrams that build

Any diagram whose parts carry `step` builds: it shows whole, with its steps as
breadcrumbs under it, and moves through them in place. At each step that step's
parts draw in, earlier ones stay faint and later ones are hidden. Name the
steps with `"stages": ["Today", "Review is added", ...]`; without them
they read "Step 1", "Step 2". Use it to tell a change in order: what exists
today, then each thing the change adds.

### A flow that builds

Tell a feature end to end in order: tag each part with the first step it
matters in, and name the steps. An edge with no `step` appears with the later
of its two ends; a part with no step is context, always faint.

```json
{ "kind": "flow", "title": "Starting a project for a company", "stages": ["Open", "Pick", "Save"],
  "nodes": [
    { "id": "open", "label": "Opens New Project", "shape": "start", "step": 1 },
    { "id": "pick", "label": "Picks the company", "status": "new", "step": 2, "pin": 1 },
    { "id": "many", "label": "In more than one?", "shape": "decision", "step": 2 },
    { "id": "save", "label": "Project saved to that company", "status": "changed", "step": 3 },
    { "id": "done", "label": "Sees it in the list", "shape": "end", "step": 3 }
  ],
  "edges": [["open", "many"], ["many", "pick", "yes"], ["many", "save", "no"], ["pick", "save"], ["save", "done"]] }
```

### `flow`: steps and decisions

`nodes` with an optional `shape` (`step`, the default; `decision`, a diamond;
`start` and `end`, pills) and `edges` as in `structure`. There are no layers:
each node is placed by its longest path from a start, so the flow reads top to
bottom, and an edge back to an earlier node (a retry, "back to edit") climbs
instead of tangling the order.

### `states`: a state machine

`states` (strings or `{ id, label, status, initial, final }`) and
`transitions` (`[from, to, label, status]`), laid out like a flow with each
state as a pill. Mark a new state or transition `new`, and one that goes away
`removed`.

```json
{ "kind": "states", "title": "A project's status",
  "states": [{ "id": "draft", "label": "Draft", "initial": true }, { "id": "review", "label": "In review", "status": "new" }, "Active", { "id": "closed", "label": "Closed", "final": true }],
  "transitions": [["draft", "review", "submit", "new"], ["review", "Active", "approve", "new"], ["review", "draft", "send back", "new"], ["draft", "Active", "publish", "removed"], ["Active", "closed", "close"]] }
```

### `table`: a matrix with changes marked

`columns` and `rows`; a row is a list of cells or `{ "cells": [...], "status" }`,
and a cell is a value or `{ "v": "Edit", "was": "View", "status": "changed" }`.
The first cell heads its row. For who can do what, prices by plan, settings by
environment.

### `timeline`: events in order

`events`: strings or `{ "label", "at", "note", "status", "pin" }`, along a line
left to right. For what happens on save, a job's retries, a rollout.

### `structure`: objects in layers

The `code-shape` format. Layers run top to bottom in the order given; nodes
are boxes, edges are arrows. Keep it under about 15 nodes.

```json
{ "kind": "structure", "title": "Where rotation lives now",
  "layers": ["editor", "figures", "model"],
  "nodes": [
    { "id": "ed", "label": "DrawingEditor", "layer": "editor" },
    { "id": "rh", "label": "RectangleFigure", "layer": "figures", "status": "changed", "sub": "handlesAt()", "note": "tooltip" },
    { "id": "rot", "label": "RotationHelper", "layer": "model", "status": "new" },
    { "id": "old", "label": "pivotAtCorner", "layer": "figures", "status": "removed" }
  ],
  "edges": [["ed", "rh", "rotate"], ["rh", "rot", "uses", "new"], { "from": "ed", "to": "old", "status": "removed" }] }
```

**Keep it readable.** A structure diagram shows how to read the
change, not every dependency. Keep every box the change adds, changes or
removes, but draw only the lines that explain how they fit: aim for fewer
lines than boxes. When several paths run through the same layers (each screen
reaching its own controller, policy and model), give each path a `step` so the
diagram builds one path at a time instead of showing a web. A line that skips a
layer usually means a box is in the wrong layer. The render warns when a diagram
has many more lines than boxes, or several lines that skip layers.

`status` on nodes and edges is `new` (green), `changed` (amber), `removed`
(red, dashed) or `same` (default), shown as a dot in the box. Drawing removed
and new parts in one diagram is usually the clearest way to show a shape
change. Lines are routed, not curved: each runs across the gap between two
layers on its own track, and a line that skips a layer drops through a clear
lane between that layer's boxes. Lines meeting at a box join into one trunk
with one arrowhead, and each box is placed under the boxes it connects to. Order nodes in a layer roughly as you'd like
them; the layout reorders them to cut crossings.

### `sequence`: who calls whom, in order

```json
{ "kind": "sequence", "title": "Rotating a shape",
  "actors": ["User", "Editor", { "id": "Fig", "label": "RectangleFigure", "status": "changed" }],
  "messages": [
    ["User", "Editor", "drags the rotate handle"],
    ["Editor", "Fig", "rotate(angle, centre)", "changed"],
    { "from": "Fig", "to": "Editor", "label": "new bounds", "reply": true },
    { "divider": "on mouse up" },
    ["Editor", "Editor", "autosave"]
  ] }
```

`reply: true` draws a dashed return arrow; a message to the same actor draws a
loop; `divider` separates phases.

### `compare`: before and after

`{ "kind": "compare", "before": <diagram>, "after": <diagram> }`, side by side.
Each side is any other kind, its `title` replaces the "Before"/"After"
label. If a change is better told in steps
than as two states, draw one diagram that builds instead.

### `model`: records and what they point at

For a migration or a new table: each record a card of its fields, and a line
from each reference field to the record it points at. Records others point at
stand on the left.

```json
{ "kind": "model", "title": "Projects now belong to a company", "entities": [
  { "id": "company", "label": "Company", "status": "new",
    "fields": [{ "name": "id", "key": "pk", "type": "bigint" }, { "name": "name", "type": "string" }] },
  { "id": "project", "label": "Project", "status": "changed", "fields": [
    { "name": "company_id", "to": "company", "status": "new" },
    { "name": "visibility", "type": "enum", "was": "boolean", "status": "changed" },
    { "name": "user_id", "type": "bigint", "status": "removed" } ] }
] }
```

A field takes `type`, `key: "pk"`, `to` (the record it points at, which draws
the line), `was` (its old type, struck through) and `status`. `links` adds a
line between two records with no field behind it. Show the fields a reader
needs, not every column.

### `journey`: the screens a person moves through

A storyboard: sketched screens left to right, each arrow saying what the
person does to reach the next. Better than a flow when the change is to what
people see.

```json
{ "kind": "journey", "title": "Starting a project in a second company", "screens": [
  { "title": "Projects", "then": "clicks New project", "html": "<div class='screen'><div class='body'>…</div></div>" },
  { "title": "New project", "status": "new", "then": "picks Acme, saves", "html": "…" },
  { "title": "Warehouse", "status": "changed", "note": "The company shows under the title.", "html": "…" }
] }
```

Each screen's `html` uses the sketch classes below. `then` labels the arrow to
the next screen; `width` (default 230) sizes a screen; `step` makes it build.

To make it clickable, give screens an `id` and mark an element in a screen's
sketch with `data-next="<screen id>"` (the button the person presses). The
marked parts are outlined; clicking one shows that screen on its own, larger.
Its screens are then its steps: breadcrumbs under it name each screen, with
All screens first, and follow the clicks (so leave out `step` and
`stages`). Nothing runs: it only moves between the screens
you drew, so it shows the path, not behaviour the code may not have. Use it
when the app couldn't be recorded or the path spans several screens; a
recording of the real app is better when there is one.

### `html` and `svg`: anything else

Hand-written markup in `html` or `svg`: UI mockups, records and tables,
timelines, geometry, state machines, annotated sketches, little charts, or
anything else. It renders in a shadow root, so it can't break the
page, and it is static: `<script>` and `on*` attributes are removed. The page's
colour variables inherit, so use them and it works in light and dark mode:
`var(--text)`, `var(--muted)`, `var(--border)`, `var(--panel)`, `var(--bg)`,
`var(--accent)`, `var(--add-b)` / `var(--add-bg)`, `var(--del-b)` / `var(--del-bg)`.

Ready-made classes:

- Layout: `.row` (flex row), `.col`, `.grid` (set `--cols`), `.box` (with
  `.new`, `.changed`, `.removed`), `.arrow` (→), `.down` (↓), `.tag`, `.title`,
  `.muted`, `.small`, `.add`, `.del`, `.accent`, plain `table`.
- Sketching:
  - `.screen` with a `.bar` (window title) and a `.body`: a rough app window.
    Inside it, `.ui-btn` (`.primary`), `.ui-input`, `.ui-line` (a grey text
    placeholder; set `--w`), `.ui-img` (an image placeholder).
  - `.hl` outlines what to look at (`.hl.new`, `.hl.removed` recolour it);
    `.ghost` fades something that isn't there yet or is going away; `.cross`
    marks a removed value in red.
  - `.note`: a sticky note; `.pin`: a numbered dot to tie a spot to a note.
  - `.timeline`: its children become points on a line (`.new`, `.removed`,
    `.ghost` colour the dot).
  - `.meter`: a three-column grid of label, `<i style="--v:40%">` bar, value,
    for amounts before and after.
- More of the app:
  - Frames: `.screen.browser` (its `.bar` shows `data-url`), `.phone` with a
    `.body` (set `--w`, `--h`).
  - Controls: `.ui-select`, `.ui-check`, `.ui-radio`, `.ui-toggle` (add `.on`),
    `.ui-tabs` and `.ui-nav` (children, one `.on`), `.ui-menu`, `.ui-chip`,
    `.ui-avatar`, `.ui-badge`.
  - Content: `.ui-card`, `.ui-empty`, `.ui-banner`, `.ui-toast` (`.new`,
    `.removed`), `.ui-table` (rows take `.new`, `.removed`, `.changed`).
  - Overlays: `.scrim` around a `.modal`; `.click` puts a pointer on an
    element, `.cursor` is a pointer on its own.
- Forms, navigation and mail:
  - Forms and feedback: `.ui-field` (a label over a control; `.error` with a
    `.ui-error` line, or a `.ui-hint`), `.ui-textarea`, `.ui-search`,
    `.ui-date`, `.ui-upload`, `.ui-slider` and `.ui-progress` (set `--v`),
    `.ui-spinner`, `.ui-skeleton` (set `--w`, `--h`), `.ui-tooltip`.
  - Navigation and layout: `.ui-crumbs`, `.ui-pager` and `.ui-stepper`
    (children; one `.on`, earlier ones `.done`), `.ui-header` (a `.title` and
    actions), `.ui-app` (a `.ui-nav` beside the main area), `.ui-drawer`,
    `.ui-list` (rows take `.new`, `.removed`, `.changed`, `.on`), `.ui-link`,
    `.ui-kbd`, `.ui-bars` (`<i style="--v:40%">` bars).
  - `.email` with a `.head` (label and value pairs) and a `.body`.
- Data, as a person would see it:
  - `.record` with a `.title` and `<div><span>Label</span><span>value</span></div>`
    rows (`.new`, `.removed`, `.changed`).
  - `.flow` (`.flow.v` vertical) draws arrows between its children; `.state` is
    a state pill, so a `.flow` of `.state`s is a small state machine.
  - `.split`: two children labelled Before and After.
- SVG, for drawing by hand:
  - Strokes `.s-new`, `.s-old` (red dashed), `.s-changed`, `.s-muted`,
    `.s-accent`, and styles `.s-thick`, `.s-dash`, `.s-dot`; `.ghost` fades.
    A bare `<line>` or `<polyline>` is drawn in the muted colour.
  - Fills `.f-new`, `.f-old`, `.f-panel`, `.f-accent`, `.f-hatch` (an area
    that's gone or not allowed) and `.f-grid` (a background grid).
  - Arrows: `.to` (a head at the end), `.both`, `.move` (a dashed accent arrow
    for something that moved); add a stroke class to colour the head.
    `.dim` is a measurement with end ticks.
  - Points: `.pt` (a dot; `.new`, `.old`, `.accent`), `.handle` (a square
    grip), `.origin` (draw a circle and two short lines with it for a
    crosshair).
  - Text is themed; `.lbl` gives a label a halo so it reads over lines
    (`.new`, `.old`, `.accent`), `.mono` for numbers.
  - Give the `<svg>` a `viewBox`; it is drawn at the viewBox's width (so
    12px text stays 12px) and shrinks to fit a narrow window. Size the
    viewBox to the size it should show at, around 500–800 wide.

```json
{ "kind": "svg", "title": "Shape rotated 90°",
  "svg": "<svg viewBox='0 0 220 120'><rect x='20' y='20' width='60' height='40' fill='none' class='s-old'/><rect x='110' y='30' width='40' height='60' class='f-new s-new'/><circle cx='130' cy='60' r='3' class='f-accent'/><text x='20' y='110' class='muted'>old pivot: corner · new pivot: centre</text></svg>" }
```

For drawing domain geometry (a floor plan, a shape, a row of points), an SVG
like this beats any box diagram: show the actual before and after positions.

A mocked screen, for a dialog you couldn't capture:

```json
{ "kind": "html", "title": "Archiving now asks first", "caption": "Sketch; the app wasn't running.",
  "html": "<div class='row' style='align-items:flex-start'><div class='screen' style='width:260px'><div class='bar'>Archive project?</div><div class='body'><div class='ui-line' style='--w:90%'></div><div class='ui-line' style='--w:70%'></div><div class='row hl new' style='justify-content:flex-end'><span class='ui-btn'>Cancel</span><span class='ui-btn primary'>Archive</span></div></div></div><span class='note'><span class='pin'>1</span> New: Cancel is the default, so Enter no longer archives.</span></div>" }
```

A record before and after, and a timeline:

```json
{ "kind": "html", "title": "What a re-sync does to an order",
  "html": "<div class='grid'><table><tr><th>status</th><td>shipped</td></tr><tr><th>synced_at</th><td class='cross'>2 days ago</td></tr></table><table><tr><th>status</th><td>shipped</td></tr><tr><th>synced_at</th><td class='add'>now</td></tr></table></div><div class='timeline' style='margin-top:12px'><div>Webhook arrives</div><div class='new'>Lock the order</div><div>Update</div><div class='ghost'>Email (skipped)</div></div>" }
```

### Linking diagrams

Give a diagram an `id`, and any part of another diagram can open it: add
`"link": "data"` to a node, record, field, screen, row or event, or
`data-link="data"` to an element in a sketch. `"link": "data#project"` also
flashes the part with the id `project` (a node's or record's `id`, a screen's
`id`, or `data-id` in a sketch). Clicking scrolls to the target. Link pictures that explain
each other: a step in the flow to the screen it shows, a screen to the records
it saves. The render fails on a link to an id that doesn't exist.

