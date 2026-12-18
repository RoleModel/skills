# Diagrams

Slides draw their diagrams with the `diagram-kit` skill, which `serve.py`
loads from beside this skill, so prebuild, feature-review and diagram-kit
speak the same diagram language. Its `references/format.md` covers every
kind (flow, states, model, journey, timeline and more); this page covers
how slides use them. A diagram is
data: you describe the boxes and arrows, and it does the layout. There is no
Mermaid in the presenter, and the page works offline.

Every diagram has a `kind`, plus an optional `title` (shown as the block's
heading), `caption` (a line of plain text underneath) and `legend` (below).
The diagram should show what's actually in the code or the card, never what
you assume.

## When to draw one

Most slides don't need a diagram. Draw one only when the question turns on a
relationship the reader would otherwise have to hold in their head:

- **an order of events** (a race, a retry, two deploys): `sequence`
- **wiring between several things** (who calls what, what feeds what): `structure`
- **real geometry** (a plan view, a layout): `svg`
- **a before/after shape** (the `picture` slide, two approaches): `compare`

Leave it out when the `why` and the question already hold the whole gap: a
scope yes/no, a naming or modelling choice, a list of things to check. A
second test: would the teammate reach for the whiteboard to answer this? If
not, a diagram is noise. A slide without one opens its whiteboard blank.

The presenter always shows the diagram as the exact SVG, under the question
and above the notes, capped at 40% of the window's height (**Expand** opens it
full size). The whiteboard starts from an Excalidraw copy of it, which drops
the legend, layer bands, sequence lifelines and dividers, so anything the
teammate needs to redraw must be in the boxes, arrows and labels. `html`
diagrams don't convert.

## Which kind for which question

| The question is about | Usually | Why |
|---|---|---|
| The task as a whole (`picture`) | `compare` or `svg` | Before and after, or the real geometry of the problem |
| Which of two approaches | `compare` of the two options | Each option's objects, side by side |
| What changes | `structure` | The objects that change, in layers |
| Where the boundary sits | `structure` | The affected areas, with the in/out boundary coloured |
| What goes wrong | `sequence` or `structure` | The order in which things go wrong |
| What lands first | `structure` with layers such as `before`, `this card`, `after` | Related work in order |

Draw the slide's `why` inside the diagram: the node it names in amber
(`changed`), an assumed link as a dashed edge, or something going away as
`removed`. A reader should find the gap in the picture without reading the
`why` line.

## Colour: `status` and `legend`

Nodes and edges take `status`: `new` (green), `changed` (amber), `removed`
(red, dashed, struck through) or `same` (the default, plain). A legend appears
whenever more than one is used.

The default legend reads "new", "changed", "removed". Relabel it for the slide
with `legend`, so the colours say what the slide means:

```json
"legend": {"new": "In", "changed": "To discuss", "removed": "Out"}
```

The legend also relabels the small status tags above the boxes, and `same`
can be relabelled too (it reads "unchanged" by default). Use amber
(`changed`) for whatever the slide's question is about. `removed`
strikes its text through, so use it for things that go away or are excluded,
not for problems. Draw a problem as an amber node, or in `svg`.

## Telling arrows apart: `colorBy`

When several boxes each fan out to shared targets, the lines blur together.
Add `"colorBy": "source"` to the diagram (or to one side of a `compare`) and
each source box gets its own colour, shared by its border and every arrow
leaving it. It applies to plain (`same`) boxes and edges only, so status
colours still win.

## `structure`: boxes in layers

Layers run top to bottom in the order given. Keep it to about 12 nodes and
labels of about 30 characters; put detail in `sub` (a second line) or `note`
(a tooltip).

```json
{ "kind": "structure", "title": "Where the us? checks go",
  "layers": ["project", "gates"],
  "nodes": [
    { "id": "m", "label": "project.available_service_options", "layer": "project", "status": "new" },
    { "id": "a", "label": "ServiceOption#active?", "layer": "gates", "status": "changed" },
    { "id": "f", "label": "service_options_for_form", "layer": "gates", "status": "changed", "sub": "not on the card" }
  ],
  "edges": [["m", "a"], ["m", "f", "replaces us?"]],
  "legend": {"new": "Added", "changed": "To discuss"} }
```

