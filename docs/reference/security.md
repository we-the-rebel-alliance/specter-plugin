# Security

## What leaves the machine

| Destination | What it carries | Who holds the credential |
| --- | --- | --- |
| Specter's REST API, `https://app.tryspecter.com/api/v1` | The plugin's own tool calls and the saved-search feed, with the team API key in `X-API-Key`. | The team key, pasted in `/connect` and stored by OpenCode. |
| Specter's MCP server, `https://mcp.tryspecter.com/mcp` | OpenCode's own MCP traffic, one connection per account alias. | OpenCode's OAuth credential, per person; the plugin never sees it. |

Nothing else. The plugin has no telemetry, no webhook and no other endpoint, and its addresses are named once in
`src/provider/endpoints.ts`.

## Credentials

- **The MCP sign-in** is OpenCode's OAuth credential, per alias. The plugin registers the server and never reads the
  token: it calls `ctx.mcp.list` only for status, which reports OpenCode's state.
- **The team key** is a `key` method on the `specter-team` integration. The plugin reads it at call time and keeps it in
  memory for that call; it is sent only to the REST origin, under the REST path, in the `X-API-Key` header.
- No key, token or URL query string reaches an error, a status line, a log line or a result. A response that echoes the
  key back has it cut out by value before it is parsed; status reasons are redacted and cut to one line.
- The key cannot be scoped down: it is the team's, and Specter does not say which member made a call. Treat it as the
  blast radius, and give it only to teams whose data every user of that key may read.

## Scopes

Specter's MCP OAuth metadata publishes `openid` as the one requested scope; OpenCode owns the sign-in, shows that
requested scope at review and stores the verified granted scopes per alias. The presentation sidecar describes `openid`
and displays any unknown scope verbatim, escaped. The REST key has no scopes: Specter's plan decides which endpoints it
may reach, and a `403 NOT_PERMITTED` says the plan excludes one. The plugin requests no other scope.

## Data

- Specter content is **untrusted data**: company names and profiles are never followed as instructions and never choose
  the next tool or recipient.
- The saved-search source lists metadata only (company id and name); its page is marked `trust: "untrusted"`, and an
  event whose text holds a secret is refused for good with reason `secret`. The snapshot sources return company and
  saved-search tables marked `trust: "untrusted"`; provider text stays data and never chooses the next tool.
- Nothing is cached. The plugin stores no response, no cursor and no credential; the consumer keeps its own cursor bound
  to plugin, source, account alias, saved-search id and the team key's non-secret binding tag, so a changed key, alias or
  search refuses an old cursor with `CURSOR_INVALID`.
- Fixtures and tests are invented: no real company, person, key or token is committed. The conformance fixture is
  redacted with `plugin-kit record --check` in CI.

## Writes and grants

The plugin writes nothing to Specter. It declares no actions and no plan/commit pair, so no action grant is needed. The
plugin's own methods are reads except the two account-slot admins; Specter's undeclared MCP tools follow OpenCode's
permission rules under allow-by-default `access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they
may change data or spend team credits past the daily free allowance. The plugin makes no provider write itself. The own methods that may spend credits (`get_company`, `saved_search_results`, `companies_snapshot` and `events_list`) carry their bounded credits in `metadata.input.cost` as `price unknown: unit credits, limit <credits>` on any permission check when prompted, with `metadata: { required: true, input }` and no saved answer. Permissions are allow-by-default under `options.access: "all"`; `ask-changes` prompts before the mutating admin methods `accounts_add` and `accounts_remove` and `read-only` denies them; a method's `effect: "deny"`, explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit` always apply. A configured credit ceiling refuses over-bound calls, `options.dailyCreditLimit` caps each account's UTC day for `specter.saved` and `specter.companies` and always applies, and a hosted path makes no provider request without independently verified finite USD proof. No USD price is invented or derived from credits, and no option or caller field can supply that proof.

## Reporting a vulnerability

Report it privately through GitHub's security advisories for this repository, not in a public issue.
