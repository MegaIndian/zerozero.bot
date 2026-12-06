// PR title and checklist rules, shared by two workflows:
// - pr-checks.yml (pull_request, read-only token): evaluate() and fail the check if anything is missing.
//   It loads this file from the base branch, but the PR can edit pr-checks.yml itself.
// - pr-bot.yml (workflow_run, from main): evaluate() again, apply() the labels and the one comment,
//   and set the "PR bot / checklist" status, which a PR cannot change.
// Neither builds or runs the PR's code; they only read its title, body, labels and file list.

const TYPES = { feat: 'enhancement', fix: 'bug', docs: 'documentation', refactor: 'refactor',
                perf: 'performance', test: 'tests', chore: 'chore', security: 'security' };
const MARKER = '<!-- zzb-pr-checks -->';

async function evaluate({ github, owner, repo, pr }) {
  const title = pr.title || '';
  const body = pr.body || '';
  const isBot = pr.user?.type === 'Bot';
  const isMaintainer = ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(pr.author_association);

  // ---- Title type ----
  const m = title.match(/^(\w+)(\([^)]+\))?(!)?:\s+\S/);
  const type = m && Object.hasOwn(TYPES, m[1].toLowerCase()) ? m[1].toLowerCase() : null;
  const breaking = Boolean(m && m[3]);

  const errors = [];
  if (!type) {
    errors.push('**Title**: start it with a type and a colon, for example `fix: YouTube timeouts fail after a reconnect`. Types: ' +
      Object.keys(TYPES).map(t => '`' + t + ':`').join(', ') + '.');
  }

  // ---- Checklist (contributors; maintainers and bots are exempt) ----
  if (!isBot && !isMaintainer) {
    const box = text => {
      const esc = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const line = body.match(new RegExp('^\\s*[-*]\\s*\\[([ xX])\\]\\s*(?:\\*\\*)?' + esc, 'm'));
      return line ? (line[1].toLowerCase() === 'x' ? 'checked' : 'unchecked') : 'missing';
    };
    const need = (text, why) => {
      const state = box(text);
      if (state === 'checked') return;
      errors.push(state === 'missing'
        ? `**${why}**: the box "${text}" is missing from the description. Put it back from the [PR template](https://github.com/${owner}/${repo}/blob/main/.github/PULL_REQUEST_TEMPLATE.md) and tick it.`
        : `**${why}**: tick "${text}".`);
    };

    need('[MANDATORY - ALL] Integrity & License', 'License');
    need('[MANDATORY - ALL] Privacy guard', 'Privacy guard');

    const isFeature = type === 'feat' || box('New feature') === 'checked';
    if (isFeature) need('[MANDATORY for new feature] Alignment', 'New feature');

    const files = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 });
    const touchesUI = files.some(f => /^(public|desktop)\//.test(f.filename) && !/\.md$/.test(f.filename));
    if (touchesUI) need('[MANDATORY for UI changes] Validation proof', 'Screens changed');

    const ai = ['No AI', 'AI, reviewed line by line', 'AI, tested and partly understood', 'AI, tested only'];
    const picked = ai.filter(o => box(o) === 'checked').length;
    if (picked !== 1) errors.push(`**AI assistance**: tick exactly one option (${picked} ticked).`);

    if (!/(close[sd]?|fix(e[sd])?|resolve[sd]?|part of|related to)\s+#\d+/i.test(body) && isFeature) {
      errors.push('**Linked issue**: a new feature needs its approved issue, for example `Closes #12`.');
    }
  }

  return { type, breaking, errors };
}

// Needs a token that can write issues and pull requests.
async function apply({ github, owner, repo, pr, result }) {
  const number = pr.number;
  const { type, breaking, errors } = result;

  // Labels: add this type's label, drop other type labels this check set before.
  const current = (pr.labels || []).map(l => l.name);
  const want = type ? TYPES[type] : null;
  if (want && !current.includes(want)) {
    await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: [want] });
  }
  for (const l of Object.values(TYPES)) {
    if (l !== want && current.includes(l)) {
      await github.rest.issues.removeLabel({ owner, repo, issue_number: number, name: l }).catch(() => {});
    }
  }
  if (breaking && !current.includes('breaking')) {
    await github.rest.issues.addLabels({ owner, repo, issue_number: number, labels: ['breaking'] });
  }

  // One comment, updated in place.
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 });
  const mine = comments.find(c => c.user?.login === 'github-actions[bot]' && (c.body || '').includes(MARKER));
  if (errors.length) {
    const text = [MARKER, '### PR checks: a few things to fix', '',
      ...errors.map(e => '- ' + e), '',
      'Edit the title or description and this check runs again. See [CONTRIBUTING.md](https://github.com/' + owner + '/' + repo + '/blob/main/CONTRIBUTING.md).'].join('\n');
    if (mine) await github.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body: text });
    else await github.rest.issues.createComment({ owner, repo, issue_number: number, body: text });
  } else if (mine) {
    await github.rest.issues.updateComment({ owner, repo, comment_id: mine.id, body: MARKER + '\n### PR checks: all good ✅\n\nThanks! A maintainer will review it soon.' });
  }
}

module.exports = { evaluate, apply, TYPES, MARKER };
