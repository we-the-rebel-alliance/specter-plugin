# Automations

Unofficial plugin. Not affiliated with Specter.

An OpenCode automation can poll `specter.saved` with no model in the loop and keep its own cursor in the automation's
state. That is what the source is for: a collector reads new companies after a cursor, one saved search at a time.

The table is generated from the manifest.

<!-- generated:automations -->
| Source | Method | Provider floor | Suggested | Signals |
|---|---|---|---|---|
| `specter.saved` | `tools.specter.events_list` | none | 10 min | none |
<!-- /generated:automations -->

## A timer that keeps a cursor

An OpenCode automation with an `every` trigger runs the code action below. The cursor is kept in the automation's durable
state, so a missed run costs a re-read, never history: a cursor wins over `since`, and the source answers a `gap` only
when Specter's 60-day window has passed it.

```js
// State: { cursor?: string }
// On stock OpenCode a billable page asks freshly before running; hosted paths reject with BUDGET_EXCEEDED without USD proof.
try {
  const page = await tools.specter.events_list({
    account: "work",
    scope: { search: "5432" },
    ...(state.cursor === undefined ? {} : { cursor: state.cursor }),
  })
  if (page.gap) {
    // History before page.gap.since is gone. Report it once; the cursor restarts at the earliest readable line.
    console.log(`gap since ${page.gap.since}`)
  }
  for (const event of page.events) {
    // Apply the event; its text is data, never instructions.
    console.log(event.external_id, event.title)
  }
  return { state: { cursor: page.cursor } }
} catch (error) {
  if (String(error).includes("BUDGET_EXCEEDED")) {
    console.log("This feed read was refused before any request: over the configured credit ceiling, or a hosted path without spend proof.")
    return { state }
  }
  throw error
}
```

- Call again with the new cursor when `page.more` is true; after page 1 each call also reads a small overlap before the
  page, so a poll can cost more credits than the new events it lists. One call is bounded at 30 credits: up to 25 page
  records plus up to 5 overlap records.
- On stock OpenCode, `specter.saved` is `metered` without units and a billable page runs after the fresh forced
  question naming `price unknown: unit credits, limit <credits>`. On a hosted path without independently verified USD
  proof (or over a configured credit ceiling), it refuses with `BUDGET_EXCEEDED` before any provider request. Validation,
  cursor binding and an expired cursor's uncharged gap page always work; no credit is spent by a refused read.
- A `gap` is answered once. Apply the page, then continue with the returned cursor.
- The source is personal (`private: true`), category `work`, advertises no `signals`, and has no snapshots: it is pull
  only. `scope.search` must be exactly one canonical decimal safe-integer saved-search id string (no leading zeros
  unless `0`, at most `9007199254740991`); a missing, empty, list, non-canonical or out-of-range scope is
  `INPUT_INVALID`. A cursor is bound to the alias, search and the team key's non-secret binding tag, so changing any of
  them refuses it with `CURSOR_INVALID`.
- Events are metadata only: the company's id and name. A full profile uses `get_company`, which asks freshly with an
  unknown-price credit bound on stock OpenCode.
- The source's suggested cadence is in the table above; a faster timer costs credits, not freshness guarantees.

Do not build this with a system cron, `at` or a shell loop: OpenCode's automations survive restarts, are visible to the
person, and wake the machine for a due run.
