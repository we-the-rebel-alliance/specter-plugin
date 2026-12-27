# Capabilities

Unofficial plugin. Not affiliated with Specter.

What the plugin declares in `capabilities` in `package.json`, and what each part means for a person and an agent. The
table is generated from the manifest: edit the manifest, never the section.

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
| `saved_search_results` | read | none | `searches.companies.results` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `specter.saved` | events | `x-specter/company` | `events_list` | work | true | `searches.companies.results` | metered |

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

## Methods

Every method is reachable as an agent tool, in Code Mode (`tools.specter.<method>`) and over RPC
(`POST /api/rpc/specter/<method>`), through one `register` call. `status`, `accounts_list`, `probe` and `events_list`
are read methods; the rest are the plugin's own reads.

- `status` reads OpenCode's own state: the host range, each alias's MCP server state, and the agents whose rules no longer
  give the generated rules their effect. No upstream call.
- `accounts_list` returns every configured account alias in the options' order with its MCP server, non-secret connection
  details and `active` state without mutating active credentials. No upstream call.
- `probe` reads the free credit balance to confirm the team key, and answers the static unverified owner
  `{ id: "unverified:specter-team-key", label: "Specter team API key", verified: false }`, never a person, key hash or
  provider subject.
- `events_list` is the `specter.saved` feed. Its billable page would spend credits, bounded at 30 per call (up to 25
  page records plus up to 5 overlap records); an expired cursor still answers its uncharged gap page with zero credits.
- `search_companies` and `list_saved_searches` are free and come from Specter's Find-company-ID and saved-search list.
- `get_company` spends 1 credit when it returns a profile (0 on a miss) and `saved_search_results` spends 1 credit per
  result, bounded by `limit` (1 to 100). All three paid methods keep `effect: ask`: they ask freshly before running at
  every access level with `price unknown: unit credits, limit <credits>` and run on stock OpenCode; a hosted path
  without independently verified finite USD proof refuses with `BUDGET_EXCEEDED` before any provider request. Input
  validation, key and account recovery, free reads and uncharged gap pages remain available.
- Specter's own MCP server is registered per alias under the per-alias server names. Its tools are not declared in the
  manifest, so every call asks freshly (even under `allow *`), `read-only` refuses them, and calls past the daily free
  allowance may change data or spend team credits.

`specter.saved` declares `cost.class: metered` without `units`, which means the unit price is unknown, never free and
never zero. Specter publishes no verified credit-to-USD price, and no USD price is invented or derived. On stock
OpenCode, the three paid handlers disclose their bounded credits in the fresh forced prompt (`get_company` up to 1
credit, `saved_search_results` up to its `limit` of 1 to 100 credits, and `events_list` up to 30 credits per call) and
run after approval; a configured credit ceiling refuses over-bound calls before dispatch. A hosted path keeps the strict
requirement for an independently verified spend bound and finite USD ceiling, and refuses before dispatch without one.

## Sources

`specter.saved` is an events feed over one saved **company** search. It is personal (`private: true`), category `work`,
because it returns company and deal metadata that may be private to the firm; mixed or unknown saved-search content stays
personal rather than relaxing the source. Its one scope key is `search`, and every read must name exactly one canonical
decimal safe-integer saved-search id string, the same grammar `list_saved_searches` suggests: digits with no leading
zeros unless the id is `0`, at most `9007199254740991`. An omitted or empty scope, a list, a non-canonical or
out-of-range id, or an unknown key is `INPUT_INVALID`. It pages by cursor, holds the cursor back when Specter's answer is
cut or malformed, and answers one `gap` when the cursor's watermark is older than Specter's 60-day window. The cursor is
bound to plugin, source, account alias, saved-search id and the team key's non-secret binding tag. It lists companies
only: people, talent and other products are personal data and are not in the source. An event is metadata (id, name);
a full profile uses `get_company` (asks freshly with an unknown-price credit bound on stock OpenCode). The source advertises
no `signals`: it is pull only, and there is no snapshot source in this plugin.

## Actions

None. The plugin writes nothing to Specter: it reads companies and searches, and its own methods are all `read`.

## Bus events

None. The plugin makes no write and has no webhook, so it emits no `changed` nudge; apps poll through the RPC methods and
keep their own cursors.
