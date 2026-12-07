---
name: feature-review
description: >-
  Reviews a PR, commit, range, or branch as a feature first and code second, in a
  local HTML page whose comments post back to the PR as one GitHub review. Use when
  the user asks to review a PR or commit, review the feature or shape of a change,
  or re-review a PR after new pushes or after the author answers your comments:
  "review PR #123", "review this commit", "review the feature in PR #123",
  "re-review PR #123", "they addressed my comments on #123".
allowed-tools: Bash Read Write Edit Glob Grep AskUserQuestion
compatibility: Designed for Claude Code (or similar products). Requires the diagram-kit skill installed beside it (it draws every diagram). Posting to GitHub needs the gh CLI.
metadata:
  requires: [diagram-kit]
  author: rolemodel
  version: '3.15'
license: MIT
---

# Feature Review

Turns a diff into an offline HTML page that reviews a change in steps, with
comments that can be posted to the PR as one review:

1. **Understand**, in three steps. **Story**: what the PR's author said (a
   digest, their screenshots, the full description folded away), the feature,
   and its flow step by step with screenshots. **Checks**: how the app now
   behaves, lettered within each group, with potential concerns called
   out. These two are about the
   outcome and the concepts, in product language with no code in them (see
   `references/overview.md`). **Shape**: the technical picture: layers,
   objects, departures from the architecture, where the lines landed, with
   diagrams.
2. **Code**, in two modes switched in the header (or `r`):
   - **Recommendations** (the default): each reading-guide group as a short
     gist with its visuals (diagrams, screenshots, screen recordings) and the
     recommendations to add or ignore. Each one bundles the line comments
     it stands for, so a large change can be reviewed at this height.
   - **Code**: the diff, file by file, in reading-guide order, with diagrams
     next to the complex groups.
3. **Submit**: the summary, verdict, comments and feature concerns, posted as
   one review.

The emphasis is on the quality of the feature; the code is the fallback for
confirming it.

## Usage

`SKILL_DIR` is the directory this file was loaded from.

```bash
S="$SKILL_DIR/scripts"
node $S/build-review.cjs <commit-ish>                 # this commit vs its parent
node $S/build-review.cjs <base>..<head>               # or <base>...<head> from the merge base
node $S/build-review.cjs --pr <N|url|owner/repo#N>    # the PR's diff; comments can post to it
node $S/build-review.cjs <ref> --pr <N>               # a commit or range inside that PR
node $S/build-review.cjs <ref> --groups path.groups.json   # reading guide (below)
node $S/build-review.cjs <ref> --pr <N> --serve       # serve on localhost: Submit, and expanding context
node $S/build-review.cjs --pr <N> --since last        # re-review: only what changed since your last review
node $S/build-review.cjs --pr <N> --since <sha>       # ...or since any commit (falls back to last after a force-push)
node $S/build-review.cjs --pr <N> --no-threads        # skip loading the PR's existing review threads
node $S/build-review.cjs --pr <N> --no-description    # skip the PR description and its screenshots
node $S/pr-media.cjs --pr <N>                         # download the description's screenshots, to reuse as visuals
node $S/review-app.cjs --rev <sha> --name pr-<N> [--seed f.rb] [--as a@x,b@y]   # run the PR's app on a cloned DB (prints app: <url>)
node $S/build-review.cjs --pr <N> --serve --app-url <url>        # checks with `open` show the app in a side pane
node $S/build-review.cjs <ref> -o path.html --title "..." --event approve
git diff ... | node $S/build-review.cjs --stdin -o path.html
```

The script prints the output path on stdout (with `--serve`, the URL). Output
defaults to `tmp/review/<slug>.html` **relative to the current working
directory**, where the slug is a ticket ID from the commit or PR title (e.g.
`ABC-123`), `pr-<N>`, or the short SHA. In a repo that doesn't gitignore
`tmp/`, pass `-o` rather than leaving untracked files behind.

## Workflow

1. **Gather.** Work out the diff, the PR, and the intent from whatever the user
   gave you: PR, commit, range, branch, or ticket ID. Recipes for each are in
   `references/gathering.md`. Always look for a PR, because that decides
   whether the page can post comments. With a PR, read its description and run
   `node $S/pr-media.cjs --pr <N>` to download its screenshots for reuse.
