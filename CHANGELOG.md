# Changelog

## [0.0.9] - 2026-12-30

- **Tool descriptions:** updates the paid-read input descriptions to state that the metered credit cost disclosure is carried on permission checks when prompted, and aligns the `get_company`, `saved_search_results` and `companies_snapshot` descriptions with allow-by-default access.
- **Permission prose:** removes inert `effect: ask` claims from the README, docs and skills, and describes `options.access: "all"` allow-by-default behaviour, with `ask-changes` prompting the mutating admin methods, `read-only` denying them, and explicit user OpenCode rules and the credit `dailyLimit` always applying.
- **README and skills:** adopts the canonical ten-section README layout with separate Capabilities and Errors sections, pins install examples to `v0.0.9`, and confirms the three sources and every read method are covered in the skills.
- **Release line:** package version and tag become `v0.0.9`; `fixtures/conformance.json` records the new version and the committed `dist/index.js` is rebuilt.

## [0.0.8] - 2026-12-30

- **Contract:** upgrades `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`), rebuilds `dist/index.js` and updates `NOTICE`.
- **Allow-by-default permissions:** under `options.access: "all"` every non-denied method runs without a forced prompt; `ask-changes` asks before mutating methods (`accounts_add`, `accounts_remove`) and `read-only` denies them. `effect: "deny"` and user OpenCode `ask` or `deny` rules always apply. Paid reads keep `effect: ask` and add `price unknown: unit credits, limit <credits>` on any permission ask; `withSpendDisclosure` now covers `companies_snapshot` too. Undeclared Specter MCP tools follow OpenCode's rules under `all`, ask freshly under `ask-changes` and are refused under `read-only`.
- **Sources audit and enrichment:** keeps `specter.saved` as the metered events feed; adds `specter.saved-searches` (`saved_searches_snapshot`, free `table` snapshot of saved company searches) and `specter.companies` (`companies_snapshot`, metered `table` snapshot of one saved search's first 25 company matches, bounded by the shared UTC-day credit limit with source `dailyLimit` 150 credits and `scope.search`). Both new snapshot methods take `accounts: optional` and the contract snapshot shape. `probe` accepts the three source names; `specter.saved` answers an unscoped read with an empty, uncharged page and no provider read, keeping empty or invalid scopes `INPUT_INVALID`.
- **Actions audit:** `actions` stays empty. The plugin writes nothing to Specter: its REST endpoints are reads, Specter's write-capable MCP tools are undeclared pass-through tools that cannot be named by a contract action, and `accounts_add`/`accounts_remove` are local admin account-slot methods, not provider actions.
- **Plain release line:** package version and tag become `v0.0.8`; docs, fixtures, skills, presentation copy and tests move off `v0.0.0-beta*` pins and the old forced-ask wording.

## 0.0.0-beta.5 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.8`, commit `e8a2dbce6b531a683e8015b1d7c0f1b91029b831`, and rebuilds `dist/index.js`.
- **Daily credit limit:** declares `dailyLimit: { limit: 150, unit: "credit" }` on `specter.saved` with a persisted per-account UTC-day credit counter configurable via `options.dailyCreditLimit` (`1`–`1000000`, default `150`). Billable `events_list` pages atomically reserve their worst-case credit bound before dispatch, reconcile unused credits back into the same UTC day when the page returns, retain the reservation on uncertain post-dispatch failures, return `RATE_LIMITED` with `retryAfterSec` to `00:00 UTC` when exhausted, and fail closed with `UNAVAILABLE` if storage fails.
- **Execution timeout:** sets a 120-second `timeout.execution` limit (`EXECUTION_TIMEOUT_MS = 120_000`) on every registered Specter MCP server.

## 0.0.0-beta.4 (2026-12-27)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5`, commit `3081bcae078bbaa07cdee097e6dc96427004bce5`, and rebuilds `dist/index.js`.
- **OAuth:** forwards the full validated `options.oauth` value (including `clientId` when configured) so the authorization page reads client metadata from the configured document. If you signed in previously with a dynamically registered client, sign in once more so token renewal uses the configured client document.

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` `v0.0.0-beta.4`, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`, over
  `git+https://`.
- **OAuth options:** accepts `options.oauth` with `redirectUri` and optional `clientId`, and passes only `redirectUri`
  to OpenCode because Specter uses dynamic client registration (`client_id` is omitted).
- **Quiet skills:** gates skill registration on a connected account with `createQuietSurface` and
  `hasConnectedAccount`, updating on status changes and disposing on teardown.
- **Dynamic accounts:** adds `accounts_add` and `accounts_remove` (`class: "admin"`, `effect: "ask"`,
  `accounts: "none"`) backed by `createDynamicAccountsManager`, returning unwrapped account slot results and throwing
  `SourceError` on failure.
- **Conformance:** adds `ownerSwap` and `isolation` cases to the conformance fixture and tests.
- **Status handling:** maps unknown MCP server states to an error state without breaking sibling accounts.

## 0.0.0-beta.2 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Release workflow:** updates the pinned `reusable-plugin-release.yml` commit.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- Sign-in instructions note alternative settings for apps without `/mcps`.
- `status` reports a server that is still connecting as such and writes no account event for it.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- **OpenCode 2.6.7 baseline:** the supported OpenCode version is bumped from `2.6.6` to `2.6.7`; `tested` stays empty
  pending stock binary proof, and the `@opencode/*` pins move to exact `2.6.7` (`@opencode/pty` stays `0.6.1`).
- **Wire v2:** `capabilities.version: 2`, package version `0.0.0-beta`, exact OpenCode `2.6.6` host with
  `tested: []` pending stock binary proof, and `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` 2.6.6.
- **Supported MCP accounts preserved:** the plugin registers Specter's hosted MCP server once per alias through the
  contract's `accounts` module, keeps `accounts_list`, `status` and `events_list` and `probe` account resolution, and
  reserves alias `team` for the separate `specter-team` key integration. Specter's hosted MCP tools are not declared in
  the manifest, so every call asks freshly (even under `allow *`), `read-only` refuses them, and a call may
  change data or, past the daily free allowance, spend team credits.
- **Team key and feed boundaries:** the probe owner is the static unverified label `unverified:specter-team-key` with
  `verified: false`, never a key hash used as a provider identity. `specter.saved` declares category `work`, stays
  `private: true` and pull only; its `scope.search` accepts exactly one canonical decimal safe-integer id string and
  cursors bind plugin, source, account alias, search id and the team key's non-secret binding tag. A direct
  `saved_search_results` retention 422 is `INPUT_INVALID` rather than a cursor gap, and its `newResultsAfter` is
  validated as a real RFC 3339 date-time before the permission ask.
- **Metered cost and credit bounds:** `specter.saved` declares `cost.class: metered` without units, meaning the
  credit price is unknown, never free and never zero. `get_company`, `saved_search_results` and `events_list` keep
  `effect: ask`: on stock OpenCode they run after a fresh forced question naming `price unknown: unit credits, limit
  <credits>` (configured credit ceilings still refuse over-bound calls); hosted paths refuse with `BUDGET_EXCEEDED`
  before any provider request without independently verified finite USD proof. Measured credits stay separate from USD,
  no dollar price is invented, and an expired cursor's uncharged gap page still answers. Paid timeouts, redirects,
  body-stream failures and truncated answers report an uncertain outcome with reconciliation guidance and no retry
  advice. `list_saved_searches` returns the full list rather than silently cutting at 64, and fails explicitly if
  Specter's answer is cut.
- **Presentation and verification:** the sidecar describes the requested `openid` scope, and deterministic fixtures
  cover neutral and alternate-brand screens, requested versus granted scopes, callback and verification states, and
  wrong-account or changed-alias refusals.
- **Tests:** deterministic route fixtures cover every own method.

## 0.0.7 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.6 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.5 (2026-12-14)

Moves the plugin to OpenCode 2.5.1 and plugin-contract v0.8.0, applies the repository standard in Decision 0058, and
reconciles the multi-account surface.

- **Multi-account reconciliation:** adds `accounts_list` (`accounts: "none"`) returning every configured alias with its
  server, non-secret connection details and `active` state without mutating active credentials; explicitly declares
  `"accounts": "none"` on `mcp:*`; rejects the reserved `"team"` alias so no MCP server collides with `specter-team`;
  and wires per-alias `revoke` cleanup and disconnect watching (`integration.updated`, `mcp.status.changed`,
  `credential.updated`, `credential.switched`) in `src/accounts.ts`.
- **OpenCode 2.5.1:** `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` move from 2.4.5 to 2.5.1, and
  `capabilities.plugin.host.tested` names `2.5.1`. The host range becomes `>=2.4.5 <2.6.0`, so a 2.4.5 install still
  starts and a 2.6.0 host is `HOST_UNTESTED`. The host suite boots the real 2.5.1 host, the conformance fixture and the
  status assertions follow, and CI installs the pushed commit on 2.5.1.
- **plugin-contract v0.8.0:** the pin moves from `v0.5.0` to `v0.8.0`, commit
  `97fdf34a7deb0aebacf364b94174312a9ed41eff`, over `git+https://`. `register` receives `{ telemetry: { version } }`,
  and `dist/index.js` and `NOTICE` are rebuilt from the new release.
- **Traced account events:** `status` passes the call's `traceparent` and `tracestate` to
  `createAccountTelemetry().record`, so an `account.*@1` record continues the host's trace instead of starting a root
  one.
- **Decision 0058:** `LICENSE` names `we-the-rebel-alliance` as the copyright holder; the README carries the managed
  header; `AGENTS.md` carries the managed `## Organisation baseline` block within its 120-line budget; and the
  organisation's `CODEOWNERS` and `actionlint.yaml` replace the local copies. `ci.yml` calls the reusable plugin CI and
  the reusable repository check at `master`, with `opencode-version: "2.5.1"` and the `repo-check` job in `ci.needs`;
  `release.yml` pins the reusable plugin release to `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Version:** `package.json`, `package-lock.json`, the bundle, the conformance fixture and every install pin in the
  README and the docs name 0.0.5.

## [0.0.4] - 2026-12-08

The OpenCode 2.4.5 baseline: the host API, the contract and the reusable workflows move up together, and no method,
schema or behaviour changes.

- Host: tested on OpenCode 2.4.5, inside the unchanged `>=2.4.1 <2.5.0` range. The dev dependencies
  `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` pin 2.4.5, and the host suite boots that release.
- Contract: pinned to `plugin-contract` v0.4.3, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over
  `git+https://`. `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs are rebuilt against
  it; the manifest stays as it was apart from `host.tested`.
- CI: the reusable `ci` and `release` workflows of `we-the-rebel-alliance/.github` are pinned at commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, which installs 2.4.5 in the smoke test. `ci.yml` and `docs.yml` set
  `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs, so a Node step that fetches over TLS no longer
  fails with a chain error.
- CI: the `host` and `pack` jobs use the runner's own Bun when it is 1.4.5 or newer, and install `bun-v1.4.5` from
  bun.sh otherwise. The setup action is gone: it downloads through the Actions Node client, which refuses the runner's
  proxy certificate.
- The install pins in the README and the docs move to `v0.0.4`.

## [0.0.3] - 2026-12-07

The first release above the `v0.0.0` wave, cut from the merged wave work.

- The package resets to `0.0.3`, so the release tag sits above the `v0.0.2` line while the wave work, which landed on
  `0.0.0`, publishes for the first time.
- Contract: pinned to `plugin-contract` v0.4.1, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, over
  `git+https://`. This is the wave release that attaches the Standard Schema validator to an RPC method's output
  schema, so `events_list` answers its page over RPC on OpenCode 2.4.1, and that writes `none` instead of a dash in
  generated tables.
- One manifest: the seven own methods (`status`, `probe`, `events_list`, `search_companies`, `get_company`,
  `list_saved_searches`, `saved_search_results`) and Specter's pass-through `mcp:*` tools. One events source,
  `specter.saved`; `actions` stays empty because every write-capable tool is a pass-through MCP tool.
- Accounts through the contract's `accounts` module: one Specter MCP server per alias (`specter`, `specter-<alias>`),
  each with its own OAuth and cursor, and the separate `specter-team` integration for the team API key.
- `status` from the host's MCP server state through `statusAnswer`; `probe` reads OpenCode's sign-in and calls Specter
  for nothing.
- Generated docs from the manifest, the two skills (`specter`, `specter-write`), and the unit, conformance, real 2.4.1
  host and pack tests.
- The release workflow calls the organisation's reusable plugin release at the reviewed commit, with the public runner
  and `contents: write` on the job. `SHA256SUMS` names each file by its bare name, and the release checks the sums
  before it publishes. Nothing is published to npm.
- The docs site sets code in self-hosted OpenMono 1.001 and text in self-hosted Inter 4.1, with both licences and every
  face's SHA-256 pin in `docs/fonts/`; the theme's font loader is off, so no page asks a font host.
- The brand guard runs as its own CI job over the runtime tree, self-test first, and the required `ci` check needs it
  beside the plugin, conformance, host, pack and docs jobs.
- The lockfile resolves `cross-spawn` 7.1.2, past GHSA-ghv9-86vm-4v8m, through the manifest's `overrides`.

## 0.0.0 (2026-12-06, release line 2)

The plugin starts release line 2 at `v0.0.0` on the plugins `v0.0.0` wave, as the six core services did. Its methods,
source, accounts and skills are the same as in the previous release line.

- The plugin runs on plugin-contract `v0.4.1`, pinned in `package.json` and resolved over `git+https` in
  `package-lock.json` at commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`. v0.4.1 trusts an RPC method's output
  schema, so `events_list` answers over the RPC door on OpenCode 2.4.1; its generated tables write `none`, and its
  sign-in page carries no product brand.
- The release workflow calls the organisation's reusable plugin release, pinned to the reviewed commit, with
  `runner: boxd-public` and `contents: write`. It publishes bare-filename `SHA256SUMS`, and nothing is published to npm.
- The docs site sets code in self-hosted OpenMono 1.001 and normal text in self-hosted Inter 4.1, with both licences and
  every face's SHA-256 pin in `docs/fonts/`.
- The brand guard runs as its own CI job, and the required `ci` check needs it.
- The only write-capable tools are Specter's pass-through MCP tools, so `capabilities.actions` stays empty as the
  contract requires; they remain classified in `capabilities.methods` as `mcp:*`.

## 0.0.2 (2026-12-01, release line 1)

The plugin runs on plugin-contract v0.1.1. No change below breaks an install.

- `status` records each alias's state with the contract's account telemetry: `account.signed_in.v1` when an account
  becomes ready, `account.signed_out.v1` when a ready account needs a new sign-in, and `account.needs_sign_in.v1` for
  one that has never signed in.
- The `cross-spawn` command-injection advisory, GHSA-ghv9-86vm-4v8m, is resolved: the lockfile holds 7.1.2 through the
  manifest's `overrides`.
- The release's `SHA256SUMS` names its files by bare name, so `sha256sum -c SHA256SUMS` passes in the folder a person
  downloads.

## 0.0.1 (2026-12-01, release line 1)

The plugin's code is unchanged.

- `README.md`: states what the plugin does, its contract, its highlights and a 30-second start, and pins `v0.0.1` in
  the install line.

## 0.0.0 (2026-11-25, release line 1)

The first release, on OpenCode `>=2.4.1 <2.5.0` (tested on 2.4.1) and plugin-contract v0.

- One manifest (`capabilities` in `package.json`) and one `register` call wiring the seven methods through the agent
  tool, Code Mode and RPC: `status`, `probe`, `events_list`, `search_companies`, `get_company`, `list_saved_searches`
  and `saved_search_results`.
- Accounts through Specter's hosted MCP server, one server per alias (`specter`, `specter-<alias>`), with a separate
  `specter-team` integration for the team API key. The plugin's own tools are `accounts: none`.
- The `specter.saved` events source: companies added to one saved company search, with a cursor bound to plugin, source,
  account and scope, a 60-day gap, and a metered cost per company.
- Specter's own MCP tools passed through as `mcp:*`, classified `write` because their catalogue is not recorded yet.
- `get_company`, `saved_search_results` and `events_list` are reads with `effect: ask`: they spend the team's credits and
  ask before running at every access level.
- Generated docs from the manifest, two skills (`specter`, `specter-write`), unit, conformance, real 2.4.1 host and pack
  tests, and `plugin-kit check` in CI.

### Removed since v0.0.1

- The `/specter-status` command and the TUI status view. `status` is now the contract's `specter_status` tool and the
  `specter` RPC method, so there is no app-specific command or TUI to keep.
- The status RPC id `specter.deals` and the tools RPC `specter.deals.tools`, including `describe`. The contract's one RPC
  id is `specter`, with one method per declared tool; `describe` is diagnostics only under contract §18.
- The key integration id `specter`. The team key is `specter-team`, so the per-alias MCP servers keep the names
  `specter` and `specter-<alias>`.
- The `NOT_RELEASED` source-install gate. Installs come only from release tags with the committed `dist/`; there is no
  source install left to gate.
- The old status surface: the free key check (accepted/rejected/unconfirmed), the MCP credit-use line, a user-configured
  server's adoption/conflict report, the visible/unknown MCP tool counts, shadowed-skill reporting, the permissions
  block and the untested-host warning. The contract's `statusAnswer` reports the manifest, the host range, each alias's
  MCP server state, the unguarded agents and one next step, and makes no upstream call; cost stays in the manifest.
- The bespoke MCP server adoption and conflict handling. The contract's `accounts` module registers one server per alias.
- The shared kit scripts (release, drift, copies, icons, forbidden, tested-hosts, capture-tools, native-manifest and
  changelog), the old app-specific package key, the `opencode` key and the top-level `sources` key, contract-1 code, the
  old `./tui` export and the TUI module. `plugin-kit` owns the shared checks, and `capabilities` is the one manifest.
