# Model classes

These matches are starting assignments. Select the lowest adequate class for the job.

| Class | Job | Claude | Codex | Antigravity (opt-in) |
| --- | --- | --- | --- | --- |
| Focused | Core roles on clear, simple diffs, conditional roles by default, verification, and autofix | Sonnet 5.5 medium | Terra medium | Gemini 4 Neon medium |
| Standard | Core roles when the scope is unclear, and roles or checks that need deep reasoning | Sonnet 5.5 high | Terra high | Gemini 4 Neon medium |
| Orchestrator | Plan the review, dedupe, decide what needs evidence, and cross-check another provider's verdicts | Opus 5.5 medium | Sol high | Gemini 4 Neon high |
| Second opinion | Settle consequential uncertainty the orchestrator can't | Fable 5.2 medium | Astra medium | Gemini 4 Neon xhigh |

The lead provider runs every stage. It defaults to the first available provider in the order Claude, Codex. Pass `--lead codex` to put Codex in charge, for example to balance usage across accounts. When a second provider is available, it does two jobs. Its orchestrator model cross-checks the lead's verdicts. Core roles stay on the lead. Its focused and standard models take about half the conditional reviewer roles, in the class the orchestrator picks, so Terra medium stands in for Sonnet 5.5 medium. A role whose second-provider run fails is retried on the lead's reviewer. Use `--providers` with a comma-separated list to limit which providers can run. A single provider, such as `--providers claude`, skips the cross-check and runs every reviewer role itself. The runner uses the CLI profile already active in its environment.

## Model map

[models.json](../scripts/models.json) contains the executable defaults. Pass a different JSON file with `--model-map <file>` to adjust the models, efforts, provider order, or add a provider. Each entry has a `command`, a `driver` and a `tiers` object. A tier maps to `[model ID, effort, display name]`. An entry may cover only some classes when another selected provider covers the rest. An optional `prices` object maps a model ID to its list price in US dollars per million tokens, as `input`, `cached_input` and `output`. Telemetry uses it to estimate the cost of providers that don't report one, such as Codex; a model without a price counts as unpriced. The Codex prices come from third-party listings, not OpenAI's pricing page, so check them when the models change.

The built-in CLI drivers are `claude`, `codex`, `agy`, and `pi`. A provider with its own CLI can use the `json` driver with a trusted executable wrapper. The wrapper runs in the checkout, receives one JSON object on stdin with `prompt`, `system` (the shared context, when the turn has one; put it first so it caches), `schema`, `model`, `effort`, `access`, `addDirs`, and `session`, and returns a single schema-conforming JSON object on stdout. For orchestrator turns, `session` is `{"persist": true}` to start a resumable session or `{"resume": "<id>"}` to continue one. A wrapper that supports sessions adds `"$session": "<id>"` to its output. Without it, each turn starts fresh. Enforce the requested access mode in the wrapper. It is `read-only` for review, `evidence` for targeted verification, and `fix` for scoped edits in the isolated autofix checkout. Send errors to stderr and exit nonzero.

## Pi

The `pi` driver runs [Pi](https://pi.dev), which reaches many model providers, including local ones. Pi isn't in the defaults because its models depend on how you set it up. Add an entry like this to a model map, with model IDs from `pi --list-models`, and pass `--providers claude,pi` or `--lead pi`. With `optIn`, Pi runs only when named there:

```json
"pi": {
  "command": "pi",
  "driver": "pi",
  "tiers": {
    "focused": ["openai/gpt-6.1-terra", "medium", "Terra"],
    "standard": ["openai/gpt-6.1-terra", "high", "Terra"],
    "orchestrator": ["openai/gpt-6.2-sol", "high", "Sol"],
    "second-opinion": ["openai/gpt-6-astra", "medium", "Astra"]
  },
  "args": ["--no-extensions"],
  "optIn": true
}
```

The effort becomes Pi's `--thinking` level. Optional `args` go on every Pi command, for example `--no-extensions`, or an extension's own flags. Leave extensions on when one of them supplies the model. Usage comes from Pi, priced from Pi's catalog unless the entry has `prices`.

- Pi has no sandbox, so its tool list is the only access control. Review turns get `read`, `grep`, `find`, and `ls`. Verification and capture turns add `bash`, and autofix adds `edit` and `write`.
- Pi has no `--add-dir`, and the run folder sits outside the checkout when you review from a linked worktree. Review turns pass `--auto-approve`, so a permission extension such as `pi-permission-system` approves their reads there instead of asking with no one to answer. The extension's deny rules still apply. Verification and capture turns keep the extension's prompts, so with such an extension they can't write evidence outside the checkout.
- Pi has no structured-output flag. The runner adds the JSON Schema to the prompt and parses the last answer, so a model that strays from the format fails the stage, and the orchestrator is asked once more.
- Pi gets the shared context through `--append-system-prompt` and skips loading `AGENTS.md` and `CLAUDE.md`, which the shared context already holds. With a local model, keep it within the context window using `--context-budget`, and use `--concurrency 1` so turns reuse the server's prompt cache.
- The orchestrator's sessions appear in `pi --resume` for that checkout.

## Antigravity (opt-in)

Use an authenticated `agy` CLI. Providers marked `"optIn": true` in the model map are considered only when named in `--providers` or `--lead`. Installing Antigravity leaves the Claude and Codex defaults unchanged.

- `--providers codex,antigravity` keeps Codex in charge and uses Gemini for shared reviewers and the cross-check. Substitute `claude` for Codex as needed.
- `--lead antigravity` puts Gemini in charge with the first available default partner. Use `--providers antigravity` to run alone.

Check `agy models` against [models.json](../scripts/models.json) if the active account has different models. Headless sessions can end after a denied shell command. Prefer native file tools. If a resumable cross-check omits verdicts, the runner asks once for a complete answer. If that fails, the report flags the missing cross-check and keeps the lead’s verdicts.
