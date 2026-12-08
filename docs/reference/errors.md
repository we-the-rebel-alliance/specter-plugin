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
- **`CURSOR_INVALID`**: a cursor belongs to the plugin, source, account and scope that issued it. Pass it with the same
  `account` and `scope`, or start again with `since`.
- **`CURSOR_EXPIRED`**: Specter no longer keeps the history the cursor names. Read again with `since`; a gap page
  restarts at the earliest line Specter keeps.
- **`RATE_LIMITED`**: Specter's rate limit or the team's credit budget stopped the read. The error carries Specter's
  wait; wait for it rather than retrying in a loop.
- **`BUDGET_EXCEEDED`**: the contract's code for a read that would cost more than the person allows. This plugin never
  raises it, because every credit spend asks first instead.
- **`TOO_LARGE`**: one event is larger than the source's `maxBytes`. Lower `limit`, or raise the source's `maxBytes`.
- **`PERMISSION_DENIED`**: the access level or an ask refused a call that spends credits. Raise `options.access`, or
  approve the ask.
- **`INPUT_INVALID`**: the input does not match the method's schema, or Specter refused a field. Read the tool's schema
  before the call.
- **`HOST_UNTESTED`**: OpenCode is outside `>=2.4.1 <2.5.0`. Install the tested release, or set `allowUntestedHost`
  only when you accept an untested host.
- **`OPTIONS_INVALID`**: an option is unknown or has the wrong type. The error names it; a typo cannot leave the plugin
  more open than you meant.
- **`UNAVAILABLE`**: Specter could not be reached, or its plan excludes the endpoint (`403 NOT_PERMITTED`, with the
  request ID to quote to Specter's support). A missing answer is unknown, never zero: an unanswered page is not an
  empty page. Try again, then read `status`.
- **`SCHEMA_VIOLATION`**: an answer does not keep the contract's shape, or a bundled `skills/<id>/SKILL.md` has invalid
  YAML, no name or description, or an empty body. The skill error names the file; fix it, then reload the plugin.

The rest of the table, `PLAN_INVALID`, `PLAN_USED`, `GRANT_INVALID` and `SOURCE_DISABLED`, belongs to a plugin that
writes or schedules. This one declares no action and no bus event, so a call never reaches them. `SOURCE_UNKNOWN` is
reachable: `events_list` and `probe` answer it when a call names a source this plugin does not have.
