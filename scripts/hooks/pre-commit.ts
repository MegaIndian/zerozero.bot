// Privacy guard. Runs before every commit (and with `npm run check-privacy`).
// Blocks the commit if it would publish:
//   1. a real email address as the commit author (only GitHub "noreply" addresses pass),
//   2. any word from your private list (names, handles, emails, addresses),
//      which lives OUTSIDE the repo so the list itself is never published,
//   3. anything that looks like a token, key, password file or personal file path.
// If gitleaks is installed, it also runs as a second opinion.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const scanAll = process.argv.includes('--all');
const SELF = 'scripts/hooks/pre-commit.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const problems: string[] = [];

export function privateListPath(): string {
  return process.env.ZZB_PRIVATE_STRINGS ?? join(homedir(), '.config', 'zerozero-bot', 'private-strings.txt');
}

// 1. Author identity
if (!scanAll) {
  let email = '';
  try { email = git('config', 'user.email'); } catch { /* not set */ }
  if (!/@users\.noreply\.github\.com$/i.test(email)) {
    problems.push(
      `Commit email "${email || '(none)'}" is not a GitHub noreply address.\n` +
      '    Fix: git config user.email "<id>+<handle>@users.noreply.github.com"  (from github.com/settings/emails)',
    );
  }
}

// 2. Private words, kept outside the repo
const listFile = privateListPath();
let privateWords: string[] = [];
if (existsSync(listFile)) {
  privateWords = readFileSync(listFile, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.toLowerCase());
} else {
  console.warn(`privacy guard: no private word list at ${listFile.replace(homedir(), '~')} (run npm run setup)`);
}

if (!scanAll && privateWords.length) {
  let name = '';
  try { name = git('config', 'user.name'); } catch { /* not set */ }
  const hit = privateWords.find((w) => name.toLowerCase().includes(w));
  if (hit) problems.push(`Commit author name contains a private word from your list.`);
}

// 3. Secret-looking content and risky file names
const SECRET_PATTERNS: [string, RegExp][] = [
  ['Twitch OAuth token', /oauth:[a-z0-9]{30}/i],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/],
  ['Google API key', /AIza[0-9A-Za-z_\-]{35}/],
  // The project's Google client must never be public (docs/google-project.md).
  ['Google OAuth client ID', /\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/],
  ['Google OAuth client secret', /GOCSPX-[A-Za-z0-9_-]{20,}/],
  ['Discord webhook URL', /discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+/i],
  ['Slack token', /xox[abprs]-[A-Za-z0-9-]{10,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['JWT', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['stream key', /live_\d{6,}_[A-Za-z0-9]{20,}/],
  ['personal home folder path', /(\/Users\/|\/home\/|[A-Z]:\\+Users\\+)(?!<|\$|%|\{|example|runner|you\b|name\b)[A-Za-z0-9._-]+/],
  ['email address', /[A-Za-z0-9._%+-]+@(gmail|yahoo|hotmail|outlook|icloud|proton(mail)?|aol)\.[a-z.]+/i],
];
const BLOCKED_FILES: [string, RegExp][] = [
  ['.env file (only .env.example may be committed)', /(^|\/)\.env(?!\.example$)(\..*)?$/],
  ['key or certificate file', /\.(pem|key|p12|pfx|keystore|jks)$/i],
  ['app settings or database', /(^|\/)(settings\.json|.*\.db|.*\.sqlite)$/i],
  ['log file', /\.log$/i],
];

const files = scanAll
  ? git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean)
  : git('diff', '--cached', '--name-only', '--diff-filter=ACMR').split('\n').filter(Boolean);

for (const file of files) {
  for (const [what, re] of BLOCKED_FILES) if (re.test(file)) problems.push(`${file}: ${what}`);

  let text: string;
  try {
    text = scanAll
      ? readFileSync(file, 'utf8')
      : execFileSync('git', ['show', `:${file}`], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  } catch {
    continue; // deleted or unreadable
  }
  if (text.includes('\u0000')) continue; // binary; images are checked by eye (strip metadata first)

  const lower = text.toLowerCase();
  for (const w of privateWords) {
    if (lower.includes(w) || file.toLowerCase().includes(w)) {
      problems.push(`${file}: contains a word from your private list (line ${lineOf(lower, w)})`);
    }
  }
  if (file === SELF || file === 'LICENSE') continue;
  for (const [what, re] of SECRET_PATTERNS) {
    const m = text.match(re);
    if (m) problems.push(`${file}: looks like a ${what} (line ${lineOf(text, m[0])})`);
  }
}

function lineOf(text: string, needle: string): number {
  return text.slice(0, text.indexOf(needle)).split('\n').length;
}

// 4. gitleaks, if installed
const leaks = spawnSync('gitleaks', scanAll ? ['dir', '.', '--no-banner'] : ['git', '--staged', '--no-banner'], {
  stdio: 'inherit',
});
if (leaks.error) {
  console.warn('privacy guard: gitleaks not installed; built-in checks only.');
} else if (leaks.status !== 0) {
  problems.push('gitleaks found a possible secret (see above).');
}

if (problems.length) {
  console.error('\nPrivacy guard blocked this:\n');
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error('\nRemove it, then try again. (Never use --no-verify to skip this.)\n');
  process.exit(1);
}
console.log(`privacy guard: ${files.length} file(s) checked, nothing private found.`);
