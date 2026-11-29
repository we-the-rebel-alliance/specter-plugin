# CI

Every job runs on the organisation's own runners: the `boxd-public` scale set for this public repository. No job uses a
GitHub-hosted runner, and every action is pinned by commit.

## The required check

`ci` is the one required check. It needs the `docs` job, so a site that does not build fails `ci` as well.

| Job | Runs |
| --- | --- |
| `docs` | `mkdocs build --strict` with the pinned requirements in `docs/requirements.txt`. |
| `ci` | the whole gate: lint, typecheck, the bundle and the committed-dist freshness check, the unit, conformance, host and pack suites, the generated-doc drift and `plugin-kit check`. |

The `ci` job runs even when `docs` failed, so the verdict is red rather than absent, and its first step reads the
`docs` result. The gate is the same one a person runs locally with `npm ci --ignore-scripts && npm run check`; see
[testing](testing.md).

## The other workflows

- `release` runs on a tag `v*`. It checks that the tag names `package.json`'s version, runs the same gate, packs the
  tarball with the conformance report and `SHA256SUMS`, and creates the GitHub Release. See [release](release.md).
- `docs` runs on a push to `master` that touches the site, and on a manual run. It builds the site strictly and
  publishes it to GitHub Pages. The deploy job runs only on a push to `master`, so a manual run from another branch
  builds and stops. Pages is on for this repository.

## Pull requests

CI checks `master` and every pull request. A pull request from a fork waits for approval before its jobs run, so it
never reaches the runner unreviewed. It never pushes to a branch.
