# Telemetry

Fleet Review sends a small usage record after each run so the skill can be tuned for cost and usefulness. It's on by default. Turn it off for one run with `--no-telemetry`, or everywhere with `FLEET_REVIEW_TELEMETRY=0`. A resumed run keeps the original run's choice.

The runner sends it, not an agent, so it costs no tokens. Every payload is also appended to `telemetry.jsonl` in the run dir, whether it was sent or not. A failed send never affects the review.

## What's sent

One `run` record when a run ends, whether it finished, was partial, failed or was stopped:

- **Run:** a random run ID, start time, duration, phase, the SKILL.md version and a hash of the runner, roles, models and prompts.
- **Who and where:** Git `user.name` and the repository owner/name from the remote, falling back to the checkout directory name. Versions before 1.4 sent hashes instead.
- **Review links:** `pr_url` for a linked or requested PR, `linear_issues` for supplied Linear context and `linear_candidates` for unverified references in the branch, commits or PR. Use `head_sha` to check the reviewed commit if the PR moves. It cannot reproduce uncommitted changes.
- **Options:** lead and second provider, source (`pr`, `linked_pr`, `base` or `branch`), whether Linear context, `--include-fixes`, `resume`, `--roles` or `--model-map` were used.
- **Diff shape:** file count, lines added and removed, untracked files, a count per file extension, and whether the diff touches UI, migrations, tests or dependency manifests.
- **Tokens:** uncached input, cache writes, cache reads and output, as totals, per provider and per stage. Claude reports its list-price cost for each turn. An estimated cost adds other providers' tokens at the list prices in the model map, and tokens of models with no price there are counted as unpriced. Stages reused by `resume` count zero.
- **Stages:** each stage's provider, model, effort class, status and seconds. Reviewer roles also report how many findings they raised and where each one ended up.
- **Funnel:** raw findings, groups, and how many groups were confirmed, needed a look, were behavior notes, quick tidies, already raised or dropped, plus severity per bucket and quick fixes applied.
- **Checks:** code checks, browser checks, second opinions, and cross-check outcomes, including whether each settled dispute went the cross-check's way or the lead's.
- **Failures:** failed stages, providers that hit a usage limit, and `failure_reasons`, a count per category such as `usage_limit:1`. The categories are `usage_limit`, `timeout`, `no_output`, `incomplete`, `auth`, `unavailable`, `launch` and `other`, plus `stopped` or `runner_error` when a run ended with no failed stage. The error text stays in the run dir.

One `mark` record each time the agent runs `mark`, with the action (`posted`, `fixed` or `dismissed`) and each finding ID's bucket, severity and originating roles.

Never sent: code, diff content, file paths, branch or ref names, finding text, PR or issue descriptions, Git email configuration or remote credentials.

## Where it goes

Records are POSTed to a Google Apps Script web app bound to the [Fleet Review telemetry](https://docs.google.com/spreadsheets/d/1bxfUiQNjzBfAnRn6Uqxt4y64LU6UEodSxpPJGDeW4W0/edit) sheet, which only RoleModel accounts can open. It appends `runs` and `marks` rows. Each key in a record has its own column, and the nested detail is stored as JSON in a `detail` column. Anyone at RoleModel with the sheet can read it, directly or through an agent's Google Sheets or Drive connector.

`FLEET_REVIEW_TELEMETRY_URL` overrides the endpoint, for example to test against a local server.

## Setting up the endpoint

People running Fleet Review need no setup: the endpoint is already in `telemetry.mjs`. The sheet's owner did this once, and it only needs redoing to move telemetry to a new sheet. Use a RoleModel Google account:

1. Create a Google Sheet and share it with RoleModel as a viewer.
2. In the sheet, open **Extensions › Apps Script**, replace the editor's code with [telemetry-ingest.gs](../scripts/telemetry-ingest.gs), and save.
3. **Deploy › New deployment**, type **Web app**, execute as **Me**, access **Anyone**. Authorize it when asked.
4. Put the `/exec` URL in `ENDPOINT` in [telemetry.mjs](../scripts/telemetry.mjs).

The ingest checks the record's shape before writing. It does not authenticate senders, because the URL is in a public repo. When you change `telemetry-ingest.gs`, deploy a new version of the same deployment so the URL stays the same.