2. **Load preferences and the project's review rules.** Read
   `~/.claude/feature-review/preferences.md`. If it doesn't exist, this is
   their first use: ask them (below) before continuing. Then run
   `node $S/review-guides.cjs` in the repo: it finds `REVIEW.md` at the root,
   fetches the shared guides it lists, and prints where each one is. Read
   `REVIEW.md` and every guide it prints. They are what you review against:
   recommendations should follow from them, and the project's rules win over
   the user's preferences on conflicts. No `REVIEW.md` is fine; review on
   general judgement. Format: `references/review-md.md`.
   Then run `node $S/decision-patterns.cjs`. If it prints a `pattern:`
   (something the reviewer declined in at least 70% of 5 or more
   recommendations), ask them with AskUserQuestion whether to add a line about
   it to their preferences file (offer: add it, as you phrase it from the
   declined and kept titles; not now; never). Edit the file only on "add it",
   under a `## Learned from your decisions` heading, with the date. Whatever
   they answer, run `node $S/decision-patterns.cjs --ack <key>` so it isn't
   asked again until five more decisions come in. Skip this step when
   building a page for someone else's review.
3. **Read the change** (`git show --stat`, the PR body or ticket, the diff, and
   the touched files at the head where the shape question needs them), then
   write `tmp/review/<slug>.groups.json`, in this order:
   - the **overview** first (author digest, feature, checks, feature
     overview, shape, diagrams): read `references/overview.md` for the
     format and what each part is for;
   - then the **reading guide**, with auto-reviews, a gist for each group
     (`summary`, `points`), and the **recommendations** that carry your
     comments: read `references/recommendations.md` for the format and how to
     fold comments into recommendations;
   - then **visuals**: a picture wherever one would explain faster than
     words (a group's gist, a recommendation, a feature step), mocked up in
     `html`/`svg` when there is nothing to capture, and screenshots or
     short screen recordings of any UI change, captured with Playwright or the
     Chrome extension (recipes in `references/recommendations.md`). Skip
     captures when the app can't run, and say so in the report.
   - then **the app**: whenever the change has behaviour a person can try,
     run the PR's app and give relevant checks an `open` path, so the reviewer
     checks it in the browser rather than taking the code's word for it (see
     **Trying it in the app**). This is the default, not an extra: skip it only
     when the app can't run here, and say why in the report.
4. **Build** with `--groups` (and `--pr`). Skip the overview and guide only for
   a diff small enough to read top-to-bottom, or if the user declines them. With `--pr` the
   build looks up the user's last submitted review on the PR (see
   **Re-reviewing** below) and prints a `re-review:` line.
5. **Open it.**
   - **If `FEATURE_REVIEW_NO_OPEN` is set** (the build prints
     `open: skipped (FEATURE_REVIEW_NO_OPEN)`), never run `open`: something
     else, such as a menu bar app, opens the page. Still build, still `--serve`
     in the background, and report the URL or path.
   - With a PR: run the build with `--serve` (and `--app-url <url>` when the
     app is running) **in the background** (Bash `run_in_background`), then `open` the URL it prints. The server exits after
     a successful submit, which notifies you; report the review URL and any notes
     it printed. The page itself moves on to a "Review submitted" screen.
   - Without a PR: `open <path>`, or, when the app is running, serve it with
     `--serve --app-url <url>` the same way so the checks get their links; the submit page offers Copy as Markdown,
     which the user pastes back to hand you their comments. Serve it the same
     way if they want to expand context around hunks (which reads files
     through the server).
