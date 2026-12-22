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
| `unit` | Vitest over `test/unit/`: the handlers, the provider, the request layer, the errors, the options, the skills, the accounts, the repository style, and the guards that hold the source free of dead surface and the error page honest. |
| `conformance` | Vitest replays `fixtures/conformance.json` through the handlers, for two synthetic accounts. |
| `host` | The built bundle in an embedded OpenCode 2.6.4 host, against a loopback fake. |
| `pack` | The tarball `npm pack` builds, installed with scripts disabled, and its server entry imported. |
| `kit` | `plugin-kit check`: conformance T0 and T1 on every tested host, generated-doc drift, the forbidden scan, the doc file set and no bundled kit. |
| `brand` | `scripts/brand-guard.mjs --self-test` first, then the guard: no product name in a runtime path or its code, and a planted name or stale allowlist entry fails. `npm run brand:check` runs this stage alone in CI. |
| `docs` | `plugin-kit docs --check`: every generated doc section matches the manifest. |

## The suites

| Suite | Proves |
| --- | --- |
| `test/unit` | each handler's schema and refusal, the provider's records and previews, the cursor and its gap, the request's redirects and retries, the options, the skills loader, the accounts, and the dead-surface and error-page guards. |
| `test/conformance` | the real handlers over an invented Specter for `work` and `personal`, recorded into `fixtures/conformance.json`. |
| `test/host` | the bundle's id, namespace, tools, RPC, status, access rules and skills in the real 2.5.1 host. |
| `test/pack` | the tarball's files, and that its entry loads. |

## Fixtures

`fixtures/conformance.json` is recorded from the plugin's own handlers over an invented Specter, with two synthetic
accounts. To change it, regenerate it from a test or the handler table, then run `npx plugin-kit record` and commit the
redacted file; `npx plugin-kit record --check` must pass. Never commit a real company, person, key or token.

## The contract pin

`package.json` pins the contract to
`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta`, and `package-lock.json` resolves it
over `git+https` at commit `06404083bb6a9f201e05c95410afefcbee0ca570`, so a fresh `npm ci` needs no SSH key. Move the pin to
the contract's next release tag; never follow a branch, and never copy a contract module into this repository.

## Contributing

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/specter-plugin/blob/master/CONTRIBUTING.md) has the pull
request rules, the manifest-first order for a new capability and the release steps.
