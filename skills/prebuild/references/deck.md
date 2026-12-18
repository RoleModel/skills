# deck.json

The presenter reads `~/.prebuild/<ISSUE-ID>/deck.json` and writes everything
the team adds to `board.json` next to it. Never edit `board.json` by hand
while a session is running. Check it with `serve.py <session> --check` after
every write.

```json
{
  "issue": {"id": "APP-123", "title": "Enable service options for AU projects", "tier": "4 pts · live"},
  "slides": [
    {
      "id": "quote-lines",
      "topic": "Quote lines for AU",
      "why": {"text": "Quote lines render inside the same form, so AU gets them too", "ref": "app/views/projects/_service_options_form.html.slim:6"},
      "question": "AU will see the whole card. Should they get quote lines?",
      "stance": {"text": "Fixed options only; quote lines wait for AU pricing", "from": "Owner"},
      "diagram": {
        "kind": "structure", "title": "What AU would see",
        "layers": ["card", "groups"],
        "nodes": [
          {"id": "card", "label": "Service options card", "layer": "card"},
          {"id": "fixed", "label": "Fixed options", "layer": "groups", "status": "new"},
          {"id": "lines", "label": "Quote lines", "sub": "AU?", "layer": "groups", "status": "changed"}
        ],
        "edges": [["card", "fixed"], ["card", "lines"]],
        "legend": {"new": "Yes", "changed": "To discuss"}
      },
      "board": "columns",
      "columns": ["In", "Out"]
    }
  ]
}
```

## `issue`

- `id`, `title`: from the card.
- `tier`: a short label for the header, e.g. `"8 pts · live"`.

## Each slide

The slide is a stage: why we're asking, a large centred question at a fixed
height, the owner's stance, the diagram if the slide has one, then the notes.
The note composer and a **Whiteboard** link are pinned to the bottom of the
window. Nothing else goes on it.

- `id`: a short kebab-case slug for the question, e.g. `checkout-source`.
  `picture` is reserved for the opening slide. The board's notes are saved
  under the id, so don't rename it mid-session.
- `topic`: two to four words. It labels the slide in the stepper.
- `why`: `{text, ref}`, one line saying what prep found that makes this worth
  asking, with its file or card ref. Required on every slide except
  `picture`. It's either:
  - a **gap**: a fact that could change the plan. It contradicts the card, or
    touches something the card never mentions (stale card text, hidden reach
    such as a shared form, a job or stored data, or related work that
    collides). The test: the owner would say "huh, I didn't account for that".
  - a **constraint** the question depends on: an acceptance criterion, an
    exclusion, or a rule from a breakdown (`"ref": "Breakdown (Sam)"`,
    naming who wrote it).

  If there's nothing to put here, there's no slide. A risk with no evidence
  isn't a `why`; put it on the board as an Open note instead.
- `question`: one question, pointed at the `why`.
- `stance`: optional `{text, from}`. The owner's own answer, from a
  breakdown or the explain-back, shown under the question so the teammate
  can push back on it. Allowed at any assist level, because it's a person's
  words, never Claude's. `from` names them: `"Owner"`, or `"Sam (breakdown)"`
  for a teammate's handed-off breakdown.
- `diagram`: optional, and left out unless it earns its place (see "When to
  draw one" in `diagrams.md`). Required on `picture`. A diagram-kit diagram;
  draw the thing the `why` points at inside it.
- `board`: what the team writes on.
  - `stickies`: a plain list
  - `columns`: one list per entry in `columns` (default `["In", "Out"]`).
    With two columns they're tinted green and red, unless `tones` says
    otherwise. Underneath is a plain **General notes** list for anything
    that fits no column; its notes have `"col": "General"`, so `seed` and
    `notes` can put things there too. Notes can be dragged between all of
    these by their ⠿ grip.
  - `risks`: items with likelihood and impact ratings (L, M or H)

  On every board, notes reorder and move by their ⠿ grip, and a note whose
  text ends in `?` is Open (editing the `?` away un-marks it; the **Open**
  button overrides until the `?` changes).
- `choices`: optional, for questions answered by picking: yes/no, A or B, or
  one of a short list. `[{"id", "label", "options"}]`, one entry per pick, so
  a slide can ask several (e.g. what each of `#`, `>` and `@` opens). Each
  shows as a row of buttons above the board; clicking the picked one again
  clears it. Picks save to `board.json` as `slides.<id>.choices.<choice id>`.
  The board stays, for the reasoning. Never pre-pick one, at any assist level.
  A set nobody picked counts as Open, so the live pass shows it.
  ```json
  "choices": [{"id": "fit", "label": "Orders search", "options": ["In this card", "Split out"]}]
  ```
- `consider`: `nudge` assist level only. A hint that stays hidden until someone
  opens it.
- `seed`: `strawman` assist level only. `[{"text", "col"}]`, shown as dashed
  drafts. A draft becomes a real note as soon as anyone touches it, or with ✓
  Keep. Drafts nobody touched are left out of the summary.
- `notes`: any assist level, but only for the owner's own words (from their
  BRAVE breakdown), such as risks and open questions. `[{"text", "col",
  "open", "from"}]`. These are real notes, not drafts, and each one shows its
  `from` label. The owner's answer to the slide's question goes in `stance`,
  not here.
