---
name: fleet-review
description: Runs a multi-agent code review of the current branch and shows progress on a live localhost dashboard. Use when asked to "run fleet review", "fleet review this branch", or "run a fleet review against main".
disable-model-invocation: true
metadata:
  author: rolemodelsoftware
  version: "1.6-alpha.1"
  triggers: "run fleet review, fleet review this branch, run a fleet review against main"
---

# Fleet review

The **Review orchestrator** reads the diff and relevant source context, selects optional reviewers, and receives every reviewer's findings. It groups duplicates before investigating, checks practical risk, and requests targeted code or browser verification when needed. Then the orchestrator model from a second provider cross-checks those verdicts and investigates only what looks wrong. The orchestrator settles any disagreement and calls the second-opinion model only for consequential uncertainty it can't resolve. The orchestrator is one agent session across planning, consolidation, and settling, so it keeps what it has already read. If that session can't be continued, the turn starts a fresh one. The runner preserves each finding's origin and evidence through consolidation. Once the verdicts settle, the focused model captures one screenshot, or a short video when motion matters, for each kept finding that shows in the UI, so the reader can judge it by eye.

Use Node.js and Git from the checkout to review. Resolve `R` to [scripts/runner.mjs](scripts/runner.mjs) relative to this skill. One provider leads the review, Claude by default. Pass `--lead <provider>` when the user names one. A second provider shares the optional reviewer roles and cross-checks the lead's verdicts. Fleet Review runs with one authenticated provider and skips both. When the user names providers or accounts, restrict `--providers` to their choices and use the matching CLI profiles. Antigravity is opt-in. Use `--providers claude,antigravity` for a Gemini cross-check or `--providers antigravity` for Gemini alone. See [model classes](references/models.md) for the defaults and custom providers.

