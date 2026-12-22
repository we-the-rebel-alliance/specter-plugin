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
to read companies, to list and page through saved company searches, and to follow the companies added to one saved
search as a cursor-based feed. It is for a person at a firm that uses Specter who wants that data in their agent's
hands. Several accounts can be signed in at once, one per alias. It is unofficial: not affiliated with Specter, and not
endorsed by it.

## What it does

- Resolve 1 to 50 company domains to Specter company IDs, free, with at most five matches a domain.
- Read a company's profile by its Specter ID, and page through one saved company search's matches.
- List the saved company searches shared with the API, as `{ id, label }`, to choose the one a feed reads.
- Follow the companies Specter adds to one saved search as a cursor-based feed, for a collector or an automation.
- Pass Specter's own MCP tools through, one server and one OAuth sign-in per person.
- Report each alias's state and the one next step with `status`, list configured aliases with `accounts_list`, and read the team key's owner with `probe`.

## Contract

- **For:** a person at a venture or growth firm that uses Specter and works in OpenCode: the firm's deal data in an
  agent's hands, with company profiles and IDs resolved from a domain, the saved company searches the team keeps, and a
  cursor-based feed of companies added to one saved search.
- **Not for:** Specter's own service, data or MCP catalogue: Specter owns and holds them. Not for the plugin plumbing:
  `plugin-contract` holds the manifest, register and accounts. Not for the agent host: OpenCode runs it. The plugin adds
  no write of its own.
- **Publishes:** the GitHub Release `v<version>`: the package tarball with the committed `dist/index.js`, the skills and
  the assets, plus `conformance.json` and `SHA256SUMS`. The manifest is at plugin-contract wire version 1, on OpenCode
  `>=2.5.1 <2.7.0`, tested on 2.6.4. Nothing is published to npm.
- **Consumes:** `plugin-contract` `v0.0.0-beta`, pinned in `package.json` and resolved in `package-lock.json` over
  `git+https` at commit `06404083bb6a9f201e05c95410afefcbee0ca570`; OpenCode's public `@opencode/plugin` 2.6.4 API;
  Specter's REST API v1 at
  `https://app.tryspecter.com/api/v1` and its hosted MCP server at `https://mcp.tryspecter.com/mcp`.
- **Run by:** the OpenCode hosts that install it: a team's host, and a person's own OpenCode, each from a release tag.
  `deploy` does not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.0.0-beta/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **Specter's tools, unchanged.** Its MCP tools are the vendor's own and appear under the same `specter` namespace, per
  alias; the plugin adds no wrapper.
- **The team key is not an account.** It is separate from every person's sign-in, read at call time, and sent only in
  the `X-API-Key` header to Specter's REST API: never in a status line, a log line or a result.
- **One account per alias.** `specter` for `default` and `specter-<alias>` for the others, each with its own OAuth, so
  two people or two firms stay apart.
- **Credits are asked for.** `get_company`, `saved_search_results` and `events_list` spend the team's credits, so they
  ask before running at every access level, including `all`.
- **A cursor-based feed.** A cursor is bound to plugin, source, account and scope, and Specter's 60-day window answers
  one `gap` rather than inventing history it no longer keeps.
- **No runtime dependencies.** The built entry is committed, so an install needs no build step.
- **Provider text is data.** Every answer is marked `trust: "untrusted"`, and a company name never chooses the next
  tool.
- **Two skills, loaded at start.** `specter` covers the reads, and `specter-write` a call that spends credits.

## 30-second start

```sh
# install the plugin, then restart OpenCode
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.7

# in OpenCode: /connect, choose "Specter team API key", then /mcps and sign in to specter
# then ask: "Which companies did we add to the saved search Portfolio watch last week?"
opencode
```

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

## Development

You need Node 24, and Bun 1.4 for the host and pack suites.

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` runs lint, typecheck, the bundle, the unit, conformance, real-host and pack suites, `plugin-kit check`,
the brand guard and the generated-doc drift check. CI calls the organisation's reusable plugin workflow at `master` with
`opencode-version: "2.6.4"` for lint, typecheck, the committed `dist/`, the unit tests, `plugin-kit check`, the
generated-doc check, the docs site, actionlint and an install smoke test, then runs conformance, host, pack, docs and
brand as their own jobs, and `repo-check` runs the organisation's repository standard; `ci` is the one required check.
[CONTRIBUTING.md](CONTRIBUTING.md) has each step, and [testing](docs/development/testing.md) has the suites.

## Release

A release is the tag `v<version>` on a `master` commit whose CI passed. `npx plugin-kit release <version>` writes the
`CHANGELOG.md` section and the version, and makes one commit and one tag; the owner pushes them. The Release workflow
calls the organisation's reusable plugin release, which checks the tag, packs the committed `dist/` with the
conformance report and bare-name `SHA256SUMS`, and creates the GitHub Release. Nothing is published to npm: a consumer
pins the tag, and the committed `dist/index.js` is what the tag installs. Only the owner decides a release.

## Licence

MIT. See [LICENSE](LICENSE).

Specter is a trademark of its owner. This plugin is not affiliated with or endorsed by Specter.

## Reference

The tables below are generated from the manifest in `package.json`.

<details>
<summary>Methods, sources and bus events</summary>

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `probe` | read | optional | none |
| `events_list` | read | optional | `searches.companies.results` |
| `search_companies` | read | none | `companies.resolve` |
| `get_company` | read | none | `companies.get` |
| `list_saved_searches` | read | none | `searches.list` |
| `saved_search_results` | read | none | `searches.companies.results` |
| `mcp:*` | write | none | none |

### Sources

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|
| `specter.saved` | events | `x-specter/company` | `events_list` | metered |

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

</details>

<details>
<summary>Error codes</summary>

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
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

</details>
