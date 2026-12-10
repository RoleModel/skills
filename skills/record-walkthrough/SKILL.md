---
name: record-walkthrough
description: Records a short walkthrough video of a flow in a Rails app — seeds the data with factories, drives the screens in a :recording system spec with a visible gliding cursor, and checks the MP4 with a contact sheet and full-size frames. Use when the user says /record-walkthrough, asks for a screen recording, demo video, or walkthrough of a flow ("record this flow", "make a video of the invite flow", "can you record a demo for the PR"), or agrees to a recording for a PR. Takes an optional description of the flow; otherwise derives it from the branch, the linked issue, and the diff.
---

# Record a walkthrough

The video is watched once by a reviewer who wants every screen of the feature, in order, with no
dead time. `ruby <this skill's folder>/scripts/record --help` shows the spec format and the
helpers; this skill covers what to put in the spec and how to check the result.

When you are opening a PR rather than answering a request for a video, ask before recording, and
offer it only when the change is a multi-step flow a screenshot can't show.

## 0. Check the app

The scripts run from this skill's `scripts/` folder; nothing is copied into the app. The app needs
RSpec system specs, Node.js, and `ffmpeg` (`brew install ffmpeg`). An app on Selenium or Cuprite
still records: `record` wraps its Gemfile in `tmp/recordings/.bundle/` with
`capybara-playwright-driver` added, leaving the app's Gemfile and lockfile alone, and installs the
matching Playwright Chromium through npx. Animations play even where the app's specs turn them off.
Run every command below from the app's root.

## 1. Decide what the video shows

- Take the flow from the user's words. Otherwise read the issue named in the branch and
  `git diff $(git merge-base HEAD main)` for the screens that changed.
- List the screens in the order a user meets them, and who is looking at each (for example member
  and admin). Include each alternate outcome (approve and deny, success and error) once.
  That list is the script; leave out anything not on it.
- Find the system specs that already drive these screens (`grep -rln "<button text>" spec/system`).
  Their setup and click sequence are the starting point.

## 2. Write the spec

Write `tmp/recordings/<slug>_spec.rb`, tagged `:recording`, with a short slug of the feature so
walkthroughs for different PRs sit side by side. It runs as a system spec, so factories, sign-in
helpers, and everything in `spec/support/` work. `show_panel` waits for `[role=dialog]`; pass the
app's panel or modal selector if it uses something else. Every `click` glides the cursor to its target
and ripples; nothing else is needed for clicks. Animations play, so panels slide in as a user sees
them.

Data:

- Give every person, user, and account a fixed, recognisable name. Check where the name shown on
  screen comes from: if it's an associated record (a profile, an identity), set the name there too,
  or the video shows a random factory name.
- Seed an alternate path as a separate record already in the right state (a second person whose
  request is waiting to be denied) rather than replaying the flow.
- Add one or two unrelated rows to lists, so a list screen doesn't look empty.
- Grant each actor the permissions to see every screen, including read permissions for history and
  audit tabs.

Pacing:

- Hold 1.2s on an ordinary page (`pause`), 1.8s on a new panel or modal (`show_panel`), and 2–2.5s
  on a result and at the very end (`linger_on`).
- Don't pause between clicks inside one form, and don't scroll around for show.
- Use `type_into` where the typed value matters to the story; `fill_in` pastes it instantly.

Don't rescue a failing step: the video must show what really happened.

## 3. Record and check

Run `ruby <this skill's folder>/scripts/record tmp/recordings/<slug>_spec.rb`. On failure it prints the spec failure; fix the spec
and rerun.

Read the contact sheet, then the frames. Check that every screen on the list from step 1 appears,
that nothing shows an error page or "not authorized", that the cursor is visible, and that names
read as intended. A screen that is missing or flashes by is a pacing fix in the spec, then a rerun.

## 4. Deliver

Give the MP4's absolute path, its length, and a numbered list of what it shows, one line per actor
or scene. Mention anything a reviewer might misread, such as a factory value.

To put it on a PR, ask first, then `gh pr edit <pr> --attach <mp4>` with one line under Screenshots
describing what the recording shows. The spec stays in `tmp/recordings/`, outside git, so a rerun
after a fix is one command.

## Gotchas

- After a click that replaces a panel or modal, wait for something on the next screen
  (`expect(page).to have_button(...)`) before scoping `within` it, or the scope grabs the old one.
- Retries record the failure and the rerun into one video. The support file sets `retry: 1` on
  `:recording` specs for `rspec-retry`; if the app calls `run_with_retry` with its own count, set
  that count to 1 for the run. Don't retry to get a flaky step through.
- If the app stubs outside requests or registers its own Playwright options (a downloads path,
  timeouts) in its drivers, the `:playwright_recording` driver doesn't get them. Mirror what the
  spec needs in the `before` block of the recording spec.
- If the test database has pending migrations and can't be purged because a dev server or job
  worker holds it open, don't stop them. If `config/database.yml` names the test database with
  `TEST_ENV_NUMBER`, record against a separate one:
  `TEST_ENV_NUMBER=_record RAILS_ENV=test bin/rails db:create db:schema:load` once, then prefix
  the record command with `TEST_ENV_NUMBER=_record`.
- A spec that passes but saves no video is missing the `:recording` tag on its `describe`.
