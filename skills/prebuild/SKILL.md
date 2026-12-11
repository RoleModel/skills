---
name: prebuild
description: >
  Run a pre-build session on a Linear card before implementation starts. The
  card owner and a teammate go through a short browser presenter together.
  Each slide turns one gap Claude verified in the card or code into one
  pointed question, with a diagram only where one helps, and gives the team a
  board for notes and whiteboard photos. Depth scales with the card's estimate. Afterwards
  Claude writes a short summary of decisions and open questions, and posts it
  to Linear only if asked. This is the teammate stage after brave-breakdown.
  Trigger when someone runs `/prebuild <ISSUE-ID>`, or says "prebuild this",
  "pre-build session", "let's talk this card through with <teammate>", "get a
  second set of eyes on this before I build it", "validate the approach with
  the team", or "walk my teammate through this card".
compatibility: Designed for Claude Code. Needs Linear MCP tools, python3 (for serve.py) and the diagram-kit skill installed beside it (serve.py stops if it is missing). Uses a browser pane and Granola tools when available. The presenter works offline.
metadata:
  requires: [diagram-kit]
  triggers: "prebuild, pre-build, second set of eyes, talk through a card, validate the approach, scope review, before building, pair on planning"
---

# Pre-build session

This skill gets two people talking about the same task, using real information.
Claude does the homework, and each slide turns one thing it found into one
question. The team discusses it and writes on the board, which sits right
under the question. Keep text short. Never hand the team a document to read.

Usage: `/prebuild <ISSUE-ID> [--assist interviewer|nudge|strawman] [--async]`

Phases: **Prep** (owner and Claude, in chat) → **Owner pass** (owner alone, in
the presenter) → **Live session** on what's still Open (owner and teammate, only
if needed) → **Wrap-up** (Claude) → **Share**.

## 1. Prep (owner and Claude, about 15 minutes)

### Gather
Read the card (title, description, estimate, labels, acceptance criteria), its
parent, its blocking and related cards, and the titles of the other cards in
its project; open only those that touch the same code. Then look at the code
the card touches (models, controllers, jobs, specs, and anything else that
uses them) on the branch the card will be built from, with
`git show "${ref}:path"`, never the working tree, which may be on other work.

### Look for a breakdown
Check whether anyone already broke this card down. Don't ask: look in this
conversation first, then the card's description and comments, for a write-up
with decisions, an approach and risks, whatever its heading. A teammate's
handed-off breakdown counts; label what you take from it with their name,
e.g. `"from": "Sam (breakdown)"`.

**When there is one, build from it:**
- Skip questions it already answers, and shorten the explain-back to "Built
  from your breakdown: <approach in a sentence>. Still right?", plus the
  Assumed and Gaps lists from Explain it back.
- Its approach and scope become the `stance` on the slide they answer, so the
  teammate can challenge them; its rules can be a slide's `why`.
- Its risks and open questions go on their boards as `notes` marked Open.
  They're a person's words, not Claude's, so this is allowed even in
  `interviewer` mode. Check each claim first (a PR it names may have merged
  since); leave out what's stale and say so in the explain-back.
- Spend prep on what it missed: stale card text, hidden reach, colliding
  work. Those are the gaps the teammate session is for.

**When there isn't one** and the card is 8 points or more, offer to run
`brave-breakdown` first. Don't insist.

### Size it
| Size | Session |
|---|---|
| 1–2 pts | No session. Ask "Anything surprising here?" in chat, then stop. |
| 4 pts | Picture + up to 2 question slides |
| 8 pts | Picture + up to 4 |
| 16–32 pts or `Epic` | Picture + up to 6. Consider splitting the card. |
| No estimate | Ask the owner to size it first. |

The owner may move the tier up or down by one. Record their reason.

### Explain it back
Before building anything, tell the owner what the task is, as you understand
it, in no more than three lines plus one diagram. Chat doesn't render
Mermaid. If you have a tool that draws inline visuals (such as `show_widget`),
you must draw the diagram with it. Only without one, draw it as plain text
with box-drawing characters, inside a code block:

```
Drawing set PDF ──┬──▶ Top
                  ├──▶ Front
                  ├──▶ Left ──▶ hidden by a passive object
                  └┄┄▶ Right?  (new, the card's ask)
```

Draw anything you assumed dashed (`┄` in text). Under the diagram, add up to
three bullets each, and leave a list out when it's empty:
- **Assumed:** what the summary relies on that neither the card nor the
  code confirms, e.g. "Archiving can be undone (the card doesn't say)".
- **Gaps so far:** what prep found that could change the plan (see `why` in
  `references/deck.md`), each with its ref.

Ask: "Is this the task, and are the assumptions right?" Correct it until they
agree. A corrected assumption can become a `why` where a question depends on
it, one still unsure becomes an Open note, and each gap is a candidate for a
question slide.

### Build the deck
Make the session folder `~/.prebuild/<ISSUE-ID>/` and write `deck.json` to it.
Read `references/deck.md` for the format before writing it.

Slides, in order:
1. **`picture`**: the task in one picture. The corrected explain-back
   diagram, before and after, with a `stickies` board for corrections. No
   `why`.
