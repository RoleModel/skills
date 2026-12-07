import fs from 'node:fs';
import path from 'node:path';

export function resolveModels(file, selected) {
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const order = selected?.split(',').map((name) => name.trim()) ?? Object.keys(catalog);
  const available = order.map((name) => {
    const provider = catalog[name];
    if (!provider) throw new Error(`Unknown Fleet Review provider: ${name}.`);
    return [name, provider];
  }).filter(([name, { command }]) => {
    const found = typeof command === 'string' && (path.isAbsolute(command) ? [command] :
      (process.env.PATH ?? '').split(path.delimiter).map((dir) => path.join(dir, command))).some((file) => {
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
      } catch { return false; }
    });
    if (!found && selected) throw new Error(`No executable found for Fleet Review provider ${name}: ${command}.`);
    return found;
  });
  if (!available.length) throw new Error('Fleet Review needs an authenticated provider CLI on PATH. Install Claude, Codex, or Antigravity, or supply a model map.');

  return Object.fromEntries(['focused', 'standard', 'orchestrator', 'second-opinion'].map((tier) => {
    // Preserve Astra medium as the default referral when Codex is available.
    const candidates = !selected && tier === 'second-opinion'
      ? [...available.filter(([name]) => name === 'codex'), ...available.filter(([name]) => name !== 'codex')]
      : available;
    const option = candidates.find(([, provider]) => provider.tiers?.[tier]);
    if (!option) throw new Error(`The selected providers have no ${tier} model configured.`);
    const [provider, { command, driver, tiers }] = option;
    const choice = tiers[tier];
    if (!['claude', 'codex', 'agy', 'json'].includes(driver) || !Array.isArray(choice) ||
      choice.length !== 3 || choice.some((value) => typeof value !== 'string' || !value)) {
      throw new Error(`Invalid ${tier} model configuration for ${provider}.`);
    }
    const [model, effort, name] = choice;
    return [tier, { provider, driver, command, model, effort, label: `${name} · ${effort}` }];
  }));
}
