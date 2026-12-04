/**
 * diagram-kit.cjs: find the diagram-kit skill, which draws every diagram on the review page.
 *
 * feature-review needs it installed beside itself. Looks, in order: $DIAGRAM_KIT_DIR, the kit
 * next to this skill's real folder (same checkout, so the versions match), the kit next to the
 * folder it was loaded through (a symlinked install), then the usual skill folders. Throws with
 * the fix when it is missing, so a build never writes a page whose diagrams silently fail.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SKILL = path.join(__dirname, '..', '..');
const has = (dir) => dir && fs.existsSync(path.join(dir, 'scripts', 'diagrams.js'));

function kitDir() {
  const home = os.homedir();
  const tries = [process.env.DIAGRAM_KIT_DIR, path.join(fs.realpathSync(SKILL), '..', 'diagram-kit'), path.join(SKILL, '..', 'diagram-kit'),
    path.join(home, '.claude', 'skills', 'diagram-kit'), path.join(home, '.agents', 'skills', 'diagram-kit')];
  const dir = tries.find(has);
  if (dir) return dir;
  throw new Error('feature-review needs the diagram-kit skill, and it is not installed. Install diagram-kit from the same\n' +
    'skills repository as feature-review (it sits beside it in skills/), or set DIAGRAM_KIT_DIR to its folder. Looked in:\n  ' +
    tries.filter(Boolean).join('\n  '));
}

const read = (f) => fs.readFileSync(path.join(kitDir(), 'scripts', f), 'utf8');
module.exports = { kitDir, read };