6. **Report** the self-check, groups and overview lines, a one-line summary of
   the feature and of the shape (plus any departures you flagged), the PR (or that there isn't one),
   the `review-guides:` line (or that there is no `REVIEW.md`), the `ci:`
   line (say plainly if anything is failing), the
   recommendations (titles, and how many comments each bundles), the
   `media:` and `description:` lines, the app URL and which checks open in
   the browser (or, plainly, that the app didn't run and why), what you captured for the feature
   overview (or why nothing), the `threads:` and `re-review:` lines, the commit's file/line totals, and the
   list of auto-reviewed files with their one-line summaries so the user knows
   what they are trusting you on.

If the user hands back a review as pasted Markdown, act on it. A submitted
review is also saved as `tmp/review/<slug>.review.md` and `.review.json` next
to the page, attachments included (their paths are in the Markdown).

## First use: ask how they review

When `~/.claude/feature-review/preferences.md` is missing, ask with
AskUserQuestion, one round, up to four questions:

- **Grouping order**: follow the data flow (models, then callers, then UI);
  top-down (entry point first); tests first, as the spec; or by feature.
- **Tests**: next to the code they cover, or in their own group at the end.
- **Auto-review**: off; conservative (trivial and clearly unrelated only); or
  aggressive (any small mechanical change).
- **Suggested comments**: bugs and risks only; also style and naming; or none.

Write the answers into the template at `references/preferences-template.md`,
save it to `~/.claude/feature-review/preferences.md`, and tell the user where it
is so they can edit it. Don't ask again once it exists. If they'd rather not
answer, write the template with the defaults (data flow, tests with their code,
conservative, bugs and risks only) and carry on.

## The overview

The page opens on the overview when there is one (and afterwards on whichever
step the reviewer was last on). It has four parts, written by you under
`overview` in the groups file:

The Story and Checks steps (`author`, `feature`, `connection`) are about the
outcome and the concepts: write them in product language, with no class,
method, file or route names. The technical detail goes in the shape, the groups
and the recommendations.

- **Description** (`author`): your digest of what the author said
  and why, and where the code differs from it. The page adds the description's
  screenshots and the full text, folded away.
- **The feature**: what the change does, the behaviour before and after, and
  **feature checks**: behaviour for the reviewer to confirm, each marked Looks
  right or Concern. Concerns and their notes are added to the review summary.
- **Feature overview** (`connection`): how it all comes together. A short
  end-to-end summary, then the flow step by step: each step is what the user
  sees or does (with screenshots or recordings) and links the groups that do
  it; its checks show with it on the Checks step. Make it as visual as you can.
  With two or more steps it needs a **map**: one `"section": "connection"`
  diagram whose parts name their `step`; a small copy floats beside the steps,
  lit at the one being read, and opens as a step-by-step walkthrough
  (`references/overview.md`, "The map").
  Ring the parts of screenshots that matter with `marks`.
- **The shape**: the shape of this change (layers, objects, new dependencies,
  departures from the architecture instructions) and how it moves the shape
  of the codebase as a whole, always with a picture of it that marks what was
  added, changed and removed (often a `structure`; a `model` for a schema
  change, a `sequence` when the change is about who calls whom). Under it the page adds two computed
  blocks, from git: lines changed per area, and every touched file's length
  before and after.

Diagrams go in either part, on a group's gist, and on recommendations. Draw
the picture that's missing, in whatever form fits: `structure`, `sequence`,
`model` (records and their fields, for a migration) and `journey` (sketched
screens in order, for a UI change) are shortcuts, and hand-written
`html`/`svg` (with a sketching kit for mock screens, forms, notes, timelines
and bars) covers everything else. Full format, guidance and examples:
`references/overview.md`. Without an overview the page opens on the code, and
the Overview step shows only the computed shape.

## The reading guide

The groups of files in reading order, each with a one-line `why`, written next
to `overview` in the groups file. Lead with the group that explains the change;
mechanical fallout goes last. Shape the groups to the user's preferences file.
Files you leave out still render, in a trailing "Unsorted" group.

**Auto-review** a file (collapse it with a one-line summary so the reviewer can
skip it) only when it is small, incidental to the request, not a key file
(config, migrations, routes, auth, policies, security, public API, deletions),
and you found nothing wrong. Keep auto-reviewed lines well under a quarter of
the diff, and honor "off" in the preferences.

Format, the auto-review rules in full, and bare `suggestions`:
`references/reading-guide.md`.

## Recommendations

The code step opens on the Recommendations view, built from the guide: one
card per group with its `summary`, up to four `points`, its pinned diagrams and
media, and its files as chips (folded by default) that open the diff. Your
review comments live here as **recommendations**: one action each, which the
reviewer adds (its comments go into the review, or a general one into
the summary) or ignores. Each also has a few short sections (`context`,
`problem`, `proposal`, `tradeoffs`), one sentence each and two at most, in
plain words rather than code; its `kind` decides which. Each also takes a
`severity` (`blocking`, `should` or `nit`; none for a question), which the
build adds to its comments as a label. Your comments are a starting point:
add recommendations for anything else the reviewer should decide, with or
without comments behind them. A recommendation can
carry `visuals` (any diagram kind), `checks` (ids of feature checks it bears
on, which then show on it with their Looks right / Raise buttons; a concern
says yes to it), and a `principle` (the section of a shared guide it rests on,
copied into the page for the reviewer to read).
Inside a recommendation the reviewer can also accept, edit or dismiss each
comment on its own, and click its path to open the diff at that line.
Fold comments that ask for the same thing into one recommendation; it is not
one to one. Keep every card light: if a group needs more than a couple of
sentences, give it a diagram or a screenshot instead of more words.

Format, the media kinds (`image`, `video`) and how to capture them:
`references/recommendations.md`.

## Re-reviewing

With `--pr`, the build finds the user's last submitted review on the PR and
the commit it was made at:

- **Full page (default).** Files changed since that review get a "changed since
  your review" badge and a dot in the sidebar, and the sidebar has an **Only
  these** filter. The `re-review:` line says how many files changed, or that
  nothing has.
- **`--since last`** builds the page from that commit to the PR head instead, so
  only the new work is shown. Its slug ends in `-since`, so it doesn't overwrite
  the full page. If the branch was rebased since, the line says so: the diff then
  includes upstream changes too, and the full page with the filter is often the
  better read.

When the user asks to re-review, says the author has addressed or resolved
their comments, or the `re-review:` line reports changes on a PR they reviewed
before, offer the `--since last` page (or build it if that's
what they asked for). Reuse the earlier guide where files overlap.

**`FEATURE_REVIEW_SINCE=<sha>`**: when re-reviewing and this is set, build with
`--since $FEATURE_REVIEW_SINCE` instead of `--since last`. It is the head the
user last actually saw, which can be newer than their last submitted review.
If that commit is gone or no longer on the branch (a force-push), the build
falls back to your last review on its own and says so in the `re-review:`
line; report that. With no review to fall back to it fails: rebuild with
`--since last`, or the full page, and say why.

A re-review stays on the delta:

- **Lead with what changed since that commit**: a short summary of the new
  commits (`git log --oneline <since>..<head>`) and what they do, as the
  `author` digest or the start of the feature section.
- **Go through the earlier threads and comments** (the `threads:` line, the
  `last-review:` line's summary file, and your saved `tmp/review/<slug>.review.md`
  if there is one) and put one entry per thread you started, and per point in
  your last summary that asked for something, in the guide's `rereview` list: whether the new work
  addressed it, how, what is still open, a suggested reply, and a before/after
  `compare` when a picture shows the change faster than words. The page shows
  them as a **Re-review** section above "Across the change", with the comment,
  the replies since (each can get a reaction) and a response box that posts as
  a reply on the thread. The `rereview:` line says how many of your threads are
  covered; cover them all rather than repeating them as new comments. Format:
  `references/recommendations.md`.
- **Review only the delta.** Recommendations and checks are about the new
  changes; earlier code comes in only where the new work depends on it.

## Trying it in the app

Prefer checking in the browser. Reading the code says what should happen;
opening the page shows what does, so a review whose UI checks have no **Open in
browser** links is unfinished unless the app can't run. Checks about
something the browser can't show (a migration, a job, an API response, a
model rule) don't need one. For a Rails app with
Postgres 18, the Checks step opens the app beside the checks. Run `review-app.cjs` in the background: it checks the PR head out in a
worktree under `tmp/review/`, clones the development database copy-on-write
(`STRATEGY = FILE_COPY` with `file_copy_method = clone`), migrates it, runs
your seed file, starts `bin/dev`, and prints `app: <url>` (a proxy that lets
the page frame it). Write the seed as `tmp/review/<slug>.seed.rb` for
`bin/rails runner`: the records the checks need, and nothing about real users.
It signs the pane in by itself: pass `--as planner@x,client@y` for the users
the checks need (default: the first user), and give a check `as` to open it as
one of them. How to sign in is the project's own, in
`.feature-review/login.rb`, a `bin/rails runner` script that reads `REVIEW_AS`
(comma-separated emails) and prints `email<TAB>cookie name<TAB>value` per user.
Without one the runner assumes Rails 8 authentication. When that fails, read
how the app signs people in, write the script (for Devise with the cookie
store: `jar.encrypted[session key] = { 'warden.user.user.key' =>
User.serialize_into_session(user) }`), note it under an `## App` heading in
`REVIEW.md`, and ask the user before committing either, so the next review
reuses it. Give each check the browser can show an `open`
path (`"/plans"`), then build with `--serve
--app-url <url>`. Each check with a path gets **Open in browser**. The clone
fails if anything else is connected to the dev database: say so and ask the
user to stop their dev server. Submitting the review stops the runner, which
stops the app, drops the clone and removes the worktree; so does Ctrl-C on the
runner. With `--keep-alive` the page stays up and so does the app: stop the
runner yourself when the user is done. Skip all
this only when the app can't run (no Postgres 18, a setup that fails, a change
with nothing to try), and say so in the report. A subagent running this skill
follows the same default: "leave the page ready" still means served, with the
app.

