# Running the presenter

`serve.py` serves the presenter from the session folder. Each pass ends
when someone presses a button in the page, which writes a flag to
`board.json`; `serve.py <session> --wait <stage>` blocks until it appears,
so run it in the background and carry on when it exits. Saying "done" in
chat works too.

## Deck review (`?feedback`)

`http://localhost:8765/?feedback`. A banner marks it as deck review: the
slides work exactly as in the pass, but answers aren't saved, and a blue box
on each slide takes feedback (what to cut, reword or regroup). Steps with
feedback get a blue dot. The owner presses **Send feedback** (disabled
until there is some) or **Approve the deck** on the last slide.

Wait with `--wait feedback`. On exit, read `board.json`: `review` is
`polish` or `approved`, and `feedback.<slide id>.notes` holds the feedback
(`_wrapup` is deck-wide).

To polish, rewrite `deck.json`, keeping each slide's id, and run
`--check` again. The page reloads, rings the slides you changed in blue so
the owner knows what to look at again, and clears their feedback. Wait
again; a flag older than `deck.json` doesn't count. Once it's approved, the
same page becomes the owner pass.

## Owner pass (`/`)

Approving the deck moves the page to `http://localhost:8765/`; otherwise
open it in your client's browser pane if it has one, or with `open`. Tell
the owner to go through every slide alone, answer what they can on the
boards and choice buttons, write anything they can't settle as an **Open
question** (a note ending in `?` is one), and press **I'm done** on the
wrap-up slide. Everything saves as they go. The whiteboard is in
`whiteboard.md` if they ask. Wait with `--wait owner`.

## Live session (`?open`)

Read `board.json` and list, per slide, the Open notes (ignoring untouched
drafts) and any `choices` set nobody picked. If there are none, say so and
go straight to wrap-up. Otherwise list them in chat (slide and item, one
bullet each) and ask whether to run a live session with a teammate now or
wrap up with them as open questions. With `--async`, skip the question and
wrap up.

For a live session, open `http://localhost:8765/?open`. It shows only
slides with Open notes or unpicked choices, with settled notes dimmed. Tell
them to talk through each one, turn **Open** off and add the answer once
it's settled, and press **I'm done** at the end (wait with `--wait live`).
Anything still Open, or still unpicked, becomes an open question. If they
use Granola, it's worth recording. Then stay quiet unless asked directly.

## Sharing before the summary

If someone wants to share the notes before the summary exists, the wrap-up
slide has its own **Copy as Markdown** button.