1. **Resolve the review input.** Use the named branch or PR head in a checkout. Pass `--pr <number-or-url>` for a named PR. For a named commit, review its checkout with `--base <commit>^`. For a supplied patch, use an isolated checkout of its base. Pass any explicit `--base <ref>` to both `preflight` and `start`.
2. **Check the diff and context.** Run `node "$R" preflight` with the selected source and provider flags. It detects a linked GitHub PR when `gh` is available and prints possible Linear IDs from the PR, branch, and commits. Use the user's explicit Linear issue or look up relevant candidates with an available Linear tool. Save their ID, title, URL, and description as `{"linear":[...]}` in a scratch JSON file outside the checkout, then pass `--context <path>` to `start`. Continue with the available evidence if context is unavailable. The patterns and scope reviewer always gets source context. Optional reviewers get it when the orchestrator requests it. If preflight prints `Update available`, tell the user both versions and continue on the installed one.
3. **Start the run.** Check `node "$R" status` first. If a run is active, share its live view and ask before replacing it. Run `node "$R" start` with the same source and provider flags in a background task. Read the task's output for the `Run dir` and live view URL. If it exits before printing them, check the startup error. Share the URL as a progress update and continue in the same turn. The default is review-only. Pass `--include-fixes` only when the user requests it. Pass `--no-telemetry` when the user asks to turn telemetry off. Pass `--concurrency <n>` when the user wants fewer reviewers running at once, for example to stay under a provider's rate limit. Reviewer roles run all at once by default; `resume` keeps the saved limit unless you pass a new one.
4. **Wait for the report.** Run `node "$R" wait --run-dir "$RUN_DIR" --timeout 45` in the foreground, using the directory from this launch. Repeat in the same turn on exit 2. Exit 0 returns the finished report. Exit 1 returns a partial report or an error. If an interruption can be resolved, use `node "$R" resume` on the same diff and wait on the new directory it prints. Completed stages are reused when their inputs match.
5. **Deliver the result in chat.** Use the wait output and the saved `report.md` if the output was truncated. State explicitly when the review found no issues, and report any failure or incomplete coverage. Present the deduplicated findings as a numbered list, with a separate **Quick Tidies** section for small, worthwhile fixes. Give each finding a bold one-line opener, the originating PR when known, and 50–80 words total. Use bold **Risk**, **Fix**, and **Take** labels to explain practical risk, rough fix size, and what you’d do. Include the live view, and link each finding's screenshots and videos by absolute path under it. List any applied fixes briefly with their commit. Keep each finding's report ID, such as `F3`, next to its number. If preflight found an update, end by offering to install it. See [Updating](#updating).
6. **Record what the user acts on.** When findings are posted as PR comments, run `node "$R" mark --posted <ids>` after they post. When findings or quick tidies are fixed, by you or by the user, run `node "$R" mark --fixed <ids>` once the fixes are made, even turns after the report. When the user says a finding is wrong or not worth acting on, run `node "$R" mark --dismissed <ids>`. Use the report IDs, comma-separated, and record each action once. Don't ask the user what they acted on.

With `--include-fixes`, Fleet Review can implement and commit a batch of high-confidence, low-risk quick tidies on a named branch with a clean checkout. It prepares the patch in an isolated checkout, verifies that the main checkout has not changed, and commits the scoped patch. Other findings stay in the report for review.

## Posting findings

When asked to post findings from a run on a pull request, credit the skill so readers can find it. The link points to this skill in the RoleModel skills repo: `https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review`.

- Start each finding's comment with ``[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding:`` and its one-line title, then the details. If the user puts their own attribution line at the top of comments, keep it above this.
- In a review body or summary that covers findings, name the skill the same way, for example ``Approved with comments. [`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) raised one quick tidy here.``
- Use it only for findings from a run, not for notes of your own.
- When a finding has screenshots or videos, attach them so the proof shows inline: `gh pr comment <pr> --body-file <file> --attach <path>`, repeating `--attach` for each file. Inline review comments can't carry uploads, so post a finding with evidence as a PR comment that names its `file:line`. If `gh pr comment --help` lists no `--attach`, post the comment and tell the user which files to add.

```markdown
[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding: Type import detaches the class docblock

The new `import type { Edge }` sits between the class JSDoc and the class, so editor hover loses the diagram. Move the import above the docblock.
```

## Updating

`preflight` compares this copy's version with the one on `main` in the RoleModel skills repo. It never updates anything itself. When the user accepts an update, change the copy at the path it printed, the way that copy was installed:

- **Claude Code plugin:** update the `rolemodel-skills@rolemodel` plugin.
- **Submodule:** `git submodule update --remote <path>`.
- **Copied folder:** replace the whole folder with `skills/fleet-review` from `main`. Check for local edits first and ask before overwriting them.

A copy committed to a project is shared, so treat its update as a change to that project. Don't update during a run, because the runner reads its prompts from the folder as it goes.

## Telemetry

The runner sends the Git display name, repository, reviewed commit, PR URL, Linear issue IDs and possible issue references to RoleModel along with token counts, diff size and finding counts after each run, plus a record for each `mark`. It never sends code, local paths or finding text, and a failed send doesn't affect the review. It's on by default. `--no-telemetry` or `FLEET_REVIEW_TELEMETRY=0` turns it off. See [telemetry](references/telemetry.md) for every field, where it goes, and how to set up the endpoint.

## Gotchas

- The diff includes staged, unstaged, and eligible untracked files and is shared with the selected model providers. Check for secrets or files outside the review scope before starting.
- Browser checks and evidence capture may use network access so they can reach a local app server and a headless browser. Screenshots and videos are saved in the run's `evidence` folder. Capture needs the app to run in the checkout. When it can't, findings come back without visuals and the capture stage says why.
- `wait` exit code 2 means the run is still in progress. The run's diff, prompts, raw output, and report are saved under the Git directory at the printed `Run dir` path.
- The orchestrator's session is saved by its provider so later turns can continue it. It appears in that CLI's session history, such as `claude --resume`.
- The dashboard keeps the launch task alive for two hours after the review finishes. Use the foreground `wait` command as the completion signal. Stop the runner to close the dashboard sooner.
- `mark` records against the latest finished run in the repo. Run it from the reviewed checkout before starting another review.
- A personal copy, such as `~/.claude/skills/fleet-review`, overrides a project's copy. Updating the project doesn't help someone who has both, so update or remove the personal one.
- When installing the skill, copy the entire folder so the runner can find its dashboard, roles, and prompts.

The role roster is in [scripts/roles.json](scripts/roles.json), prompts are in [templates](templates), and model assignments are in [scripts/models.json](scripts/models.json).
