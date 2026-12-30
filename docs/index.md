# Specter plugin for OpenCode

Specter is deal data for venture and growth firms: company profiles, company IDs resolved from a domain, and the saved
company searches a team keeps. This plugin connects OpenCode to it. Specter's own hosted MCP server is registered once
per account alias and holds each person's sign-in; the plugin's own tools use the team's Specter API key to resolve
companies, list saved searches and read saved-search and company table snapshots. Paid reads carry an unknown-price credit bound on any permission check when prompted; hosted paths refuse them without verified USD proof, and uncharged gap pages still answer.

It is for a person at a firm that uses Specter and works in OpenCode: the companies they track, the searches their team
saved, and a feed an automation can collect without a model in the loop. Several accounts can be signed in at once, one
per alias. The plugin writes nothing to Specter. The plugin's own permissions are allow-by-default under `options.access: "all"`: `ask-changes` prompts before the mutating admin methods `accounts_add` and `accounts_remove`, `read-only` denies them, and explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit` always apply. Specter's undeclared MCP tools follow OpenCode's rules under `access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they may change data or spend team credits past the daily free allowance. The `specter.saved` source is personal (`private: true`), category
`work`, and pull only: it advertises no signal, declares `cost.class: metered` without units, and refuses billable reads
on hosted paths without an independent spend bound and credit-to-USD price mapping. The `specter.saved-searches` and
`specter.companies` sources are table snapshots; both are personal work data and `specter.companies` is metered without
units and bounded by the daily credit limit.

Unofficial plugin: not affiliated with Specter, and not endorsed by it.

## Start here

- [Installation](getting-started/installation.md): add the plugin, and sign in twice.
- [Quick start](getting-started/quickstart.md): the first question, the access levels and the feed.
- [Configuration](configuration.md): every option and a full example.
- [Accounts](accounts.md): one Specter MCP server per alias, and the one team key.
- [Capabilities](capabilities.md): every method, the source and what each costs.
- [Errors](reference/errors.md): the shape of a failure and the next step.

## How it is put together

```mermaid
flowchart LR
  agent[OpenCode agent] --> plugin[specter plugin]
  plugin -->|one MCP server per alias, the person's OAuth| mcp[Specter MCP server]
  plugin -->|X-API-Key, the team's key| rest[Specter REST API]
```

Two sign-ins, deliberately separate. Specter's MCP server answers for one person and is the only holder of that
person's OAuth. The team's REST key answers for the whole team, is metered in credits, and never stands in for a
person's account. [Architecture](development/architecture.md) has the layers and the modules.
