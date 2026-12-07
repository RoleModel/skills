---
name: fleet-review
description: Runs a multi-agent code review of the current branch and shows progress on a live localhost dashboard. Use when asked to "run fleet review", "fleet review this branch", or "run a fleet review against main".
disable-model-invocation: true
metadata:
  author: rolemodelsoftware
  version: "1.0"
  triggers: "run fleet review, fleet review this branch, run a fleet review against main"
---

# Fleet review

Core roles always run on Sonnet high. Opus selects conditional roles, including security, and chooses the lowest suitable reviewer tier for each. In order of increasing expected quality, the tiers are Terra high, Sonnet medium, Terra xhigh, and Sonnet high. Sonnet medium is the default when the tier is uncertain. Sol validates findings and filters low practical risks using likelihood and impact. It keeps cheap, worthwhile fixes as quick tidies, separates behavior changes that aren't regressions, marks issues already raised in pull request comments, and captures screenshots or videos when it can show a visual or behavior problem. Astra gives a second opinion on referrals, and Sonnet deduplicates the report. Each finding names the commit or pull request that introduced it, and the report ends with one line for every finding. Start the runner, wait for it, and relay its report without editing the branch.

The runner requires Node.js, Git, and authenticated `claude` and `codex` CLIs with access to the configured models. An authenticated `gh` CLI is optional: with it, findings name their pull request and Sol checks existing PR comments. Resolve `R` to the absolute path of [scripts/runner.mjs](scripts/runner.mjs) relative to this skill file. Run commands from the repository root. Set `R` in each shell that needs it.

1. **Check the diff.** Run `node "$R" preflight`. If the user named a base, add `--base <ref>` to both `preflight` and `start`. Otherwise the runner detects the default branch. If preflight exits non-zero, relay its message and stop.

   If either `claude` or `codex` is missing from `PATH`, say which one is missing, check which provider CLIs are installed, and suggest a supported way to run Fleet Review with what’s available.

2. **Check for an active run.** Run `node "$R" status`. If its phase is `starting`, `triage`, `review`, `validate` or `final`, share its live view URL and ask before replacing it.

3. **Start it.** Run `node "$R" start` in a terminal or a background task that can stay open. If the user named a base branch, add `--base <ref>`. Share the `Live view` URL printed by the runner.

4. **Wait for it.** Use your harness's background command and wait tools if available. Otherwise call `node "$R" wait --timeout 45` and retry while it exits with code 2. The review usually takes 10 to 30 minutes.

5. **Relay the report.** Present the deduplicated findings as a numbered list, with a separate **Quick Tidies** section for small, worthwhile fixes. Give each finding a bold one-line opener, the originating PR when known, and 50–80 words total. Use bold **Risk**, **Fix**, and **Take** labels to explain the practical risk, rough fix size, and what you’d do. Include the live view and relevant evidence links, and flag any gaps in review coverage.

To continue a partial or failed run after the problem is cleared, use `node "$R" resume`, then wait as above. It uses the previous base and checks that the diff still matches. It reuses completed stages with the same inputs.

## Posting findings

When asked to post findings from a run on a pull request, credit the skill so readers can find it. The link points to this skill in the RoleModel skills repo: `https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review`.

- Start each finding's comment with ``[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding:`` and its one-line title, then the details. If the user puts their own attribution line at the top of comments, keep it above this.
- In a review body or summary that covers findings, name the skill the same way, for example ``Approved with comments. [`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) raised one quick tidy here.``
- Use it only for findings from a run, not for notes of your own.

```markdown
[`/fleet-review`](https://github.com/RoleModel/rolemodel-skills/tree/main/skills/fleet-review) finding: Type import detaches the class docblock

The new `import type { Edge }` sits between the class JSDoc and the class, so editor hover loses the diagram. Move the import above the docblock.
```

## Gotchas

- The diff includes staged, unstaged, and eligible untracked files and is shared with both model providers. Check for secrets or files outside the review scope before starting.
- Validators run with network access so they can reach a local app server and a headless browser for evidence. Screenshots and videos are saved in the run's `evidence` folder.
- `wait` exit code 2 means the run is still in progress. The run's diff, prompts, raw output, and report are saved under the Git directory at the printed `Run dir` path.
- The dashboard stays up for two hours after the review finishes. Stop the runner to close it sooner.
- When installing the skill, copy the entire folder so the runner can find its dashboard, roles, and prompts.

The role roster is in [scripts/roles.json](scripts/roles.json), prompts are in [templates](templates), and model choices, efforts, and timeouts are at the top of the runner.
