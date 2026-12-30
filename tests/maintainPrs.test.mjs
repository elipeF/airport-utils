import { describe, expect, it, vi } from 'vitest';
import automation from '../scripts/maintainPrs.cjs';

const owner = 'maintainer';
const bot = 'dependabot[bot]';
const actions = 'github-actions[bot]';
const repo = { owner, repo: 'airport-utils' };
const mappingTitle = 'chore(mapping): daily update of mapping files';

function approval(login, sha = 'head') {
  return { user: { login }, state: 'APPROVED', commit_id: sha };
}

function fixture(mapping = false) {
  const pr = {
    number: 42,
    state: 'open',
    draft: false,
    mergeable_state: 'clean',
    user: { login: mapping ? owner : bot },
    base: { ref: 'main', sha: 'old-main' },
    head: {
      ref: mapping ? 'chore/mapping-auto' : 'dependabot/dependencies-abcd',
      sha: 'head',
      repo: { full_name: 'maintainer/airport-utils' }
    },
    title: mapping ? mappingTitle : 'chore(deps): update dependencies'
  };
  const run = {
    head_sha: 'head',
    head_repository: { ...pr.head.repo },
    head_branch: pr.head.ref,
    actor: { ...pr.user },
    conclusion: 'success',
    pull_requests: [{ number: pr.number, head: { sha: 'head' }, base: pr.base }]
  };
  const context = {
    repo,
    sha: 'main',
    payload: { workflow_run: { ...run, event: 'pull_request' } }
  };
  const commit = {
    author: { login: bot },
    committer: { login: 'web-flow' },
    commit: { verification: { verified: true } },
    tree: { sha: 'tree' },
    parents: [{ sha: 'main' }]
  };
  const diff = {
    ahead_by: 1,
    behind_by: 0,
    commits: [commit],
    files: [{ status: 'modified', filename: mapping ? 'src/mapping/geo.ts' : 'package-lock.json' }]
  };
  const reviews = [];
  const pulls = {
    list: () => [pr],
    listReviews: () => reviews,
    get: vi.fn(async () => ({ data: pr })),
    createReview: vi.fn()
  };
  const compare = vi.fn(async () => ({ data: diff }));
  const github = {
    paginate: async (method) => method(),
    rest: {
      pulls,
      git: { getCommit: async () => ({ data: commit }) },
      repos: { compareCommitsWithBasehead: compare },
      actions: { listWorkflowRuns: async () => ({ data: { workflow_runs: [run] } }) }
    }
  };
  const writes = { createReview: vi.fn(), merge: vi.fn(), updateBranch: vi.fn() };
  const maintainer = {
    graphql: async () => ({ viewer: { login: owner } }),
    rest: { pulls: writes }
  };
  const core = { setFailed: vi.fn(), warning: vi.fn(), info: vi.fn() };
  return {
    pr,
    run,
    context,
    commit,
    diff,
    reviews,
    pulls,
    writes,
    core,
    compare,
    generate: () =>
      automation.reviewMapping({ github, context, number: 42, sha: 'head', tree: 'tree' }),
    maintain: () => automation.maintain({ github, context, maintainer, core })
  };
}

describe('mapping updates', () => {
  it('uses the Actions identity to review the validated tree and the maintainer to merge it', async () => {
    const f = fixture(true);
    await f.generate();
    expect(f.pulls.createReview).toHaveBeenCalledWith({
      ...repo,
      pull_number: 42,
      event: 'APPROVE',
      commit_id: 'head'
    });
    f.reviews.push(approval(actions));
    await f.generate();
    expect(f.pulls.createReview).toHaveBeenCalledOnce();
    await f.maintain();
    expect(f.writes.createReview).not.toHaveBeenCalled();
    expect(f.writes.merge).toHaveBeenCalledWith({
      ...repo,
      pull_number: 42,
      sha: 'head',
      merge_method: 'squash',
      commit_title: mappingTitle + ' (#42)'
    });
  });

  it.each([
    ['different tree', 'commit', { tree: { sha: 'other' } }],
    ['different parent', 'commit', { parents: [{ sha: 'other' }] }],
    ['merge commit', 'commit', { parents: [{ sha: 'main' }, { sha: 'other' }] }],
    [
      'updated head',
      'pr',
      {
        head: {
          sha: 'other',
          ref: 'chore/mapping-auto',
          repo: { full_name: 'maintainer/airport-utils' }
        }
      }
    ],
    [
      'fork',
      'pr',
      {
        head: { sha: 'head', ref: 'chore/mapping-auto', repo: { full_name: 'fork/airport-utils' } }
      }
    ]
  ])('does not approve a %s', async (_, target, patch) => {
    const f = fixture(true);
    Object.assign(f[target], patch);
    await expect(f.generate()).rejects.toThrow(/Mapping (PR|commit)/);
    expect(f.pulls.createReview).not.toHaveBeenCalled();
  });

  it.each([
    ['old review', 'reviews', [approval(actions, 'old')]],
    ['different reviewer', 'reviews', [approval(owner)]],
    ['different author', 'pr', { user: { login: 'other' } }],
    ['unrelated file', 'diff', { files: [{ status: 'modified', filename: 'src/index.ts' }] }],
    ['stale base', 'diff', { behind_by: 1 }],
    ['changed title', 'pr', { title: 'feat: unrelated' }]
  ])('skips merging a mapping with %s', async (_, target, patch) => {
    const f = fixture(true);
    f.reviews.push(approval(actions));
    Object.assign(f[target], patch);
    await f.maintain();
    expect(f.writes.merge).not.toHaveBeenCalled();
    expect(f.writes.updateBranch).not.toHaveBeenCalled();
    expect(f.core.setFailed).not.toHaveBeenCalled();
  });
});