## The page and submitting

The reviewer drives the page; `references/page.md` describes its steps, keys,
existing threads, expanding context, the submit page, and what
`submit-review.cjs` does with each comment. Read it when the reviewer asks how
something on the page works, or before reporting what a submit posted.

`submit-review.cjs` does the posting, and can be run by hand on a saved or
copied JSON: `pbpaste | node $S/submit-review.cjs - [--dry-run]`. Comments
GitHub would reject are moved into the review summary rather than failing the
whole review.

**Never submit on the user's behalf from the terminal unless they ask.** The
submit page is their approval step.

## Files

- `scripts/build-review.cjs`: builds the page, runs the self-check and guide validation.
- `scripts/decision-patterns.cjs`: what the reviewer keeps declining, from the decisions each served review logs (`lib/decisions.cjs`).
- `scripts/review-guides.cjs`: reads the repo's `REVIEW.md`, fetches the shared guides it lists through `gh` and caches them (`lib/review-guides.cjs`, shared with the build for principles).
- `scripts/pr-media.cjs`: downloads a PR description's screenshots and recordings (`lib/pr-media.cjs`, shared with the build).
- `scripts/serve-review.cjs`: localhost server for Save, Submit and `/api/file` (also runs standalone on a built page).
- `scripts/submit-review.cjs`: posts a review JSON through `gh`; `saveReview` writes the Markdown and JSON.
- `scripts/lib/events.cjs`: the optional event log and `FEATURE_REVIEW_NO_OPEN` check.
- `scripts/lib/diff-parse.cjs`: the one diff parser, used by all three and inlined into the page.
- `scripts/page/`: `style.css`, `highlight.js`, `markdown.js`, `app.js`, inlined into every page, with `diagrams.js` and `diagrams.css` from the `diagram-kit` skill (found by `scripts/lib/diagram-kit.cjs`; the build stops if it is missing).
- `scripts/page/img/shipit.png`: GitHub's `:shipit:` squirrel (75 px, from github.githubassets.com), inlined as a CSS variable for the Ship it button and the done screen.
- `scripts/page/fonts/`: Source Serif 4, Source Sans 3 and JetBrains Mono (latin subsets, SIL OFL 1.1), inlined into every page as base64. Each file carries its copyright notice and the licence text in its own metadata, so pages that embed them stay licensed.
- `references/overview.md`: the overview format (feature, checks, shape, diagrams) and how to write it.
- `references/recommendations.md`: group gists, recommendations, screenshots and recordings, and how to capture them.
- `references/review-md.md`: the `REVIEW.md` format for a project's review rules and shared guides.
- `references/reading-guide.md`: groups, auto-review and suggested comments.
- `references/gathering.md`: how to get from a PR, commit, range, branch, or ticket ID to a build.
- `references/preferences-template.md`: the per-user preferences file.
- `references/page.md`: the page's steps, keys, threads, submit page and posting rules.
- `references/developing.md`: constraints, the highlighter, and how to verify a change to the page.

