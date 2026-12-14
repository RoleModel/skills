# Model classes

These matches are starting assignments. Select the lowest adequate class for the job.

| Class | Job | Claude | Codex |
| --- | --- | --- | --- |
| Focused | Core roles on clear, simple diffs, conditional roles by default, verification, and autofix | Sonnet 5.5 medium | Terra medium |
| Standard | Core roles when the scope is unclear, and roles or checks that need deep reasoning | Sonnet 5.5 high | Terra high |
| Orchestrator | Plan the review, dedupe, decide what needs evidence, and cross-check another provider's verdicts | Opus 5.5 medium | Sol high |
| Second opinion | Settle consequential uncertainty the orchestrator can't | Fable 5.2 medium | Astra medium |

The lead provider runs every stage. It defaults to the first available provider in the order Claude, Codex. Pass `--lead codex` to put Codex in charge, for example to balance usage across accounts. When a second provider is available, it does two jobs. Its orchestrator model cross-checks the lead's verdicts. Core roles stay on the lead. Its focused and standard models take about half the conditional reviewer roles, in the class the orchestrator picks, so Terra medium stands in for Sonnet 5.5 medium. A role whose second-provider run fails is retried on the lead's reviewer. Use `--providers` with a comma-separated list to limit which providers can run. A single provider, such as `--providers claude`, skips the cross-check and runs every reviewer role itself. The runner uses the CLI profile already active in its environment.

## Model map

[models.json](../scripts/models.json) contains the executable defaults. Pass a different JSON file with `--model-map <file>` to adjust the models, efforts, provider order, or add a provider. Each entry has a `command`, a `driver` and a `tiers` object. A tier maps to `[model ID, effort, display name]`. An entry may cover only some classes when another selected provider covers the rest. An optional `prices` object maps a model ID to its list price in US dollars per million tokens, as `input`, `cached_input` and `output`. Telemetry uses it to estimate the cost of providers that don't report one, such as Codex; a model without a price counts as unpriced. The Codex prices come from third-party listings, not OpenAI's pricing page, so check them when the models change.

The built-in CLI drivers are `claude`, `codex`, and `agy`. A provider with its own CLI can use the `json` driver with a trusted executable wrapper. The wrapper runs in the checkout, receives one JSON object on stdin with `prompt`, `schema`, `model`, `effort`, `access`, `addDirs`, and `session`, and returns a single schema-conforming JSON object on stdout. For orchestrator turns, `session` is `{"persist": true}` to start a resumable session or `{"resume": "<id>"}` to continue one. A wrapper that supports sessions adds `"$session": "<id>"` to its output. Without it, each turn starts fresh. Enforce the requested access mode in the wrapper. It is `read-only` for review, `evidence` for targeted verification, and `fix` for scoped edits in the isolated autofix checkout. Send errors to stderr and exit nonzero.

## Antigravity (experimental)

The `agy` driver works but isn't in the defaults. In headless runs, Gemini can end its turn without an answer after a denied command, so a cross-check can come back empty. To try it, add this entry to a model map and pass `--providers claude,antigravity`:

```json
"antigravity": {
  "command": "agy",
  "driver": "agy",
  "tiers": {
    "focused": ["claude-sonnet-5-5", "medium", "Sonnet 5.5"],
    "standard": ["claude-sonnet-5-5", "medium", "Sonnet 5.5"],
    "orchestrator": ["gemini-4-neon", "high", "Gemini 4 Neon"],
    "second-opinion": ["gemini-4-neon", "xhigh", "Gemini 4 Neon"]
  }
}
```