2. **Question slides**, one per gap, most plan-changing first, up to the
   cap. Find gaps by checking approach, scope, done when, risks and edge
   cases, and dependencies; these find questions but never name slides.
   `board`: `columns` to sort things (In / Out), `risks` to rate them,
   otherwise `stickies`. A yes/no, A-or-B or pick-one question gets
   `choices` as well, so the team clicks an answer and notes the why.

Rules for slides:
- **No gap, no slide.** Every question slide has a `why`: a gap, or a
  constraint the question depends on. Fewer gaps than the cap means fewer
  slides; tell the owner, and offer to skip the session if there are none.
- **One question per slide.** Point it at the `why`, e.g. "Which of these…",
  "What breaks if…". Never ask anything as vague as "Any thoughts on scope?".
- **A diagram only when it earns its place** ("When to draw one" in
  `references/diagrams.md`; read it first). Most question slides have none;
  `picture` always does. Render-check each with `diagramCheck()`: start the
  server now for this, before the deck review.
- **No fact lists or prose.** Background no question needs stays out.

### Assist level
Use `--assist` if given. Otherwise use `assist:` from `~/.claude/prebuild.yml`.
If neither is set, use `interviewer`.
- **`interviewer`** (default): verified findings and diagrams only, nothing
  pre-filled. **`nudge`**: one hidden "Did you consider…" hint per slide
  (`consider`). **`strawman`**: draft answers on the boards (`seed`).
- At any level, the owner's or a breakdown's words can go on as `stance` and
  `notes`.

### Owner reviews the deck
Open `http://localhost:8765/?feedback`. A banner marks it as deck review: the
slides work exactly as in the pass, but answers aren't saved, and a blue box
on each slide takes feedback (what to cut, reword or regroup). The owner then
presses **Send feedback** or **Approve the deck** on the last
slide. Wait with `serve.py <session> --wait feedback` in the background. On
exit, read `board.json`: `review` is `polish` or `approved`, and
`feedback.<slide id>.notes` holds the feedback (`_wrapup` is deck-wide).
To polish, rewrite `deck.json` and keep each slide's id; the page reloads,
clears the feedback on the slides you changed, and you wait again. Once it's
approved, the same page becomes the owner pass.

## 2. Session: owner pass first, then live on what's still Open

Start the server in the background, if the render check hasn't already:

```bash
python3 <this skill's folder>/serve.py ~/.prebuild/<ISSUE-ID> --port 8765
```

If port 8765 is taken, pick another and use it in the URLs below.

### 2a. Owner pass (async, owner alone)
Approving the deck moves the page to `http://localhost:8765/`; otherwise open
it in your client's browser pane if it has one, or with `open` if not. Tell the owner to go through every slide alone, answer
what they can on the boards, write anything they can't settle as an **Open
question** (a note ending in `?` is one), and press **I'm done** on the
wrap-up slide. Everything saves as they go. The whiteboard is in
`references/whiteboard.md` if they ask. Then run `serve.py <session> --wait
owner` in the background; it exits when they press it. Saying "done" in chat
works too.

### 2b. Live session, only if something is Open
Read `board.json` and count the Open notes per slide, ignoring untouched
drafts. If none are Open, say so and go straight to wrap-up. Otherwise list
them in chat (slide and note, one bullet each) and ask whether to run a live
session with a teammate now or wrap up with them as open questions. With
`--async`, skip the question and wrap up.

For a live session, open `http://localhost:8765/?open`. It shows only slides
with Open notes, with settled notes dimmed. Tell them to talk through each
one, turn **Open** off and add the answer once it's settled, and press
**I'm done** at the end (wait with `--wait live`). Anything still Open
becomes an open question. If they use Granola, it's worth recording. Then
stay quiet unless asked directly.

## 3. Wrap-up (Claude)

1. Read `~/.prebuild/<ISSUE-ID>/board.json` (each slide's notes and
   `choices` picks, plus the wrap-up's "Anything missing?" notes under
   `slides._wrapup`), and look at every image in
   `photos/`. Describe what each whiteboard photo shows (boxes, arrows, lists)
   and fold that in. For every `whiteboards/<slide>.excalidraw`, compare it
   with its `.seed.excalidraw` as `references/whiteboard.md` describes, and
   fold in what the team added, crossed out or moved.
2. **Granola** (only if you have Granola tools): ask the owner whether the
   meeting was recorded. If it was, find it (search by the card title or the
   session time) and pull in decisions or concerns that never reached the
   board. If the notes aren't ready yet, say so and carry on.
3. Redraw the picture diagram with the team's corrections applied.
4. Stop the server.

Write the summary in the format in `references/summary.md`, and always save
it to `~/.prebuild/<ISSUE-ID>/summary.md`. It stays on the owner's machine,
so this isn't sharing.

## 4. Share

Show the summary in chat, then ask once: **Post to Linear** (as a card
comment), **Copy as Markdown** (`pbcopy < summary.md` on macOS, else give its
path) or **Keep it here**. List **Keep it here** first in live mode, **Post to
Linear** first in async mode. Never post without an explicit yes. Once the
owner has chosen, the skill is done.

## Gotchas

- In zsh, `"$ref:app/…"` reads `:a` as a modifier on `$ref`. Write
  `"${ref}:app/…"`.
- Each side of a `compare` gets half the column, so keep about three boxes
  across per layer per side, or it fails `diagramCheck()`.

If someone wants to share the notes before the summary exists, the
presenter's wrap-up screen has its own **Copy as Markdown** button.
