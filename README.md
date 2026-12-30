# Specter plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"Specter","tagline_1":"Specter intelligence in OpenCode.","tagline_2":"Companies, founders, talent signals and lists.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/specter-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/specter-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/specter-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/specter-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/specter-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 ____                  _
/ ___| _ __   ___  ___| |_ ___ _ __
\___ \| '_ \ / _ \/ __| __/ _ \ '__|
 ___) | |_) |  __/ (__| ||  __/ |
|____/| .__/ \___|\___|\__\___|_|
      |_|

   Specter intelligence in OpenCode.
   Companies, founders, talent signals and lists.
```

<div align="center">

**Specter intelligence in OpenCode. Companies, founders, talent signals and lists.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/specter-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/specter-plugin/security/policy)

</div>

<!-- header:end -->

Specter is deal data for venture and growth firms: company profiles, company IDs resolved from a domain, and the saved
company searches a team keeps. This plugin connects an OpenCode agent to it. Specter's own hosted MCP server is
registered once per account alias and holds each person's sign-in; the plugin's own tools use the team's Specter API key
for free company and saved-search reads and for the credit-spending reads. Permissions are allow-by-default under
`options.access: "all"`: `ask-changes` prompts before the plugin's mutating admin methods (`accounts_add`,
`accounts_remove`) and `read-only` denies them; explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit`
always apply. A paid read carries `price unknown: unit credits, limit <credits>` in `metadata.input.cost` on any
permission check when prompted and never invents a USD amount. A hosted path keeps the strict finite USD requirement. It
is for a person at a firm that uses Specter who wants that data in their agent's hands. Several accounts can be signed
in at once, one per alias. It is unofficial: not affiliated with Specter, and not endorsed by it.

## What it does

- Resolve 1 to 50 company domains to Specter company IDs, free, with at most five matches a domain.
- Read a company's profile by its Specter ID, page through one saved company search's matches, and read a saved
  search's first matches as a table snapshot: these paid reads carry an unknown-price credit bound on permission checks
  when prompted and stay refused on a hosted path without independently verified finite USD proof.
- List the saved company searches shared with the API, as `{ id, label }`, and as the `specter.saved-searches` table
  snapshot, to choose the one a feed reads.
- Follow the companies Specter adds to one saved search as a cursor-based feed; uncharged gap pages make no provider
  read, and billable pages are bounded at 30 credits per call.
- Register Specter's hosted MCP server once per account alias for per-person OAuth; Specter's MCP tools are not declared
  in the manifest. Under allow-by-default `access: "all"` they follow OpenCode's permission rules, `ask-changes` asks
  afresh, `read-only` refuses them, and calls past the daily free allowance may spend team credits or change data.
- Report each alias's state and the one next step with `status`, list configured aliases with `accounts_list`, read the
  team key's owner with `probe`, and add or remove dynamic account slots with the mutating admin methods `accounts_add`
  and `accounts_remove`.

## Contract

- **For:** a person at a venture or growth firm that uses Specter and works in OpenCode: the firm's deal data in an
  agent's hands, with company profiles and IDs resolved from a domain, the saved company searches the team keeps, and a
  cursor-based feed of companies added to one saved search.
- **Not for:** Specter's own service, data or MCP catalogue: Specter owns and holds them. Not for the plugin plumbing:
  `plugin-contract` holds the manifest, register and accounts. Not for the agent host: OpenCode runs it. The plugin adds
  no write of its own.
- **Publishes:** a GitHub Release for each tag, such as `v0.0.9`: the package tarball with the committed `dist/index.js`, the
  skills and the assets, plus the conformance report and `SHA256SUMS`. The manifest is at plugin-contract wire version
  2, targeting OpenCode 2.6.7 with `tested` empty pending stock binary proof; other releases start and report untested
  status. Nothing is published to npm.
- **Consumes:** `plugin-contract` `v0.8.3`, pinned in `package.json` to `git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3`
  and resolved in `package-lock.json` over `git+https` at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`; the
  OpenCode public plugin API, targeting 2.6.7; Specter's REST API v1 at
  `https://app.tryspecter.com/api/v1` and its hosted MCP server at `https://mcp.tryspecter.com/mcp`.
- **Run by:** the OpenCode hosts that install it: a team's host, and a person's own OpenCode, each from a release tag.
  `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/cccf84a31421717b335bde9f7d06bf86e5a863ec/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **Per-alias MCP sign-in.** Specter's hosted MCP server is registered once per alias under `specter` or
  `specter-<alias>`, and OpenCode holds each person's OAuth session. The plugin declares its own methods; Specter's
  undeclared MCP tools follow OpenCode's rules under allow-by-default `access: "all"`, `ask-changes` asks afresh,
  `read-only` refuses them, and they may change data or spend team credits past the daily free allowance.
- **The team key is not an account.** It is separate from every person's sign-in, read at call time, and sent only in
  the `X-API-Key` header to Specter's REST API: never in a status line, a log line or a result. Its hash is never used
  as a provider identifier; the probe owner is the static unverified label `unverified:specter-team-key` with
  `verified: false`.
- **One account per alias.** `specter` for `default` and `specter-<alias>` for the others, each with its own OAuth, so
  two people or two firms stay apart.
- **Credits are metered with an unknown price.** The `specter.saved` and `specter.companies` sources are `metered`
  without units, never `free`. `get_company`, `saved_search_results`, `events_list` and `companies_snapshot` carry
  `price unknown: unit credits, limit <credits>` in `metadata.input.cost` on any permission check when prompted, with
  `metadata: { required: true, input }` and no saved answer. The credit bounds are 1 for `get_company`, `limit`
  (1 to 100) for `saved_search_results` and `companies_snapshot`, and at most 30 per call for `events_list`. Stock
  OpenCode runs allowed calls and reports measured credits with no dollar price; a hosted path keeps the strict
  requirement for an independently verified finite USD ceiling and refuses before dispatch without it. Configured
  credit ceilings still refuse over-bound calls, the daily credit limit covers `specter.saved` and `specter.companies`
  and always applies, and an expired cursor's uncharged gap page still makes no provider read.
- **Allow-by-default permissions.** Under `options.access: "all"` every non-denied method runs without a forced prompt;
  `ask-changes` prompts before the mutating admin methods `accounts_add` and `accounts_remove`, and `read-only` denies
  them. Explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit` always apply; add an OpenCode `ask` or
  `deny` rule for a paid read when you want one to prompt or be refused. A method's `effect: "deny"` also always
  applies.
- **What works on stock OpenCode.** `status`, `accounts_list`, `probe`, `search_companies`, `list_saved_searches`,
  `saved_searches_snapshot`, `get_company`, `saved_search_results`, `companies_snapshot` and `events_list` work on stock
  OpenCode under the contract's validation and permission rules. Specter's undeclared MCP tools follow OpenCode's rules
  under `access: "all"`, ask afresh under `ask-changes` and are refused under `read-only`; treat every one of them as
  a possible change or deletion that may spend team credits past the daily free allowance.
- **A cursor-based feed and two snapshots.** A cursor is bound to plugin, source, account alias, saved-search id and
  the team key's non-secret binding tag, and Specter's 60-day window answers one `gap` rather than inventing history it
  no longer keeps. The events source is personal (`private: true`), category `work`, requires one canonical decimal
  safe-integer saved-search id, and advertises no signal: it is pull only. `specter.saved-searches` and
  `specter.companies` are the contract's `table` snapshots; `specter.companies` is metered, scoped to one saved search,
  and bounded by the daily credit limit.
- **No runtime dependencies.** The built entry is committed, so an install needs no build step.
- **Provider text is data.** Every answer is marked `trust: "untrusted"`, and a company name never chooses the next
  tool.
- **Two skills, loaded at start.** `specter` covers the reads and the three sources, and `specter-write` a paid call
  that may spend credits.

## 30-second start

```sh
# install the plugin, then restart OpenCode
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.9

# in OpenCode: /connect, choose "Specter team API key", then /mcps and sign in to specter
# then ask: "Which companies did we add to the saved search Portfolio watch last week?"
opencode
```

In an app that has no `/mcps`, open its list of MCP servers in the settings and sign in there.

## Documentation

The pages below build with `mkdocs build --strict` in CI and publish to GitHub Pages from `master`.

- **Getting started:** [installation](docs/getting-started/installation.md), then
  [quick start](docs/getting-started/quickstart.md), and [configuration](docs/configuration.md).
- **Guides:** [accounts](docs/accounts.md), [automations](docs/automations.md) and
  [troubleshooting](docs/guides/troubleshooting.md).
- **Reference:** [capabilities](docs/capabilities.md), [contract](docs/reference/contract.md),
  [errors](docs/reference/errors.md) and [security](docs/reference/security.md).
- **Development:** [architecture](docs/development/architecture.md), [testing](docs/development/testing.md),
  [CI](docs/development/ci.md) and [release](docs/development/release.md).

## Capabilities

The tables below are generated from the manifest in `package.json`.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `accounts_add` | admin | none | none |
| `accounts_remove` | admin | none | none |
| `probe` | read | optional | `organization.credits` |
| `events_list` | read | optional | `searches.companies.results` |
| `search_companies` | read | none | `companies.resolve` |
| `get_company` | read | none | `companies.get` |
| `list_saved_searches` | read | none | `searches.list` |
| `saved_searches_snapshot` | read | optional | `searches.list` |
| `companies_snapshot` | read | optional | `searches.companies.results` |
| `saved_search_results` | read | none | `searches.companies.results` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `specter.saved` | events | `x-specter/company` | `events_list` | work | true | `searches.companies.results` | metered |
| `specter.saved-searches` | snapshot | `table` | `saved_searches_snapshot` | work | true | `searches.list` | free |
| `specter.companies` | snapshot | `table` | `companies_snapshot` | work | true | `searches.companies.results` | metered |

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

You need Node 24, and Bun 1.4 for the host and pack suites.

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` runs lint, typecheck, the bundle, the unit, conformance, real-host and pack suites, `plugin-kit check`,
the brand guard and the generated-doc drift check. CI calls the organisation's reusable plugin workflow at `master` with
`opencode-version: "2.6.7"` for lint, typecheck, the committed `dist/`, the unit tests, `plugin-kit check`, the
generated-doc check, the docs site, actionlint and an install smoke test, then runs conformance, host, pack, docs and
brand as their own jobs, and `repo-check` runs the organisation's repository standard; `ci` is the one required check.
[CONTRIBUTING.md](CONTRIBUTING.md) has each step, and [testing](docs/development/testing.md) has the suites.

## Release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`; the version is the one in
`package.json`. Nothing is published to npm: a consumer pins the tag, and the committed `dist/index.js` is what the tag
installs. See [release](docs/development/release.md).

## Licence

MIT. See [LICENSE](LICENSE).

Specter is a trademark of its owner. This plugin is not affiliated with or endorsed by Specter.
