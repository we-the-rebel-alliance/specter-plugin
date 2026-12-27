# Testing

You need Node 24, and Bun 1.4 for the host and pack suites.

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` is the whole gate, in the order CI runs it. It stops at the first failure;
`node scripts/check.mjs <stage>...` runs only the named stages.

| Stage | What it proves |
| --- | --- |
| `lint` | `@biomejs/biome` finds no lint error. |
| `typecheck` | `tsc` over `src/` and the tests, under strict settings. |
| `bundle` | `dist/index.js` is bundled from `src/index.ts` with esbuild, one self-contained ESM file. |
| `unit` | Vitest over `test/unit/`: the handlers, the provider, the request layer, the errors, the options, the skills, the accounts, the metering declaration and pre-dispatch refusals, the repository style, and the guards that hold the source free of dead surface and the error page honest. |
| `conformance` | Vitest replays `fixtures/conformance.json` through the handlers, for two synthetic accounts. |
| `host` | The built bundle in an embedded OpenCode 2.6.7 host, against a loopback fake, including the route fixture and MCP refusal. |
| `pack` | The tarball `npm pack` builds, installed with scripts disabled, and its server entry imported. |
| `kit` | `plugin-kit check`: conformance T0 and T1 on every tested host, generated-doc drift, the forbidden scan, the doc file set and no bundled kit. |
| `brand` | `scripts/brand-guard.mjs --self-test` first, then the guard: no product name in a runtime path or its code, and a planted name or stale allowlist entry fails. `npm run brand:check` runs this stage alone in CI. |
| `docs` | `plugin-kit docs --check`: every generated doc section matches the manifest. |

## The suites

| Suite | Proves |
| --- | --- |
| `test/unit` | each handler's schema and refusal, tool description limits, the metered source without units, unknown-price and over-bound usage checks, paid pre-dispatch refusals with zero provider requests, the provider's records and views, the cursor and its gap, the request's redirects, body-stream uncertainty and retries, the options, the skills loader, the accounts, and the dead-surface and error-page guards. |
| `test/conformance` | the real handlers over an invented Specter for `work` and `personal`, recorded into `fixtures/conformance.json`. |
| `test/host` | the bundle's id, namespace, tools, RPC, status, access rules, route fixture, account boundaries, presentation and skills in the real 2.6.7 host. |
| `test/pack` | the tarball's files, and that its entry loads. |

## Fixtures

`fixtures/conformance.json` is recorded from the plugin's own handlers over an invented Specter, with two synthetic
accounts. `fixtures/routes.json` holds the deterministic positive and negative cases for every own method, including the
RPC and agent-tool route replay. `fixtures/presentation.json` holds the neutral, two alternate-brand, requested/granted
scope, callback, wrong-account and changed-alias screen cases. To change the conformance recording, regenerate it from a
test or the handler table, then run `npx plugin-kit record` and commit the redacted file; `npx plugin-kit record --check`
must pass. Never commit a real company, person, key or token.

## The contract pin

`package.json` pins the contract to
`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta.5`, and `package-lock.json` resolves it
over `git+https` at commit `3081bcae078bbaa07cdee097e6dc96427004bce5`, so a fresh `npm ci` needs no SSH key. Move the pin only to the reviewed release tag; never follow a
branch, and never copy a contract module into this repository.

## Contributing

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/specter-plugin/blob/master/CONTRIBUTING.md) has the pull
request rules, the manifest-first order for a new capability and the release steps.
