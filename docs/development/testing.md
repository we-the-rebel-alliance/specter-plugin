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
| `conformance` | Vitest replays `fixtures/conformance.json` through the handlers for two synthetic accounts, and checks the programmatic synthetic provider fixture and its provider adapter. |
| `host` | The built bundle in an embedded OpenCode 2.6.7 host, against a loopback fake and the programmatic fixture provider, including the packed entry bytes, route fixture, refusal of unknown MCP read and write tools with zero provider calls, all four paid-read ask cases, both aliases, all sources, complete nonempty cursor continuation across a host restart, real dynamic account effects and distinct access, alias and permission refusals. |
| `pack` | The tarball `npm pack` builds, installed with scripts disabled, and its server entry imported. |
| `kit` | `plugin-kit check`: conformance T0 and T1 on every tested host, generated-doc drift, the forbidden scan, the doc file set and no bundled kit. |
| `brand` | `scripts/brand-guard.mjs --self-test` first, then the guard: no product name in a runtime path or its code, and a planted name or stale allowlist entry fails. `npm run brand:check` runs this stage alone in CI. |
| `docs` | `plugin-kit docs --check`: every generated doc section matches the manifest. |

## The suites

| Suite | Proves |
| --- | --- |
| `test/unit` | each handler's schema and refusal, tool description limits, the metered source without units, unknown-price and over-bound usage checks, paid pre-dispatch refusals with zero provider requests, the provider's records and views, the cursor and its gap, the request's redirects, body-stream uncertainty and retries, the options, the skills loader, the accounts, and the dead-surface and error-page guards. |
| `test/conformance` | the real handlers over an invented Specter for `work` and `personal`, recorded into `fixtures/conformance.json`, and the programmatic fixture's trust identity, immutable accounts, two aliases, exact positive inputs, strict independent state validation, read endpoint answers with watermark filtering and retention, rejected calls and counted attempts in `synthetic-fixture.test.ts`. |
| `test/host` | the bundle's id, namespace, tools, RPC, status, access rules, route fixture, original URL and failed-attempt preservation, account boundaries, unknown vendor MCP tool refusal and declined asks with zero provider calls, complete paid-read results and ordered exact provider arguments, fresh permission identities and no dispatch before approval, cursor continuation across overlapping pages and restarts with exact empty and new final-cursor continuations plus wrong owner, alias and scope rejection, real host-local dynamic account effects and durable refusal across restarts with siblings intact, counted unsuccessful fetches, separate access, alias and permission refusals, presentation and skills in the real 2.6.7 host. |
| `test/pack` | the tarball's files, and that its entry loads. |

## Fixtures

`fixtures/conformance.json` is recorded from the plugin's own handlers over an invented Specter, with two synthetic
accounts. `fixtures/routes.json` holds the deterministic positive and negative cases for every own method, including the
RPC and agent-tool route replay. `fixtures/presentation.json` holds the neutral, two alternate-brand, requested/granted
scope, callback, wrong-account and changed-alias screen cases. To change the conformance recording, regenerate it from a
test or the handler table, then run `npx plugin-kit record` and commit the redacted file; `npx plugin-kit record --check`
must pass. Never commit a real company, person, key or token.

## Programmatic synthetic fixture

`test/conformance/synthetic-fixture.ts` exports `createFixture(factory = syntheticProviderFixture)`. The default uses
the pinned contract's public factory; a caller can pass the matching public factory as the sole argument, once, so the
fixture and `runConformance` share one trust identity. `createFixture` captures an immutable independent reference before
calling the factory and validates the returned public fixture's exact own data descriptors, recursively frozen public
contents, plugin identity, accounts, state, inputs and expected effects. Newer-kit `options` and `mcpStatus` are passed
only when the caller supplies them through optional controls; when a newer factory returns them they must both be present
and deeply frozen with only the expected values, while pinned results without them remain accepted. The fixture declares
the two synthetic aliases `work` and `personal`, exact positive inputs for every own method, independent provider state
for searches, companies, saved results, domain resolution and credits, and the Specter REST adapter. The plugin writes
nothing to Specter and declares no mock MCP or provider mutations, so `expectedEffects` stays empty; dynamic account slots
are real host-local effects and not provider writes. The account template is deeply frozen and every provider state copy
is independent. Validation compares complete baseline company records and resolutions against independent expected
constants, plus search metadata and totals, complete saved result rows and sibling searches, credits and canonical
domains; extra companies and result rows are accepted only as additions. The adapter honours `new_results_after`
retention and filtering, validates host, credential, method, path, query, body and payload, preserves caller values,
counts failed attempts separately from application, and never mutates state or records an effect. The loopback face
preserves the original full URL and records every HTTP attempt before body reading, parsing or adapter processing,
including credential-free exact-origin host MCP protocol setup, wrong hosts, wrong ports, failed credentials and unknown
paths. Only credential-free setup requests to the exact `https://mcp.tryspecter.com` origin receive MCP discovery,
challenge or refusal responses; wrong ports, other origins and credentialed requests are rejected as fixture attempts.
Host tests never clear or rebase the attempt log across restarts; they compare complete independent expected state at
each step, exact expected server integration identities, exact account listings and the durable SQLite dynamic-account
records, including after a declined add is reopened.

The factory tests load two disposable copies of the exact distribution without changing production exports, dependencies
or trust: a clean copy gives the public factory and verifier for a separate trust identity, and a separately instrumented
copy appends only a test-only export of that copy's own `serializeSyntheticFixture`. That observer exposes the actual
retained adapters and MCP tool declarations behind the returned fixture's WeakMap. The tests compare the pre-factory
reference with the returned public data, observed serialised data and adapter identity, exercise the retained `fetch`
callback's success and refusal paths, and verify that the combined process fails if callbacks, missing callbacks, tools,
uncertainty, ownership or the trusted identity are substituted while the original spec stays intact. Public `createFixture`
validation owns the exact frozen public descriptor/data checks; the caller's matching public verifier owns trust identity;
the instrumented graph observer owns hidden adapter and tool declaration checks. The host tests add `fixture-backed
host:` cases in `test/host/plugin.test.ts` through the built entry whose bytes are checked against a fresh local pack.
These tests are direct fixture-backed host proofs, not a claim that the generic CLI conformance worker ran. Two
shared-host capabilities remain required before generic conformance can prove paid reads for this plugin: the fixture
host has no credential hook for the custom `specter-team` key integration, and it passes the trusted host registration
callback so the plugin's hosted spend-proof rule refuses paid reads with `BUDGET_EXCEEDED` without a host USD bound. Both
limitations stay visible until the framework supplies those controls.

## The contract pin

`package.json` pins the contract to
`git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3`, and `package-lock.json` resolves it
over `git+https` at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, so a fresh `npm ci` needs no SSH key. Move the pin only to the reviewed release tag; never follow a
branch, and never copy a contract module into this repository.

## Contributing

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/specter-plugin/blob/master/CONTRIBUTING.md) has the pull
request rules, the manifest-first order for a new capability and the release steps.
