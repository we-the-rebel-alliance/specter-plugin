# Quick start

After [installation](installation.md), sign in to `specter` in `/mcps` and add the team key in `/connect`, then ask
OpenCode for something only Specter knows:

```text
Which companies did we add to the saved search "Portfolio watch" last week?
```

The agent loads the `specter` skill for the reads, and `specter-write` before a paid call that may spend credits.

## The plugin's tools

| Tool | What it does | Cost |
| --- | --- | --- |
| `tools.specter.status` | The plugin's state, its host range and each alias. | Free |
| `tools.specter.accounts_list` | Every configured account alias with its server and active state. | Free |
| `tools.specter.probe` | The team key's static unverified owner label, and nothing it reads. | Free |
| `tools.specter.events_list` | The `specter.saved` feed: companies added to one saved company search since a cursor. | Asks fresh with an unknown-price credit bound (up to 30 credits per call); hosted paths refuse without USD proof. Gap pages are uncharged |
| `tools.specter.search_companies` | Resolve 1 to 50 domains to Specter company IDs, at most five matches a domain. | Free |
| `tools.specter.get_company` | One company's profile by its Specter ID. | Asks fresh with an unknown-price credit bound (1 credit when it returns a profile); hosted paths refuse without USD proof |
| `tools.specter.list_saved_searches` | The saved company searches shared with the API, as `{ id, label }`. | Free |
| `tools.specter.saved_search_results` | One saved company search's matches, a page at a time. | Asks fresh with an unknown-price credit bound (1 credit per result, bounded by `limit`); hosted paths refuse without USD proof |

In Code Mode every one of them is `tools.specter.<method>`, for example `await tools.specter.status()`.

## Reads, and the credits they spend

`get_company`, `saved_search_results` and `events_list` can spend the team's credits, so the manifest gives them
`effect: ask`: they ask freshly before running at every access level, and a declined ask is `PERMISSION_DENIED`. On
stock OpenCode, they run after approval with an unknown-price credit bound (`price unknown: unit credits, limit
<credits>`). On a hosted path without independently verified finite USD proof (or over a configured credit ceiling),
they refuse with `BUDGET_EXCEEDED` before any provider request. No dollar price is invented. `options.access` sets the
ceiling for the rest:

| `access` | Free reads | Paid reads |
| --- | --- | --- |
| `all` (default) | run | ask fresh, then run on stock OpenCode (hosted paths refuse without USD proof) |
| `ask-changes` | run | ask fresh, then run on stock OpenCode (hosted paths refuse without USD proof) |
| `read-only` | run | ask fresh, then run on stock OpenCode (hosted paths refuse without USD proof) |

The last matching rule wins, so an agent's own stricter rules and your saved approvals still win.
[Configuration](../configuration.md) has every option.

## Specter's own tools

Specter's MCP server is registered once per alias and signed in through OpenCode. Its tools are not declared in the
manifest, so every call asks freshly (even under `allow *`) and `read-only` refuses them. Treat every one of them as a
possible change or deletion that may spend team credits past the daily free allowance (100 calls per person per day);
use the plugin's own tools above for company and saved-search data.

## The saved-search feed

`events_list` reads `specter.saved`: the companies Specter added to one saved company search since a cursor. The source
is personal and category `work`, and its one scope key, `search`, must be exactly one canonical decimal safe-integer
saved-search id string from the free saved-search list; a missing, empty, list, non-canonical or out-of-range id is
`INPUT_INVALID`. A cursor is bound to the alias, search and team key's non-secret binding tag; one older than Specter's
60-day window answers one uncharged `gap` page, with zero credits in its cost, and restarts at the earliest readable
line. On stock OpenCode, a billable page runs after the fresh forced question with an unknown-price credit bound; on a
hosted path without independently verified USD proof, it refuses before dispatch with `BUDGET_EXCEEDED`. The source
advertises no signal: it is pull only.

```js
// State: { cursor?: string }
// On stock OpenCode a billable page asks freshly before running; hosted paths refuse with BUDGET_EXCEEDED without USD proof.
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
