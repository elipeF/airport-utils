const MAPPING_BRANCH = 'chore/mapping-auto';
const MAPPING_TITLE = 'chore(mapping): daily update of mapping files';
const ACTIONS = 'github-actions[bot]';
const DEPENDABOT = 'dependabot[bot]';

function isMapping(pr) {
  return pr.head.ref === MAPPING_BRANCH && pr.title === MAPPING_TITLE;
}

function isOpenUpdate(pr, repo) {
  return (
    pr.state === 'open' &&
    !pr.draft &&
    pr.base.ref === 'main' &&
    pr.head.repo?.full_name === `${repo.owner}/${repo.repo}`
  );
}

async function latestReviews(github, target) {
  const reviews = await github.paginate(github.rest.pulls.listReviews, {
    ...target,
    per_page: 100
  });
  const latest = new Map();
  for (const review of reviews) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) {
      latest.set(review.user?.login, review);
    }
  }
  return latest;
}

function approved(reviews, login, sha) {
  const review = reviews.get(login);
  return review?.state === 'APPROVED' && review.commit_id === sha;
}

function changesRequested(reviews) {
  return [...reviews.values()].some((r) => r.state === 'CHANGES_REQUESTED');
}

// Only the generator running on main can attest to the exact tree it validated.
// The maintainer account opens the PR, so GitHub Actions supplies its review.
async function reviewMapping({ github, context, number, sha, tree }) {
  const target = { ...context.repo, pull_number: number };
  const { data: pr } = await github.rest.pulls.get(target);
  if (!isOpenUpdate(pr, context.repo) || !isMapping(pr) || pr.head.sha !== sha) {
    throw new Error('Mapping PR changed before review');
  }
  const { data: commit } = await github.rest.git.getCommit({ ...context.repo, commit_sha: sha });
  if (
    commit.tree.sha !== tree ||
    commit.parents.length !== 1 ||
    commit.parents[0].sha !== context.sha
  ) {
    throw new Error('Mapping commit does not match the validated tree and base');
  }
  const reviews = await latestReviews(github, target);
  if (!changesRequested(reviews) && !approved(reviews, ACTIONS, sha)) {
    await github.rest.pulls.createReview({ ...target, event: 'APPROVE', commit_id: sha });
  }
}

function trustedDependencies(diff, maintainer) {
  // Reject truncated comparisons and any contributor commits mixed into a bot PR.
  if (!diff.files.length || diff.files.length >= 300 || diff.commits.length !== diff.ahead_by)
    return false;
  return (
    diff.files.every(
      ({ filename, status }) =>
        status === 'modified' &&
        (filename === 'package.json' ||
          filename === 'package-lock.json' ||
          /^\.github\/workflows\/[^/]+\.ya?ml$/.test(filename))
    ) &&
    diff.commits.some((c) => c.author?.login === DEPENDABOT) &&
    diff.commits.every(
      (c) =>
        c.commit.verification.verified &&
        c.committer?.login === 'web-flow' &&
        ((c.author?.login === DEPENDABOT && c.parents.length === 1) ||
          (c.author?.login === maintainer && c.parents.length === 2))
    )
  );
}

async function maintainOne({ github, context, maintainer, core }, pr, login) {
  const { repo } = context;
  const { head, number } = pr;
  const mapping = isMapping(pr) && pr.user.login === login;
  const dependency = pr.user.login === DEPENDABOT && head.ref.startsWith('dependabot/');
  if (!mapping && !dependency) return;

  const target = { ...repo, pull_number: number };
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: 'ci.yml',
    event: 'pull_request',
    head_sha: head.sha,
    per_page: 1
  });
  const run = data.workflow_runs[0];
  if (
    run?.head_repository?.full_name !== head.repo.full_name ||
    run.head_sha !== head.sha ||
    run.head_branch !== head.ref ||
    !run.pull_requests.some(
      (p) => p.number === number && p.head.sha === head.sha && p.base.ref === 'main'
    ) ||
    ![pr.user.login, login].includes(run.actor?.login)
  )
    return;

  // pr.base.sha can still point to the previous main after a sibling PR merges.
  const { data: diff } = await github.rest.repos.compareCommitsWithBasehead({
    ...repo,
    basehead: `main...${head.sha}`,
    per_page: 100
  });
  if (dependency && !trustedDependencies(diff, login)) {
    core.warning(`PR #${number} needs review outside dependency automation`);
    return;
  }
  if (diff.behind_by > 0) {
    // The next daily generator run rebuilds a stale mapping PR against the new main.
    if (mapping) return;
    try {
      await maintainer.rest.pulls.updateBranch({ ...target, expected_head_sha: head.sha });
    } catch (error) {
      if (error.status !== 422) throw error;
      core.warning(`Cannot update PR #${number}: ${error.message}`);
    }
    return;
  }

  if (run.conclusion !== 'success' || !diff.ahead_by) return;
  const reviews = await latestReviews(github, target);
  if (changesRequested(reviews)) return;
  if (mapping) {
    if (
      !approved(reviews, ACTIONS, head.sha) ||
      diff.ahead_by !== 1 ||
      !diff.files.length ||
      !diff.files.every(
        (f) =>
          f.status === 'modified' &&
          ['src/mapping/geo.ts', 'src/mapping/timezones.ts'].includes(f.filename)
      )
    )
      return;
  } else if (!approved(reviews, login, head.sha)) {
    await maintainer.rest.pulls.createReview({ ...target, event: 'APPROVE', commit_id: head.sha });
  }

  // Merge only the reviewed SHA. Do not leave auto-merge enabled for future pushes.
  const { data: current } = await github.rest.pulls.get(target);
  if (
    !isOpenUpdate(current, repo) ||
    current.head.sha !== head.sha ||
    current.head.ref !== head.ref ||
    current.title !== pr.title ||
    current.auto_merge
  )
    return;
  if (current.mergeable_state !== 'clean') {
    core.info(`PR #${number} is ${current.mergeable_state}. Rechecking on the next run.`);
    return;
  }
  await maintainer.rest.pulls.merge({
    ...target,
    sha: head.sha,
    merge_method: 'squash',
    ...(mapping ? { commit_title: `${MAPPING_TITLE} (#${number})` } : {})
  });
}

async function maintain(options) {
  const { github, context, maintainer, core } = options;
  const trigger = context.payload.workflow_run;
  const open = await github.paginate(github.rest.pulls.list, {
    ...context.repo,
    state: 'open',
    base: 'main',
    per_page: 100
  });
  const { viewer } = await maintainer.graphql('query { viewer { login } }');
  for (const pr of open) {
    if (
      !isOpenUpdate(pr, context.repo) ||
      (trigger?.event === 'pull_request' && trigger.head_sha !== pr.head.sha)
    )
      continue;
    try {
      await maintainOne(options, pr, viewer.login);
    } catch (error) {
      core.setFailed(`PR #${pr.number}: ${error.message}`);
    }
  }
}

module.exports = { maintain, reviewMapping };