## Hooks for other tools

Both are off unless set, so a plain run is unchanged:

- `FEATURE_REVIEW_NO_OPEN=1`: don't `open` the page (step 5).
- `FEATURE_REVIEW_EVENTS_DIR=<dir>`: the scripts append JSON lines to
  `<dir>/<owner>__<repo>__<pr>.jsonl` (PR reviews only), each with `ts`, `pr`
  and `repo`: `built` (`url` or null, `path`, `head_sha`, `rereview`,
  `since_sha`), `opened` (first load of the page in a server run),
  `submitted` (`review_url`, `commit_id`) and `server_exit`. A failed write is
  ignored (`scripts/lib/events.cjs`).

## Gotchas

- **The Node scripts must keep their `.cjs` extension.** Many repos set
  `"type": "module"` in `package.json`, which makes a `.js` file an ES module
  and breaks `require`.
- **Output lands in the current repo's `tmp/review/`.** In a repo that doesn't
  gitignore `tmp/`, pass `-o` rather than leaving untracked files behind.
- **GitHub has no API for uploading attachments.** `submit-review.cjs` saves
  them to `tmp/review/<slug>-attachments/`, puts `[attachment: name]` where
  they were, and says which to drag in on GitHub. Tell the user when they
  attach files.
- **GitHub won't let the author approve or request changes on their own PR.**
  The page only offers Comment there; don't try to work around it.
- **`file://` URLs are blocked for the Claude-in-Chrome tools**, and the
  sandbox may block `--serve` too. `open` in the user's own browser is the
  reliable route.
- **Changing the page?** Read `references/developing.md` first, and check
  the change in a browser, not only by reading the code.
