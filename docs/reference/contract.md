# Contract

Unofficial plugin. Not affiliated with Specter.

What this repository is for, what it publishes and consumes, and who runs it. The
[README](https://github.com/we-the-rebel-alliance/specter-plugin#contract) states the five lines; this page says the same
in full.

## For

A person at a venture or growth firm that uses Specter and works in OpenCode, who wants the firm's deal data in an
agent's hands. The plugin resolves 1 to 50 company domains to Specter company IDs, lists the saved company searches
shared with the team's API key and as a table snapshot, reads company profiles, pages through one search's matches,
reads one search's first matches as a company table snapshot and follows the companies added to one saved company
search. The `specter.saved` and `specter.companies` sources are metered without units; on a hosted path without host
spend proof or a credit-to-USD price the paid reads refuse before dispatch, while uncharged gap pages still answer.
Several people or firms stay apart, one account alias each.

## Not for

Specter's own service, its deal data and its MCP catalogue: Specter owns them, and this plugin only reaches them. The
plugin holds no sign-in of its own: each person signs in to Specter's hosted MCP server through OpenCode's OAuth, and the
team API key stays in OpenCode and is read at call time. It is not the plugin plumbing: `plugin-contract` holds the
manifest, register and accounts modules it builds on. It is not the agent host: OpenCode provides that. The plugin adds
no write of its own; Specter's undeclared MCP tools follow OpenCode's permission rules under allow-by-default
`access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they may change data or spend team credits
past the daily free allowance.

## Publishes

A GitHub Release for each annotated `v<version>` tag on a `master` commit whose CI passed, such as `v0.0.9`. The
release carries the package tarball with the committed `dist/index.js`,
the two skills and the assets, the conformance report and `SHA256SUMS`. Nothing is published to npm: a consumer pins the tag.

The plugin's API is plugin-contract wire version 2, the manifest's `capabilities.version`. It targets OpenCode 2.6.7;
other releases start and report untested status, `host.tested` is empty pending stock binary proof, and the
`specter.saved` source carries its `x-specter/company` records with category `work`, `private: true` and metered cost
without units. `specter.saved-searches` is a free `table` snapshot and `specter.companies` is a metered `table`
snapshot bounded by the daily credit limit.

## Consumes

- `plugin-contract` `v0.8.3`, the version `package.json` pins over `git+https`, resolved in `package-lock.json` at
  commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`.
- OpenCode's public `@opencode/plugin` 2.6.7 API, pinned exactly in `package.json` together with `@opencode/sdk` and
  `@opencode/client`.
- Specter's REST API v1 at `https://app.tryspecter.com/api/v1`, and Specter's hosted MCP server at
  `https://mcp.tryspecter.com/mcp`. Neither has a release of ours to pin: the API version is in the path, and the MCP
  server is the vendor's own.

No other repository is a source; the plugin bundles what it uses into `dist/index.js` and has no runtime dependency.

## Run by

The OpenCode hosts that install it: a team's host, and a person's own OpenCode, each from a release tag. `deploy` does
not run it.
