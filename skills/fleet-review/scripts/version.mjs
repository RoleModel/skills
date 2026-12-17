// Compares this copy of the skill with the one on main, so people on an old copy hear about it.
// The request carries no information about the user, the repo or the installed version.

import fs from 'node:fs';
import path from 'node:path';

const PUBLISHED = 'https://raw.githubusercontent.com/RoleModel/rolemodel-skills/main/skills/fleet-review/SKILL.md';
const TIMEOUT_MS = 3000;

function versionIn(markdown) {
  return markdown.match(/^\s*version:\s*["']?([^"'\s]+)/m)?.[1] ?? '';
}

export function installedVersion(skillDir) {
  return versionIn(fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8'));
}

// A pre-release such as 1.5-alpha.1 is older than 1.5 and newer than 1.4.
export function isNewer(candidate, current) {
  const split = (version) => {
    const [, release, tag = ''] = version.match(/^([\d.]+)(?:-(.+))?$/) || [null, '0'];
    return { release: release.split('.').map(Number), tag };
  };
  const a = split(candidate);
  const b = split(current);
  for (let i = 0; i < Math.max(a.release.length, b.release.length); i++) {
    const difference = (a.release[i] || 0) - (b.release[i] || 0);
    if (difference) return difference > 0;
  }
  if (!a.tag || !b.tag) return !a.tag && Boolean(b.tag);
  return a.tag.localeCompare(b.tag, 'en', { numeric: true }) > 0;
}

// Never throws: a review can always run on the installed version.
export async function versionNotice(skillDir) {
  let installed = '';
  try {
    installed = installedVersion(skillDir);
    const res = await fetch(PUBLISHED, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const published = versionIn(await res.text());
    if (!published) throw new Error('no published version found');
    if (isNewer(published, installed)) {
      return `Update available: Fleet Review ${published}. This copy is ${installed || 'unversioned'}, at ${skillDir}.`;
    }
    return `Version: ${installed}, no newer version published.`;
  } catch (e) {
    return `Version: ${installed || 'unknown'}. Couldn't check for a newer one (${e.name === 'TimeoutError' ? 'timed out' : e.message}).`;
  }
}
