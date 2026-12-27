# Contributing

## Setup

- Node.js 24 or later, with npm. CI uses Node.js 24.
- Bun 1.4 (CI uses 1.4.5 or newer). The host and pack suites run with `bun test`.
- macOS or Linux.

```sh
git clone https://github.com/we-the-rebel-alliance/specter-plugin.git
cd specter-plugin
npm ci --ignore-scripts
npm run check
```

No dependency needs install scripts, and OpenCode installs plugins without them, so always pass `--ignore-scripts`.

## `npm run check`

One command, `scripts/check.mjs`, runs every stage in order and stops at the first failure.
`node scripts/check.mjs <stage>...` runs only the named stages.

| Stage | What it does |
| --- | --- |
| `lint` | `@biomejs/biome` finds no lint error. |
| `typecheck` | `tsc` over `src/` and the tests. |
| `bundle` | esbuild bundles `dist/index.js`, checks `NOTICE`, and CI proves the committed `dist/` is current. |
| `unit` | Vitest over `test/unit/`. |
| `conformance` | Replays `fixtures/conformance.json` through the handlers, for two synthetic accounts. |
| `host` | The built plugin in an embedded OpenCode 2.6.7 host, against a loopback fake. |
| `pack` | Packs the tarball, installs it with scripts disabled and imports the server entry. |
| `kit` | `plugin-kit check`: conformance (T0 and T1), generated docs, forbidden patterns, the doc file set and the bundled-kit check. |
| `brand` | `node scripts/brand-guard.mjs --self-test` and the guard: no product name in a runtime path or its code, and a planted name or stale allowlist entry fails. |
| `docs` | `plugin-kit docs --check`: every generated doc section matches the manifest. |

`npm run test:kit` runs the `kit` stage alone, `npm run brand:check` the `brand` stage, and `npm run docs` regenerates
the generated doc sections.

Build the docs site as CI does:

```sh
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

There are no shared kit scripts beyond `scripts/check-kit.mjs`, which runs `plugin-kit`'s check on the manifest's
tested hosts. `scripts/` holds this plugin's build, check, brand guard and its empty `brand-allowlist.json`;
`plugin-kit` owns conformance, generated docs, the forbidden scan and the doc file set.

## Fixtures

`fixtures/conformance.json` is recorded from the plugin's own handlers over an invented Specter, with two synthetic
accounts. `test/conformance/` replays it. `fixtures/routes.json` holds the deterministic positive and negative cases for
every own method, and `fixtures/presentation.json` holds the neutral, alternate-brand and wrong-account screen cases.
Never commit a real company, person, key or token. To change the conformance recording, regenerate it from a test or the
handler table, then run `npx plugin-kit record` and commit the redacted file; `npx plugin-kit record --check` must pass.

## Running a checkout

Bundle it with `npm run bundle` and run `npm run check`; `dist/` is committed, so a stale build fails CI. A checkout is
for development only: it is not an install. The install users run is the release tag.

## Releases

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. See
[release](docs/development/release.md).

CI runs on the organisation's `boxd-public` runners. The `plugin` job calls the organisation's reusable plugin
workflow at `master` with `opencode-version: "2.6.7"`: lint, typecheck, the committed bundle, the unit tests,
`plugin-kit check`, the generated-doc check, the docs site, actionlint and an install smoke test. `conformance`, `host`,
`pack`, `docs` and `brand` run as their own jobs, `repo-check` runs the organisation's repository standard, and `ci` is
the one required check, passing only when `plugin`, those five and `repo-check` did.
[docs/development/ci.md](docs/development/ci.md) has the workflows, and `docs/` is the documentation site's source.
