# Specter plugin for OpenCode

Specter is deal data for venture and growth firms: company profiles, company IDs resolved from a domain, and the saved
company searches a team keeps. This plugin connects OpenCode to it. Specter's own hosted MCP server is registered once
per account alias and holds each person's sign-in; the plugin's own tools use the team's Specter API key to resolve and
read companies, to list the saved searches shared with the API, and to follow the companies added to one saved search
as a cursor-based feed.

It is for a person at a firm that uses Specter and works in OpenCode: the companies they track, the searches their team
saved, and a feed an automation can collect without a model in the loop. Several accounts can be signed in at once, one
per alias. The plugin writes nothing to Specter.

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
