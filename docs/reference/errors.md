# Errors

Every failure reads `CODE: What happened. Next step: What to do.` The code is stable, so a script can branch on it;
the next step says what a person can do now.

The full table of codes is generated from the contract into the
[README](https://github.com/we-the-rebel-alliance/specter-plugin#reference), one line for each.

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
- **`TOO_LARGE`**: one event is larger than the source's 65,536-byte page budget. The read is refused rather than
  answered as a cut page; the event itself is too large for this source.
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
- **`SOURCE_UNKNOWN`**: `events_list` or `probe` named a source this plugin does not have. Both serve `specter.saved`;
  pass `"saved"`, or leave `source` out.

A grant sent to the RPC door is `GRANT_INVALID`: this plugin registers no grant verifier, so it cannot accept a grant.
Use a permission ask in a session instead.

The rest of the table is not a call this plugin can answer. `PLAN_INVALID`, `PLAN_USED` and `SOURCE_DISABLED` belong to a
plugin that writes, schedules or turns a source off, and `BUDGET_EXCEEDED` to a plugin that enforces a budget; this one
declares no action, no bus event and no budget, so a call never reaches them.
