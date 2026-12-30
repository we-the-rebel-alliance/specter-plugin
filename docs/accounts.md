# Accounts

Unofficial plugin. Not affiliated with Specter.

Specter signs in twice, and the two are deliberately separate:

- **Each account alias is Specter's own MCP server.** The manifest's account mechanism is `mcp`, so OpenCode holds one
  OAuth sign-in per alias, and registers Specter's MCP server per alias. A person's sign-in is theirs alone. This plugin
  registers its own methods; Specter's undeclared MCP server tools follow OpenCode's permission rules under
  allow-by-default `access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they may change data or
  spend team credits past the daily free allowance.
- **The team API key is not an account.** The four own REST tools (`search_companies`, `get_company`,
  `list_saved_searches`, `saved_search_results`), `status` and `accounts_list` use `accounts: none`. The team key serves
  the own REST tools; `events_list`, `probe`, `saved_searches_snapshot` and `companies_snapshot` are `accounts: optional`,
  because a page, a snapshot and a probe answer for one alias. The key is the separate integration `specter-team`, so
  alias `team` is reserved and refused in `options.accounts`; it never stands in for a person's account, and its probe
  names the static unverified owner `unverified:specter-team-key` with `verified: false`, never a key hash used as a
  provider identifier.

## Mechanism

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

The profile has no fields.
<!-- /generated:accounts -->

## Sign in per alias

Add one entry to `options.accounts` per alias. Each alias becomes a server named `<plugin>` for `default` and
`<plugin>-<alias>` otherwise:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.9",
      "options": { "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

Then sign in to each server in `/mcps`:

| Alias | Server in `/mcps` |
| --- | --- |
| `default` (no `accounts` option) | `specter` |
| `work` | `specter-work` |
| `personal` | `specter-personal` |

The team key is separate: in `/connect`, choose **Specter team API key** and paste the team's key from Specter's API
Console. One key serves every alias's own tools; the key does not change with `account`.

## Picking an account in a call

`events_list`, `probe`, `saved_searches_snapshot` and `companies_snapshot` take `account`. With one alias it may be
left out; with more than one, leaving it out is `ACCOUNT_REQUIRED`, whose next step lists the aliases, and an alias the
plugin does not have is `ACCOUNT_UNKNOWN`.

```js
// tools.specter.events_list in Code Mode, with the work alias.
// Permissions are allow-by-default; add an OpenCode ask or deny rule to prompt or block the paid read.
// Hosted paths refuse with BUDGET_EXCEEDED without USD proof.
tools.specter.events_list({ account: "work", scope: { search: "5432" } })
```

A page and its cursor belong to one account and one saved search, and to the team key's non-secret binding tag: a cursor
issued for `work` read under `personal`, with another `scope.search`, or after the team key changes is
`CURSOR_INVALID`, never a silent restart. When an alias's MCP credential is replaced or dropped, the alias watcher calls
its revoke hook so the changed account is treated as a new one. The four own REST tools (`search_companies`,
`get_company`, `list_saved_searches`, `saved_search_results`) take no `account`; they use the team key and report
`default` as their internal account. `events_list`, `probe`, `saved_searches_snapshot` and `companies_snapshot` take
the alias, because a page, snapshot and probe answer for one alias even though the data behind them is the team's; the
feed's scoped `scope.search` is exactly one canonical decimal safe-integer saved-search id string (no leading zeros
unless `0`, at most `9007199254740991`), and an empty, list, non-canonical, out-of-range or unknown scope is
`INPUT_INVALID`. A feed read with no scope at all answers an empty, uncharged page without a provider read.

## Team key limits

The key is the team's. Everyone who uses it spends from one credit pool and one rate limit, and Specter cannot tell who
made a call. Paid reads carry an unknown-price credit bound on any permission check when prompted; explicit user OpenCode rules and `options.dailyCreditLimit` always apply, and a configured credit ceiling still refuses over-bound calls. `options.dailyCreditLimit` caps each account's UTC day for `specter.saved` and `specter.companies`; hosted paths refuse before dispatch without verified USD proof. The key is sent only to Specter's REST API, in
the `X-API-Key` header, and never appears in a status line, a log line or a result.