An edge is `[from, to]`, `[from, to, label]`, `[from, to, label, status]`, or
`{"from", "to", "label", "status"}`.

## `sequence`: who does what, in order

```json
{ "kind": "sequence", "title": "Deploying one app alone",
  "actors": ["Roofs", "Builda"],
  "messages": [
    ["Roofs", "Builda", "GET /linked_configurations", "changed"],
    { "from": "Builda", "to": "Roofs", "label": "404", "reply": true },
    { "divider": "after both deploy" },
    ["Roofs", "Builda", "GET /linked_configurations"]
  ] }
```

`reply: true` draws a dashed return arrow, a message to the same actor draws a
loop, and `divider` separates phases.

## `compare`: two pictures side by side

`{"kind": "compare", "before": <diagram>, "after": <diagram>}`. Each side is any
other kind, and its `title` replaces the "Before"/"After" label, which makes it
good for two options as well as before and after.

Each side gets half the slide's column, so a side with four or more boxes
across one layer fails `diagramCheck()`. Keep about three across per side:
fold unchanged boxes into one ("4 existing scopes") and say the rest in a
`caption`.

## `svg` and `html`: anything else

Hand-written markup for real geometry (a plan view, a ladder, a platform),
layouts, tables or UI sketches. It renders in a shadow root and is static:
scripts and `on*` attributes are removed. Give an `<svg>` a `viewBox` and it
scales to fit.

Colours come from the page and follow its light, dark and high-contrast
themes: `var(--ink)`, `var(--ink-2)`, `var(--ink-3)` for text, `var(--rule)` /
`var(--rule-2)` for lines, `var(--paper)` / `var(--wash)` for fills,
`var(--link)` for an accent, and `var(--pos)` / `var(--pos-wash)` (green),
`var(--neg)` / `var(--neg-wash)` (red), `var(--warn)` / `var(--warn-wash)`
(amber). These are feature-review's names. The older `--text`, `--muted`,
`--border`, `--panel`, `--bg`, `--accent`, `--add-*` and `--del-*` still work.

Ready-made classes:

- **SVG strokes:** `.s-new`, `.s-old` (red, dashed), `.s-changed`, `.s-muted`,
  `.s-accent`. **Fills:** `.f-new`, `.f-old`, `.f-panel`, `.f-accent`. Text is
  already themed, and `.muted` greys it.
- **HTML:** `.row`, `.col`, `.grid` (set `--cols`), `.box` (with `.new`,
  `.changed`, `.removed`), `.arrow` (→), `.down` (↓), `.tag`, `.title`, `.muted`,
  `.small`, and plain `table`.

```json
{ "kind": "svg", "title": "Plan view: what each side view sees",
  "svg": "<svg viewBox='0 0 420 160'><rect x='170' y='40' width='120' height='80' class='f-panel s-muted'/><text x='196' y='85'>Platform</text><rect x='90' y='50' width='50' height='60' class='f-old s-old'/><text x='78' y='130' class='muted'>passive object</text><line x1='10' y1='80' x2='88' y2='80' class='s-old'/><text x='10' y='70' class='muted'>left view</text><line x1='410' y1='80' x2='292' y2='80' class='s-new'/><text x='350' y='70'>right view</text></svg>" }
```

## Checking

The presenter validates every diagram when the slide opens and shows any
problems (an unknown kind, an edge to a missing node) in red instead of the
diagram.

Diagrams shrink to fit the slide's column, and **Expand** opens one to
fill the window (a `compare` pair stays side by side there). Expand is for
looking closer, not a fix for a diagram that's too big, so render-check each
slide during prep: open it in the presenter and run `diagramCheck()` in the
page. It returns one entry per diagram:

```json
[{ "scale": 1.12, "crossings": 1, "readable": true }]
```

Fix any diagram where `readable` is false (it's shown below 90% of its
drawn size, or more than three pairs of arrows cross): split it into two,
drop boxes that don't bear on the question, or move detail into `sub` and
`note`. If several arrows share targets, try `colorBy` too.
