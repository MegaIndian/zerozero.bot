// Says hello on someone's first issue or first PR here, once.
// Used by welcome.yml (issues) and pr-bot.yml (pull requests).

async function welcome({ github, owner, repo, item, isPR }) {
  const author = item.user?.login;
  if (!author || item.user?.type === 'Bot' || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(item.author_association)) return;

  // Everything this person opened here, issues and PRs alike.
  const theirs = await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: 'all', creator: author, per_page: 100 });
  const samekind = theirs.filter(i => Boolean(i.pull_request) === isPR);
  if (samekind.length > 1) return;

  const MARKER = '<!-- zzb-welcome -->';
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: item.number, per_page: 100 });
  if (comments.some(c => c.user?.login === 'github-actions[bot]' && (c.body || '').includes(MARKER))) return;

  const body = isPR
    ? [MARKER, `👋 Welcome @${author}, and thanks for your first pull request to zerozero.bot! 🎉`, '',
       'A few things that get it merged faster:',
       '- Tick the boxes in the description that apply (the **PR checks** comment says if any are missing).',
       '- Attach screenshots or a short recording if it changes anything you can see.',
       '- CodeRabbit will review it automatically; answer or fix its comments.', '',
       'A maintainer will look at it soon.'].join('\n')
    : [MARKER, `👋 Welcome @${author}, and thanks for opening your first issue! 🎉`, '',
       'A maintainer reads every one. If you\'d like to fix it yourself, say so here, and see [CONTRIBUTING.md](https://github.com/' + owner + '/' + repo + '/blob/main/CONTRIBUTING.md).'].join('\n');
  await github.rest.issues.createComment({ owner, repo, issue_number: item.number, body });
}

module.exports = { welcome };