describe('dependency updates', () => {
  it('checks against live main after a sibling merge and waits for fresh CI', async () => {
    const f = fixture();
    f.context.payload.workflow_run = { event: 'push', head_sha: 'new-main' };
    f.diff.behind_by = 1;
    await f.maintain();
    expect(f.compare).toHaveBeenCalledWith(expect.objectContaining({ basehead: 'main...head' }));
    expect(f.writes.updateBranch).toHaveBeenCalledWith({
      ...repo,
      pull_number: 42,
      expected_head_sha: 'head'
    });
    expect(f.writes.createReview).not.toHaveBeenCalled();
    expect(f.writes.merge).not.toHaveBeenCalled();
  });

  it('accepts a GitHub-signed branch sync and binds review and squash to the tested SHA', async () => {
    const f = fixture();
    f.run.actor.login = owner;
    f.diff.commits.push({ ...f.commit, author: { login: owner }, parents: [{}, {}] });
    f.diff.ahead_by++;
    f.diff.files.push({ filename: '.github/workflows/ci.yml', status: 'modified' });
    await f.maintain();
    expect(f.writes.createReview).toHaveBeenCalledWith({
      ...repo,
      pull_number: 42,
      event: 'APPROVE',
      commit_id: 'head'
    });
    expect(f.writes.merge).toHaveBeenCalledWith({
      ...repo,
      pull_number: 42,
      sha: 'head',
      merge_method: 'squash'
    });
  });

  it('reuses an approval on a scheduled run even after a comment', async () => {
    const f = fixture();
    f.context.payload = {};
    f.reviews.push(approval(owner), { user: { login: owner }, state: 'COMMENTED' });
    await f.maintain();
    expect(f.writes.createReview).not.toHaveBeenCalled();
    expect(f.writes.merge).toHaveBeenCalledOnce();
  });

  it.each([
    ['a draft', 'pr', { draft: true }],
    ['a human author', 'pr', { user: { login: owner } }],
    [
      'a stale trigger',
      'context',
      { payload: { workflow_run: { event: 'pull_request', head_sha: 'old' } } }
    ],
    ['failed CI', 'run', { conclusion: 'failure' }],
    ['a different PR', 'run', { pull_requests: [] }],
    ['a different CI actor', 'run', { actor: { login: 'other' } }],
    ['a different commit', 'run', { head_sha: 'old' }],
    ['a different committer', 'commit', { committer: { login: 'other' } }],
    ['an unsigned commit', 'commit', { commit: { verification: { verified: false } } }],
    ['a truncated comparison', 'diff', { ahead_by: 101 }],
    [
      'unrelated edits',
      'diff',
      { files: [{ filename: 'scripts/maintainPrs.cjs', status: 'modified' }] }
    ],
    ['requested changes', 'reviews', [{ user: { login: 'other' }, state: 'CHANGES_REQUESTED' }]]
  ])('does not approve or merge with %s', async (_, target, patch) => {
    const f = fixture();
    Object.assign(f[target], patch);
    await f.maintain();
    expect(f.writes.createReview).not.toHaveBeenCalled();
    expect(f.writes.merge).not.toHaveBeenCalled();
    expect(f.core.setFailed).not.toHaveBeenCalled();
  });

  it('rechecks the PR after review', async () => {
    const f = fixture();
    f.pulls.get.mockResolvedValue({ data: { ...f.pr, head: { ...f.pr.head, sha: 'changed' } } });
    await f.maintain();
    expect(f.writes.createReview).toHaveBeenCalledOnce();
    expect(f.writes.merge).not.toHaveBeenCalled();
  });

  it('respects pending branch protections until the next run', async () => {
    const f = fixture();
    f.pr.mergeable_state = 'blocked';
    await f.maintain();
    expect(f.writes.merge).not.toHaveBeenCalled();
    expect(f.core.info).toHaveBeenCalledWith(expect.stringContaining('blocked'));
  });

  it.each([422, 403])('reports a rejected branch update (%i) without merging', async (status) => {
    const f = fixture();
    f.diff.behind_by = 1;
    f.writes.updateBranch.mockRejectedValue({ status, message: 'update rejected' });
    await f.maintain();
    expect(f.writes.merge).not.toHaveBeenCalled();
    expect(status === 422 ? f.core.warning : f.core.setFailed).toHaveBeenCalledWith(
      expect.stringContaining('update rejected')
    );
  });
});
