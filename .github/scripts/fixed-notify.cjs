// Tells the people on an issue when it's fixed: once when the PR that closes it
// merges (pr-bot.yml), and again when a published release includes it (fixed-notify.yml).

// Issues a merged PR closes, as GitHub links them ("Closes #12" or the Development sidebar).
async function closedBy({ github, owner, repo, number }) {
  const q = `query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){merged closingIssuesReferences(first:20){nodes{number repository{nameWithOwner}}}}}}`;
  const r = await github.graphql(q, { owner, repo, n: number });
  const pr = r.repository.pullRequest;
  if (!pr?.merged) return [];
  return pr.closingIssuesReferences.nodes
    .filter(i => i.repository.nameWithOwner === `${owner}/${repo}`)
    .map(i => i.number);
}

async function commentOnce({ github, owner, repo, issue, tag, text }) {
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: issue, per_page: 100 });
  if (comments.some(c => c.user?.login === 'github-actions[bot]' && (c.body || '').includes(tag))) return;
  await github.rest.issues.createComment({ owner, repo, issue_number: issue, body: tag + '\n' + text });
}

async function onMerged({ github, owner, repo, number }) {
  for (const issue of await closedBy({ github, owner, repo, number })) {
    await commentOnce({ github, owner, repo, issue, tag: `<!-- zzb-merged-${number} -->`,
      text: `🎉 Fixed in #${number}, which just merged. It will be in the next release; this issue gets another note when that's out.` });
  }
}

// Every PR mentioned in the release notes.
async function onRelease({ github, owner, repo, release }) {
  const prs = new Set();
  for (const m of (release.body || '').matchAll(/(?:\/pull\/|#)(\d+)\b/g)) prs.add(Number(m[1]));
  for (const n of prs) {
    let issues = [];
    try { issues = await closedBy({ github, owner, repo, number: n }); } catch { continue; } // not a PR
    for (const issue of issues) {
      await commentOnce({ github, owner, repo, issue, tag: `<!-- zzb-released-${release.tag_name}-${n} -->`,
        text: `🚀 This is out in **[${release.name || release.tag_name}](${release.html_url})**. The desktop app updates itself (or press **Check for updates** at the bottom of the sidebar). Thanks for reporting it!` });
    }
  }
}

module.exports = { closedBy, commentOnce, onMerged, onRelease };
