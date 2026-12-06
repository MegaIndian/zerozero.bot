// One-time setup after cloning: turns on the privacy guard and makes your private word list.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const listFile =
  process.env.OSB_PRIVATE_STRINGS ?? join(homedir(), '.config', 'open-stream-bot', 'private-strings.txt');

execFileSync('git', ['config', 'core.hooksPath', 'scripts/hooks']);
try { chmodSync('scripts/hooks/pre-commit', 0o755); } catch { /* Windows */ }
// Refuse to commit with the computer's global name/email; this repo must set its own.
execFileSync('git', ['config', 'user.useConfigOnly', 'true']);
console.log('✓ privacy guard turned on for every commit');

if (!existsSync(listFile)) {
  mkdirSync(dirname(listFile), { recursive: true });
  writeFileSync(
    listFile,
    [
      '# Private word list for the Open Stream Bot privacy guard.',
      '# This file is outside the repo and is never committed.',
      '# One per line, not case-sensitive: your real name, emails, usernames,',
      '# channel names, street, city, phone, computer names. A commit containing any is blocked.',
      '',
    ].join('\n'),
  );
  console.log(`✓ made your private word list: ${listFile.replace(homedir(), '~')}  (fill it in)`);
} else {
  console.log(`✓ private word list found: ${listFile.replace(homedir(), '~')}`);
}

let email = '';
try { email = execFileSync('git', ['config', 'user.email'], { encoding: 'utf8' }).trim(); } catch { /* unset */ }
if (!/@users\.noreply\.github\.com$/i.test(email)) {
  console.log('\n! Set this repo\'s commit identity before the first commit (github.com/settings/emails):');
  console.log('    git config user.name  "<project handle>"');
  console.log('    git config user.email "<id>+<handle>@users.noreply.github.com"');
} else {
  console.log(`✓ commit email is a noreply address`);
}
