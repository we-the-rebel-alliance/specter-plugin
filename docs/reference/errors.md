# Errors

Every failure reads `CODE: What happened. Next step: What to do.` The code is stable, so a script can branch on it;
the next step says what a person can do now.

The full table of codes is generated from the contract into the
[README](https://github.com/we-the-rebel-alliance/specter-plugin#errors), one line for each.

## The common ones

- **`NEEDS_SIGN_IN`**: the team key is missing, or Specter refused it. Run `/connect`, choose **Specter team API key**
  and paste a current key from Specter's API Console. An alias whose MCP server needs a sign-in is a separate state:
  sign in again for that server in `/mcps`.
- **`ACCOUNT_REQUIRED`**: more than one alias is configured and the call named none. Pass `account`; the refusal's next
  step lists the aliases. `ACCOUNT_UNKNOWN` means the alias is not one `options.accounts` declares, and
  `ACCOUNT_MISMATCH` means the item belongs to another account.
- **`CURSOR_INVALID`**: a cursor belongs to the plugin, source, account alias, saved-search id and team key that issued
  it. Pass it with the same `account`, `scope.search` and connected key, or start again with `since`.
- **`CURSOR_EXPIRED`**: Specter no longer keeps the history the cursor names. Read again with `since`; a gap page
  restarts at the earliest line Specter keeps. A direct `saved_search_results` call with a `newResultsAfter` older than
  60 days is `INPUT_INVALID`, not a cursor gap.
- **`RATE_LIMITED`**: Specter's rate limit or the team's credit budget stopped the read. The error carries Specter's
  wait; wait for it rather than retrying in a loop.
- **`TOO_LARGE`**: one event, page or snapshot answer is larger than the source's `maxBytes`. Lower `limit`, or raise
  the source's `maxBytes`.
- **`PERMISSION_DENIED`**: the access level, a user OpenCode `ask` rule or an action grant refused the call. Permissions
  are allow-by-default under `all`; `ask-changes` asks before mutating methods and `read-only` denies them. Approve the
  ask or adjust the OpenCode rule for the action.
- **`BUDGET_EXCEEDED`**: a hosted paid Specter read has no independently verified spend bound and credit-to-USD mapping
  (or a request exceeded a configured credit ceiling), so it was refused before any provider request and no credit was
  spent. Use the free reads or lower the request bound.
- **`INPUT_INVALID`**: the input does not match the method's schema, or Specter refused a field. `newResultsAfter` must
  be a real RFC 3339 date-time with a valid calendar date and offset, checked before the permission check. Read the tool's
  schema before the call.
- **`OPTIONS_INVALID`**: an option is unknown or has the wrong type. The error names it; a typo cannot leave the plugin
  more open than you meant.
- **`UNAVAILABLE`**: Specter could not be reached or answered unexpectedly, or its plan excludes the endpoint (`403
  NOT_PERMITTED`, with the request ID to quote to Specter's support). A missing answer is unknown, never zero: an
  unanswered page is not an empty page. For a paid read whose outcome is uncertain, check the team's credit usage in
  Specter before any new paid read and do not retry automatically; otherwise read `status` before a free retry.
- **`SCHEMA_VIOLATION`**: an answer does not keep the contract's shape, or a bundled `skills/<id>/SKILL.md` has invalid
  YAML, no name or description, or an empty body. The skill error names the file; fix it, then reload the plugin.
- **`SOURCE_UNKNOWN`**: a method named a source this plugin does not have. The sources are `saved`, `saved-searches` and
  `companies`; pass the method's own source, or leave `source` out where the method allows it.

The rest of the table is not a call this plugin can answer. `PLAN_INVALID`, `PLAN_USED`, `GRANT_INVALID` and
`SOURCE_DISABLED` belong to a plugin that writes, schedules or turns a source off; this one declares no action, no bus
event and no write route, so a call never reaches them.
