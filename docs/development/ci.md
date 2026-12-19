# CI

Three workflows run on the organisation's own runners. Every job asks for the `boxd-public` scale set by name; a pull
request from a fork waits for approval before it runs there. The plugin CI and the repository check follow `master`; the
reusable release is pinned to the `.github` commit this repository reviewed.

## `ci.yml`

The plugin's gate is the organisation's reusable plugin workflow at `master`, called as the `plugin` job with
`opencode-version: "2.6.4"`. It runs the `check`, `docs`, `actionlint`, `install` and aggregate `ci` jobs of
`reusable-plugin-ci.yml`.

| Job | Runs |
| --- | --- |
| `plugin` | `reusable-plugin-ci.yml` at `master`, with `opencode-version: "2.6.4"`: lint, typecheck, the bundle and the committed-dist freshness check, the unit tests, `plugin-kit check`, the generated-doc check, `mkdocs build --strict`, actionlint, and an OpenCode install smoke test. |
| `conformance` | `npm run conformance`: replays `fixtures/conformance.json` through the handlers, for two synthetic accounts. |
| `host` | `npm run test:host`: the built plugin in an embedded OpenCode 2.6.4 host, against a loopback fake. |
| `pack` | `npm run test:pack`: packs the tarball and imports its server entry. |
| `docs` | installs `docs/requirements.txt`, builds the site with `mkdocs build --strict`, and checks that it carries the OpenMono and Inter faces and asks no font host. |
| `brand` | `npm run brand:check`: `scripts/brand-guard.mjs --self-test`, then the guard over every tracked runtime path and its code. A planted name, a stale allowlist entry or a product name in a path fails. |
| `repo-check` | `reusable-repository-check.yml` at `master` with `kind: plugin`: the README's managed header and sections, the `AGENTS.md` baseline and its line budget, `CODEOWNERS`, the docs' font pins, the workflow pins and the house style. |
| `ci` | the one required check: it passes only when every job it needs passed. |

`conformance`, `host` and `pack` are the three stages the reusable workflow does not run.
`docs` and `brand` are the two checks the reusable workflow leaves to the repository: the faces it ships and the
brand guard. The calling job is not named `ci`, because a called workflow reports its checks as
`<caller> / <callee>`, and the organisation's ruleset requires a check named exactly `ci`; the top-level `ci` job
carries that name and carries `if: always()`, so a failed or skipped job is a red check and not an absent one.

The workflow runs on `pull_request`, on a push to `master`, and on `merge_group`, so the merge queue waits for the same
gate. Its concurrency group cancels a superseded pull request run but never a push to `master`. The gate is the same one
a person runs locally with `npm ci --ignore-scripts && npm run check`; see [testing](testing.md).

The runner's egress signs TLS with a certificate of its own, and Node trusts only its bundled roots, so `ci.yml` and
`docs.yml` set `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs. The `host` and `pack` jobs use the
Bun the runner carries when it is 1.4.5 or newer, and install `bun-v1.4.5` from bun.sh otherwise.

## The other workflows

- `release` runs on a tag `v*` and calls `reusable-plugin-release.yml` at
  `df619fa03ec7fcd69cf0c415170edc204c6418b9`. It checks that the tag is on `master` and names
  `package.json`'s version, runs `plugin-kit check` against the committed `dist/`, packs the tarball with the
  conformance report and bare-name `SHA256SUMS`, and creates the non-draft GitHub Release. See [release](release.md).
- `docs` runs on a push to `master` that touches the site, and on a manual run. It installs `docs/requirements.txt`,
  builds the site strictly, checks the faces it ships, and publishes it to GitHub Pages with
  `actions/configure-pages`, `actions/upload-pages-artifact` and `actions/deploy-pages`, each pinned by commit. The
  deploy job runs only on a push to `master`, so a manual run from another branch builds and stops. Pages is on for
  this repository.

## Pull requests

CI checks `master` and every pull request. A pull request from a fork waits for approval before its jobs run, so it
never reaches the runner unreviewed. It never pushes to a branch.
