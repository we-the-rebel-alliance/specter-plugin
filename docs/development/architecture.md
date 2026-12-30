# Architecture

Unofficial plugin. Not affiliated with Specter.

## Layers

| Layer | Module | What it does |
| --- | --- | --- |
| Entry | `src/index.ts` | `Plugin.define` and one `register` call; `assertHost` first. |
| Manifest | `src/manifest.ts` | Reads and validates `capabilities` from the installed `package.json`; the register, access and accounts use the one value. |
| Accounts | `src/accounts.ts` | One Specter MCP server per alias through the contract's `accounts` module, and the separate `specter-team` key integration. |
| Handlers | `src/handlers/` | One handler per method: `status`, `accounts_list`, `accounts_add`, `accounts_remove`, `probe`, `events_list`, `search_companies`, `get_company`, `list_saved_searches`, `saved_search_results`, `saved_searches_snapshot`, `companies_snapshot`. |
| Provider | `src/provider/` | The REST client (`request.ts`), Specter's records and views (`companies.ts`), the saved-search cursor and gap (`saved.ts`), the client (`src/provider/specter.ts`), and the one place its addresses and headers are named (`endpoints.ts`). |
| Skills | `src/skills.ts` | Reads `skills/<id>/SKILL.md`, parses its frontmatter as YAML (block scalars included) and validates the name, description and body; setup calls `registerSkills(ctx)` once, which registers every skill through `ctx.skill.transform` and returns the disposer. |

`src/index.ts` wires doors 1, 2 and 3 through `register(ctx, manifest, handlers)`; no handler adds a tool, registers an RPC method,
evaluates a permission rule or checks an account. `register` validates every input and answer, resolves `account`, calls
`ctx.permission.assert` once per call, applies the generated access rules and builds the bus from its one RPC registration.
The gate asserts the method's action `<name>.<method>` and every operation the manifest declares on
`<alias>:<operation>`; the handlers rely on that one gate and do not assert again.

The manifest declares no bus events. Specter's MCP server is registered per alias, and its undeclared tools follow
OpenCode's rules under allow-by-default `access: "all"`, `ask-changes` asks freshly, `read-only` refuses them, and they
may change data or spend team credits past the daily free allowance. The plugin makes no provider write, and a nudge
after one would need a per-request hook, which the standard bans, so no `changed` event is declared. The manifest's
`actions` stays empty for the same reason: the plugin has no preview and commit method for an action to name, and
Specter's REST endpoints used here are reads.

## Accounts and sign-ins

The account mechanism is `mcp`: `registerAccounts` registers one Specter MCP server per alias (`specter`,
`specter-<alias>`), each with its own OAuth, while refusing the reserved `team` alias so no server can collide with
`specter-team`. Per-alias `revoke` cleanup and disconnect watching keep aliases isolated. The team key is not an account: `registerSpecterAccounts` declares the
`specter-team` integration with one `key` method, and reads the key at call time through
`ctx.integration.connection.active` and `.resolve`. A missing key is `NEEDS_SIGN_IN`, whose next step names `/connect`.

Nothing is cached. Every call reads the key, sends it only to the REST base, and stores no response: status makes no
upstream call, and the saved-search cursor lives in the consumer's state, bound to plugin, source, account alias,
saved-search id and the team key's non-secret binding tag. A changed team key, alias or search refuses the old cursor.

## Provider

- `src/provider/endpoints.ts` names Specter's MCP URL, REST base, `X-API-Key` header and support address once.
- `src/provider/request.ts` handles redirects by hand, caps the body, and retries only a free read. A call that may spend
  credits is never retried; its timeout, redirect, body-stream and 5xx failures report an uncertain outcome with
  reconciliation guidance and no retry advice, because Specter may already have charged the first attempt.
- `src/provider/errors.ts` maps Specter's documented answers to the contract's codes: 401 and key-refusing 403s are
  `NEEDS_SIGN_IN`; 402 is the provider's credit limit (`RATE_LIMITED`, with Specter's wait); a retention 422 is
  `CURSOR_EXPIRED` on the cursor feed and `INPUT_INVALID` on a direct saved-search read; other 400/404/422 answers are
  `INPUT_INVALID`; 429 is `RATE_LIMITED`; a 5xx is `UNAVAILABLE`. A paid call whose post-dispatch outcome is unknown is
  reported uncertain with reconciliation guidance and no automatic retry advice.
- `src/handlers/spend.ts` is the pre-dispatch boundary for paid reads. `specter.saved` and `specter.companies` are
  `metered` without units, so their credit price is unknown. On stock OpenCode (`plugin-local`), the paid handlers add `price unknown: unit credits, limit <credits>` to any permission check when prompted, and allowed calls run under the person's OpenCode rules (a configured credit ceiling still refuses over-bound calls). On a hosted path without an authenticated
  USD spend bound and finite ceiling, they refuse with `BUDGET_EXCEEDED` before any provider fetching. Measured credits
  are never converted to USD. Free reads, key and account recovery, and the uncharged gap page stay usable.
- `src/provider/companies.ts` checks the records and cuts them to the fields the plugin uses. A record it does not
  recognise fails the page, never drops the item. `list_saved_searches` returns every company search and fails
  explicitly if Specter's answer is cut, never silently truncating at a fixed count.
- `src/provider/saved.ts` is the feed's pure state machine: a cursor carries a window, the offset reached, a lookahead
  cutoff, a tail of anchors and compact hashes of the companies already listed. It never carries ids or content, and its
  worst case is under the contract's 1,024-character cursor limit.

## OpenCode APIs

Only public `@opencode/plugin` 2.6.7 APIs: `Plugin.define`, `ctx.app.version`, `ctx.options`, `ctx.agent`,
`ctx.integration`, `ctx.mcp`, `ctx.permission`, `ctx.rpc`, `ctx.skill` and `ctx.tool` through the contract's modules.
No private host module and no internal import. The host gate refuses only a host that lacks a required API; a release other than 2.6.7 starts and reports untested status.

## Build and tests

`scripts/build.mjs` bundles `src/index.ts` into one self-contained ESM file, `dist/index.js`, leaving only
`@opencode/plugin` and Node built-ins external. The contract is a devDependency and is bundled; the kit is never bundled.
`dist/` is committed, because an OpenCode install of the tag runs no build: regenerate it with `npm run bundle`, and CI
runs `npm run bundle && git diff --exit-code dist/` so a stale bundle fails. `scripts/check.mjs` runs the plugin's lint,
typecheck, bundle, unit and conformance-fixture suites, the real 2.6.7 host suite, the pack suite, `plugin-kit check`,
the brand guard and the generated-doc check.
