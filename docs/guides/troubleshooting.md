# Troubleshooting

## The plugin's tools are absent

Ask the agent for `tools.specter.status`. If the plugin is not there at all, check that `opencode.json` names the
release tag and that OpenCode was restarted. `status` names the plugin's version and the host range, with a note when the release is untested; a missing required
host API is `UNAVAILABLE` and names it, and an unknown option is `OPTIONS_INVALID`, which names it.

## An alias asks for a sign-in

Specter's MCP server for that alias has no sign-in, or its sign-in expired. Sign in again in `/mcps` for `specter`, or
for `specter-<alias>` when the alias is not `default`, then read `status` again. The plugin never holds that sign-in;
OpenCode does.

## The team key is refused

Run `/connect`, choose **Specter team API key** and paste a current key from Specter's API Console. A key that Specter
refuses is `NEEDS_SIGN_IN`. A key whose plan excludes one endpoint is `UNAVAILABLE`, with Specter's request ID to quote
to its support. The key is the team's: everyone who uses it spends from one credit pool and one rate limit, and Specter
cannot tell who made a call.

## A call is refused

- **`ACCOUNT_REQUIRED` or `ACCOUNT_UNKNOWN`**: the call names no alias, or one the options do not declare. Name one of
  the aliases `status` lists.
- **`PERMISSION_DENIED`**: the access level or an OpenCode `ask` rule refused a call. Permissions are allow-by-default under `all`; `ask-changes` prompts before mutating calls (`accounts_add`, `accounts_remove`) and `read-only` denies them; explicit user OpenCode rules and the credit `dailyLimit` always apply. See
  [configuration](../configuration.md) for the three levels and the rules.
- **`BUDGET_EXCEEDED`**: a hosted paid read has no independently verified spend bound and credit-to-USD mapping (or a
  request exceeded a configured credit ceiling), so it was refused before any provider request and no credit was spent.
  Use the free reads or lower the request bound; do not retry the refused call.
- **`CURSOR_INVALID` or `CURSOR_EXPIRED`**: read again with `since`; a gap page restarts at the earliest line Specter
  keeps.
- **`RATE_LIMITED`**: wait for the period Specter's answer names. The key's plan and its credit budget decide both the
  rate and the credits.

[Errors](../reference/errors.md) has the rest, one line each.

## The feed answers `gap`

A cursor older than Specter's 60-day window cannot be read on. The uncharged gap is answered once, with zero credits in
its cost and the earliest readable line; the next billable page follows your OpenCode rules, while a hosted path
without independent spend proof refuses before dispatch. See [automations](../automations.md).

## A page is `TOO_LARGE`

One event or one page is larger than the source's `maxBytes`. Lower `limit`, or raise the source's `maxBytes` where the
consumer is built.

## A Specter MCP tool is missing or refused

`status` lists each alias's MCP server state. A server that is disabled, failed or still connecting explains a missing
tool, and `status` names the next step. Specter's undeclared MCP tools follow OpenCode's permission rules under
allow-by-default `access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they may change data or
spend team credits past the daily free allowance; use the plugin's own tools for company and saved-search data. The
plugin does not add, rename or remove a vendor tool.
