# airport-utils

This guide applies to the whole repository. Preserve user edits and keep changes scoped.
Do not commit, push, open a PR, merge, publish or change repository settings without
explicit authorization for that action.

## Verification

- Use `nvm use` (Node 24 from `.nvmrc`) and `npm ci` for a clean local install.
  The public library supports Node 22+. Release tooling requires Node 26.13+.
- For code changes, add regression tests for changed behavior. Run `npm run lint`,
  `npm run format:check` and `npm test`. The test command runs the solution type check,
  builds both module formats and runs Vitest. Keep all four V8 coverage thresholds at
  100% for the sources configured in `vitest.config.ts`.
- For dependency, build or CI changes, validate clean installs on Node 22, 24 and 26.
  Use `npm ci --engine-strict` on the release runtime (26) and check
  `node_modules/.bin/semantic-release --version`. Run
  `npm audit --omit=dev --audit-level=high`. Report unresolved development advisories
  separately. Keep audits read-only and avoid forced fixes or release-tool downgrades.
- After workflow changes, run `actionlint` and the automation tests. Report which checks
  ran locally, which ran on GitHub and any gaps. Never exercise live approvals, merges
  or publishing as a test.

## Library and packaging

- Keep the synchronous API, strict local ISO parsing and typed errors. Reject invalid
  dates, ambiguous or nonexistent wall times and unknown airports or zones. Preserve
  the `Date.UTC` hot path. Years 0000–0099 are outside the supported contract.
- Preserve root and `converter`, `info` and `errors` subpath exports. Use `export type`
  for types. The converter must not load geographic data.
- Use TypeScript 7 directly, Rolldown, Oxlint, Oxfmt and Vitest. Keep `rootDir: "src"`
  in `tsconfig.build.json` only. Validate the whole solution with `npm run typecheck`.
- Keep `scripts/dedupeBuildMappings.mjs` after Rolldown. After changing exports or
  layout, build and run `npm pack --dry-run`. Check ESM, CommonJS, declarations, shared
  mapping JSON, `LICENSE` and `NOTICE`.

## Airport data

- Never hand-edit `src/mapping/`. Run `npm run update:mapping` to regenerate from Open
  Travel Data. Preserve attribution, generated source URLs and SHA-256 comments.
- Keep the native Node TypeScript generator and its private `#mapping/*` aliases.
  Investigate upstream changes before adjusting timeouts, coordinate validation,
  entry minimums, drop limits or required-airport checks.

## Automation and releases

- Pin actions to full commit SHAs with readable version comments. Keep permissions
  minimal, with timeouts and concurrency controls. Privileged jobs must never run PR
  code. Load maintenance logic from the trusted main commit.
- Preserve the weekly Dependabot group for npm and GitHub Actions, including both
  catch-all patterns. Security updates are a separate repository setting.
- The daily mapping workflow creates PRs with `BOT_MAINTAINER_TOKEN`. GitHub Actions
  reviews the exact generated tree. Keep the tests in `tests/maintainPrs.test.mjs`
  aligned with the trust checks in `scripts/maintainPrs.cjs`. Require successful CI
  for the head SHA being merged, including on scheduled retries.
- Use Conventional Commits. Follow `.releaserc.json` for release rules.
  `chore(mapping)` triggers a patch release. Other tooling and docs changes should not
  trigger a release. Keep npm trusted publishing via GitHub OIDC in `publish.yml`.
