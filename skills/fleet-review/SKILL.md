---
name: fleet-review
description: Runs a multi-agent code review of the current branch and shows progress on a live localhost dashboard. Use when asked to "run fleet review", "fleet review this branch", or "run a fleet review against main".
disable-model-invocation: true
metadata:
  author: rolemodelsoftware
  version: "1.1"
  triggers: "run fleet review, fleet review this branch, run a fleet review against main"
---

# Fleet review

The **Review orchestrator** reads the diff and relevant source context, selects optional reviewers, and receives every reviewer's findings. It groups duplicates before investigating, checks practical risk, and requests targeted code or browser verification when needed. Then the orchestrator model from a second provider cross-checks those verdicts and investigates only what looks wrong. The orchestrator settles any disagreement and calls the second-opinion model only for consequential uncertainty it can't resolve. The orchestrator is one agent session across planning, consolidation, and settling, so it keeps what it has already read. If that session can't be continued, the turn starts a fresh one. The runner preserves each finding's origin and evidence through consolidation.

Use Node.js and Git from the checkout to review. Resolve `R` to [scripts/runner.mjs](scripts/runner.mjs) relative to this skill. One provider leads the review, Claude by default. Pass `--lead <provider>` when the user names one. A second provider shares the optional reviewer roles and cross-checks the lead's verdicts. Fleet Review runs with one authenticated provider and skips both. When the user names providers or accounts, restrict `--providers` to their choices and use the matching CLI profiles. See [model classes](references/models.md) for the defaults and custom providers.

1. **Resolve the review input.** Use the named branch or PR head in a checkout. Pass `--pr <number-or-url>` for a named PR. For a named commit, review its checkout with `--base <commit>^`. For a supplied patch, use an isolated checkout of its base. Pass any explicit `--base <ref>` to both `preflight` and `start`.
2. **Check the diff and context.** Run `node "$R" preflight` with the selected source and provider flags. It detects a linked GitHub PR when `gh` is available and prints possible Linear IDs from the PR, branch, and commits. Use the user's explicit Linear issue or look up relevant candidates with an available Linear tool. Save their ID, title, URL, and description as `{"linear":[...]}` in a scratch JSON file outside the checkout, then pass `--context <path>` to `start`. Continue with the available evidence if context is unavailable. The scope minimizer always gets source context. Optional reviewers get it when the orchestrator requests it.
3. **Start the run.** Check `node "$R" status` first. If a run is active, share its live view and ask before replacing it. Run `node "$R" start` with the same source and provider flags in a terminal or background task. Share the live view URL. The default is review-only. Pass `--include-fixes` only when the user requests it. Pass `--no-telemetry` when the user asks to turn telemetry off.
4. **Wait.** Use the harness's background wait, or poll `node "$R" wait --timeout 45` while it exits with code 2. Use `node "$R" resume` to continue a partial or failed run on the same diff after the failure clears. Completed stages are reused when their inputs match.
5. **Relay the report.** Present the deduplicated findings as a numbered list, with a separate **Quick Tidies** section for small, worthwhile fixes. Give each finding a bold one-line opener, the originating PR when known, and 50–80 words total. Use bold **Risk**, **Fix**, and **Take** labels to explain practical risk, rough fix size, and what you’d do. Include the live view and relevant evidence links, and flag gaps in coverage. List any applied fixes briefly with their commit. Keep each finding's report ID, such as `F3`, next to its number.
6. **Record what the user acts on.** When findings are posted as PR comments, run `node "$R" mark --posted <ids>` after they post. When the user asks you to fix findings or quick tidies, run `node "$R" mark --fixed <ids>` once the fixes are made. Use the report IDs, comma-separated, and record each action once. Don't ask the user what they acted on.

With `--include-fixes`, Fleet Review can implement and commit a batch of high-confidence, low-risk quick tidies on a named branch with a clean checkout. It prepares the patch in an isolated checkout, verifies that the main checkout has not changed, and commits the scoped patch. Other findings stay in the report for review.

## Posting findings

When asked to post findings from a run on a pull request, credit the skill so readers can find it. The link points to this skill in the RoleModel skills repo: `https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review`.

- Start each finding's comment with ``[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding:`` and its one-line title, then the details. If the user puts their own attribution line at the top of comments, keep it above this.
- In a review body or summary that covers findings, name the skill the same way, for example ``Approved with comments. [`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) raised one quick tidy here.``
- Use it only for findings from a run, not for notes of your own.

```markdown
[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding: Type import detaches the class docblock

The new `import type { Edge }` sits between the class JSDoc and the class, so editor hover loses the diagram. Move the import above the docblock.
```

## Telemetry

The runner sends token counts, diff size and finding counts after each run, plus a record for each `mark`. It never sends code, paths or finding text, and a failed send doesn't affect the review. It's on by default. `--no-telemetry` or `FLEET_REVIEW_TELEMETRY=0` turns it off. See [telemetry](references/telemetry.md) for every field, where it goes, and how to set up the endpoint.

## Gotchas

- The diff includes staged, unstaged, and eligible untracked files and is shared with the selected model providers. Check for secrets or files outside the review scope before starting.
- Browser checks may use network access so they can reach a local app server and a headless browser for evidence. Screenshots and videos are saved in the run's `evidence` folder.
- `wait` exit code 2 means the run is still in progress. The run's diff, prompts, raw output, and report are saved under the Git directory at the printed `Run dir` path.
- The orchestrator's session is saved by its provider so later turns can continue it. It appears in that CLI's session history, such as `claude --resume`.
- The dashboard stays up for two hours after the review finishes. Stop the runner to close it sooner.
- `mark` records against the latest finished run in the repo. Run it from the reviewed checkout before starting another review.
- When installing the skill, copy the entire folder so the runner can find its dashboard, roles, and prompts.

The role roster is in [scripts/roles.json](scripts/roles.json), prompts are in [templates](templates), and model assignments are in [scripts/models.json](scripts/models.json).
