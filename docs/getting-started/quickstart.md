# Quick start

After [installation](installation.md), sign in to `specter` in `/mcps` and add the team key in `/connect`, then ask
OpenCode for something only Specter knows:

```text
Which companies did we add to the saved search "Portfolio watch" last week?
```

The agent loads the `specter` skill for the reads, and `specter-write` before a call that spends credits.

## The plugin's tools

| Tool | What it does | Cost |
| --- | --- | --- |
| `specter_status` | The plugin's state, its host range and each alias. | Free |
| `specter_accounts_list` | Every configured account alias with its server and active state. | Free |
| `specter_probe` | The team key's owner, as its fingerprint, and nothing it reads. | Free |
| `specter_events_list` | The `specter.saved` feed: companies added to one saved company search since a cursor. | 1 credit per company returned |
| `specter_search_companies` | Resolve 1 to 50 domains to Specter company IDs, at most five matches a domain. | Free |
| `specter_get_company` | One company's profile by its Specter ID. | 1 credit per result returned |
| `specter_list_saved_searches` | The saved company searches shared with the API, as `{ id, label }`. | Free |
| `specter_saved_search_results` | One saved company search's matches, a page at a time. | 1 credit per result returned |

In Code Mode every one of them is `tools.specter.<method>`, for example `await tools.specter.status()`.

## Reads, and the credits they spend

`get_company`, `saved_search_results` and `events_list` spend the team's credits, so the manifest gives them
`effect: ask`: they ask before running at every access level, and a refusal is `PERMISSION_DENIED`. `options.access`
sets the ceiling for the rest:

| `access` | Free reads | Credit-spending reads | Specter's MCP tools (write) |
| --- | --- | --- | --- |
| `all` (default) | run | ask | run |
| `ask-changes` | run | ask | ask |
| `read-only` | run | ask | denied |

The last matching rule wins, so an agent's own stricter rules and your saved approvals still win.
[Configuration](../configuration.md) has every option.

## Specter's own tools

Specter's MCP tools are passed through and appear under the same `specter` namespace, one server per alias. Their
catalogue is not recorded in this repository yet, so the manifest declares `mcp:*` as `write`: a tool the plugin has not
classified is treated like a change, never widened to a read, and follows the change column above.

## The saved-search feed

`events_list` reads `specter.saved`: the companies Specter added to one saved company search since a cursor. The scope
is the search's id, which the free saved-search list shows. A cursor older than Specter's 60-day window answers one
`gap` and restarts at the earliest readable line.

```js
// State: { cursor?: string }
const page = await tools.specter.events_list({
  account: "work",
  scope: { search: "5432" },
  ...(state.cursor === undefined ? {} : { cursor: state.cursor }),
})
if (page.gap) console.log(`gap since ${page.gap.since}`)
for (const event of page.events) console.log(event.external_id, event.title)
return { state: { cursor: page.cursor } }
```

[Automations](../automations.md) has the loop and the gap rules in full.

## Several accounts

With more than one alias, name the account in a call to `events_list` or `probe`. Leaving it out is
`ACCOUNT_REQUIRED`, whose next step lists the aliases:

```js
await tools.specter.events_list({ account: "work", scope: { search: "5432" } })
```

The plugin's four own REST tools take no account: they use the team key, which serves every alias.
[Accounts](../accounts.md) has the whole model.

## Next

- [Capabilities](../capabilities.md): every method, the source and the pass-through tools.
- [Errors](../reference/errors.md): the shape of a failure and the next step.
- [Security](../reference/security.md): what leaves the machine.
