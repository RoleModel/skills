# Model classes

These matches are starting assignments. Select the lowest adequate class for the job.

| Class | Job | Claude | Codex | Antigravity |
| --- | --- | --- | --- | --- |
| Focused | Narrow optional reviews and focused verification | Sonnet 5.5 medium | Terra high | Sonnet 5.5 medium |
| Standard | Core roles, deeper optional reviews, autofix | Sonnet 5.5 high | Terra high | Sonnet 5.5 medium |
| Orchestrator | Plan the review, dedupe, and decide what needs evidence | Opus 5.5 medium | Sol high | Gemini 4 Neon high |
| Second opinion | Resolve consequential uncertainty | Fable 5.2 medium | Astra medium | Gemini 4 Neon xhigh |

With several providers available, the defaults prefer Claude in the first three classes and Astra for second opinions. Use `--providers claude`, `--providers codex`, or `--providers antigravity` to keep all stages on one provider. Use a comma-separated list to set the order in which eligible providers are selected. The runner uses the CLI profile already active in its environment. For example, use your Claude Personal config with `--providers claude,antigravity` to keep a personal review on those providers.

## Model map

[models.json](../scripts/models.json) contains the executable defaults. Pass a different JSON file with `--model-map <file>` to adjust the models, efforts, provider order, or add a provider. Each entry has a `command`, a `driver` and a `tiers` object. A tier maps to `[model ID, effort, display name]`. An entry may cover only some classes when another selected provider covers the rest.

The built-in CLI drivers are `claude`, `codex`, and `agy`. A provider with its own CLI can use the `json` driver with a trusted executable wrapper. The wrapper runs in the checkout, receives one JSON object on stdin with `prompt`, `schema`, `model`, `effort`, `access`, `addDirs`, and `session`, and returns a single schema-conforming JSON object on stdout. For orchestrator turns, `session` is `{"persist": true}` to start a resumable session or `{"resume": "<id>"}` to continue one. A wrapper that supports sessions adds `"$session": "<id>"` to its output. Without it, each turn starts fresh. Enforce the requested access mode in the wrapper. It is `read-only` for review, `evidence` for targeted verification, and `fix` for scoped edits in the isolated autofix checkout. Send errors to stderr and exit nonzero.
