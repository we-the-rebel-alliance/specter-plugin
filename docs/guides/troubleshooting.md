# Troubleshooting

## The plugin's tools are absent

Ask the agent for `tools.specter.status`. If the plugin is not there at all, check that `opencode.json` names the
release tag and that OpenCode was restarted. `status` names the plugin's version and the host range; a refused host is
`HOST_UNTESTED`, and an unknown option is `OPTIONS_INVALID`, which names it.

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
- **`PERMISSION_DENIED`**: the access level or an ask refused a call that spends credits. See
  [configuration](../configuration.md) for the three levels.
- **`CURSOR_INVALID` or `CURSOR_EXPIRED`**: read again with `since`; a gap page restarts at the earliest line Specter
  keeps.
- **`RATE_LIMITED`**: wait for the period Specter's answer names. The key's plan and its credit budget decide both the
  rate and the credits.

[Errors](../reference/errors.md) has the rest, one line each.

## The feed answers `gap`

A cursor older than Specter's 60-day window cannot be read on. The gap is answered once, with the earliest readable
line; apply the page, then read on with the cursor it returns. See [automations](../automations.md).

## A page is `TOO_LARGE`

One event is larger than the source's 65,536-byte page budget. The read is refused rather than answered as a cut page:
a cut page would lose history. The event itself is too large for this source, so it cannot be delivered as it stands.

## A Specter MCP tool is missing

`status` lists each alias's MCP server state. A server that is disabled, failed or still connecting explains a missing
tool, and `status` names the next step. The plugin passes Specter's own tools through unchanged: it does not add,
rename or remove one.
