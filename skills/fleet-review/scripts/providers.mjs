import fs from 'node:fs';
import path from 'node:path';

// The lead provider runs every stage. The first other available provider with an orchestrator
// model cross-checks the lead's verdicts, and one with a reviewer model shares reviewer roles.
// With one provider, there is no cross-check and no sharing.
export function resolveModels(file, selected, lead) {
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const order = selected?.split(',').map((name) => name.trim()) ?? Object.keys(catalog);
  if (lead && !order.includes(lead)) {
    if (!catalog[lead]) throw new Error(`Unknown Fleet Review provider: ${lead}.`);
    if (selected) throw new Error(`The lead provider ${lead} is not in --providers.`);
  }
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
    if (!found && (selected || name === lead)) throw new Error(`No executable found for Fleet Review provider ${name}: ${command}.`);
    return found;
  });
  if (!available.length) throw new Error('Fleet Review needs an authenticated provider CLI on PATH. Install Claude or Codex, or supply a model map.');

  const leadName = lead ?? available[0][0];
  const ranked = [...available.filter(([name]) => name === leadName), ...available.filter(([name]) => name !== leadName)];
  const pick = (tier, candidates) => {
    const option = candidates.find(([, provider]) => provider.tiers?.[tier]);
    if (!option) return null;
    const [provider, { command, driver, tiers }] = option;
    const choice = tiers[tier];
    if (!['claude', 'codex', 'agy', 'json'].includes(driver) || !Array.isArray(choice) ||
      choice.length !== 3 || choice.some((value) => typeof value !== 'string' || !value)) {
      throw new Error(`Invalid ${tier} model configuration for ${provider}.`);
    }
    const [model, effort, name] = choice;
    return { provider, driver, command, model, effort, label: `${name} · ${effort}` };
  };
  const models = Object.fromEntries(['focused', 'standard', 'orchestrator', 'second-opinion'].map((tier) => {
    const cfg = pick(tier, ranked);
    if (!cfg) throw new Error(`The selected providers have no ${tier} model configured.`);
    return [tier, cfg];
  }));
  models.cross = pick('orchestrator', ranked.filter(([name]) => name !== models.orchestrator.provider));
  // A second provider can lend one reviewer model. It runs reviewer roles at the lead's effort for
  // the class, so the lead can share the work.
  const lender = ranked.find(([name, provider]) => name !== models.orchestrator.provider && provider.reviewer);
  if (lender) {
    const [provider, { command, driver, reviewer }] = lender;
    if (!Array.isArray(reviewer) || reviewer.length !== 2 || reviewer.some((value) => typeof value !== 'string' || !value)) {
      throw new Error(`Invalid reviewer model configuration for ${provider}.`);
    }
    models.partner = { provider, driver, command, model: reviewer[0], name: reviewer[1] };
  } else models.partner = null;
  return models;
}
