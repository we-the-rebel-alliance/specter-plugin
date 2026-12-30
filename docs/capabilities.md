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

## Methods

Every method is reachable as an agent tool, in Code Mode (`tools.specter.<method>`) and over RPC
(`POST /api/rpc/specter/<method>`), through one `register` call. All own methods are reads except the two account-slot
admins `accounts_add` and `accounts_remove`.

- `status` reads OpenCode's own state: the host range, each alias's MCP server state, and the agents whose rules no longer
  give the generated rules their effect. No upstream call.
- `accounts_list` returns every configured account alias in the options' order with its MCP server, non-secret connection
  details and `active` state without mutating active credentials. No upstream call.
- `accounts_add` and `accounts_remove` manage dynamic account slots at runtime and are the only mutating admin methods.
- `probe` reads the free credit balance to confirm the team key, and answers the static unverified owner
  `{ id: "unverified:specter-team-key", label: "Specter team API key", verified: false }`, never a person, key hash or
  provider subject.
- `events_list` is the `specter.saved` feed. Its billable page would spend credits, bounded at 30 per call (up to 25
  page records plus up to 5 overlap records); an expired cursor still answers its uncharged gap page with zero credits.
  Without any scope it answers an empty, uncharged page and makes no provider read.
- `search_companies`, `list_saved_searches` and `saved_searches_snapshot` are free and come from Specter's
  Find-company-ID and saved-search list.
- `get_company` spends 1 credit when it returns a profile (0 on a miss), `saved_search_results` spends 1 credit per
  result, bounded by `limit` (1 to 100), and `companies_snapshot` spends 1 credit per company row, bounded by `limit`
  (the source fixes 25). The paid methods carry `price unknown: unit credits, limit <credits>` in `metadata.input.cost` on any permission check when prompted through `metadata: { required: true, input }` with no saved answer; a hosted path without
  independently verified finite USD proof refuses with `BUDGET_EXCEEDED` before any provider request. Input validation,
  key and account recovery, free reads and uncharged gap pages remain available.
- Permissions are allow-by-default under `options.access: "all"`: every non-denied method runs without a forced prompt, `ask-changes` prompts before the mutating admin methods `accounts_add` and `accounts_remove`, and `read-only` denies them. A method's `effect: "deny"`, explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit` always apply. Add a rule for a paid read when you want it to ask or be refused.
- Specter's own MCP server is registered per alias under the per-alias server names. Its tools are not declared in the
  manifest, so under `access: "all"` they follow OpenCode's permission rules, `ask-changes` asks freshly, `read-only`
  refuses them, and calls past the daily free allowance may change data or spend team credits.

`specter.saved` and `specter.companies` declare `cost.class: metered` without `units`, which means the unit price is
unknown, never free and never zero. Specter publishes no verified credit-to-USD price, and no USD price is invented or
derived. Paid handlers carry their bounded credits on any permission check when prompted (`get_company` up to 1 credit,
`saved_search_results` up to its `limit` of 1 to 100 credits, `companies_snapshot` up to its `limit` of 25 credits, and
`events_list` up to 30 credits per call); a configured credit ceiling refuses over-bound calls before dispatch, and
`options.dailyCreditLimit` (`150` credits by default) caps each account's UTC day for `specter.saved` and `specter.companies` and always applies. A hosted path keeps the strict requirement for an independently verified spend bound and finite USD
ceiling, and refuses before dispatch without one.

## Sources

`specter.saved` is an events feed over one saved **company** search. It is personal (`private: true`), category `work`,
because it returns company and deal metadata that may be private to the firm; mixed or unknown saved-search content stays
personal rather than relaxing the source. Its one scope key is `search`, and a scoped read must name exactly one
canonical decimal safe-integer saved-search id string, the same grammar `list_saved_searches` suggests: digits with no
leading zeros unless the id is `0`, at most `9007199254740991`. An empty scope, a list, a non-canonical or out-of-range
id, or an unknown key is `INPUT_INVALID`; a read with no scope at all answers an empty, uncharged page and makes no
provider read. It pages by cursor, holds the cursor back when Specter's answer is cut or malformed, and answers one
`gap` when the cursor's watermark is older than Specter's 60-day window. The cursor is bound to plugin, source, account
alias, saved-search id and the team key's non-secret binding tag. It lists companies only: people, talent and other
products are personal data and are not in the source. An event is metadata (id, name); a full profile uses
`get_company`. The source advertises no `signals`: it is pull only.

`specter.saved-searches` is a `table` snapshot backed by `saved_searches_snapshot`: every saved company search shared
with the API as `id` and `label`. It is free, personal (`private: true`), category `work`, has no scope and advertises
no signal.

`specter.companies` is a `table` snapshot backed by `companies_snapshot`: one saved company search's first 25 matches
as company profile rows. It is personal, category `work`, declares `cost.class: metered` without units and
`dailyLimit: { limit: 150, unit: "credit" }`, and scopes the read to one saved search with a scalar `search` key listed
by `list_saved_searches`. Its `searchId` parameter is bound to that scope key.

## Actions

None. None of the Specter REST endpoints this plugin uses writes data: `/companies/resolve`, `/companies/{id}`,
`/searches`, `/searches/companies/{id}/results` and `/organization/credits` are reads. Specter's write-capable MCP
tools are undeclared pass-through tools owned by the vendor server, and a contract action needs its own preview and
commit methods, not an `mcp:*` tool. `accounts_add` and `accounts_remove` are local admin account-slot methods, not
provider actions.

## Bus events

None. The plugin makes no write and has no webhook, so it emits no `changed` nudge; apps poll through the RPC methods and
keep their own cursors.
