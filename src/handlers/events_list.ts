// `events_list`: the saved-search feed. The register resolves the account alias (the page and cursor belong to it); the
// provider reads with the team key and binds the cursor to the key's non-secret tag, the source and the canonical
// saved-search id. Validation and gap pages make no provider call; on stock OpenCode a billable page carries an
// unknown-price credit bound on permission checks when prompted and runs, while a hosted path keeps the verified finite
// USD requirement.
import { EVENTS_LIST_INPUT_SCHEMA, PAGE_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/events"
import { refuseDailyCreditLimit } from "../daily-limit.js"
import { ProviderError } from "../provider/errors.js"
import { creditCeilingOf, creditCostLine, refuseMissingSpendProof, refuseOverCreditCeiling } from "./spend.js"
import type { HandlerDeps } from "./types.js"

const EVENTS_INPUT = {
  ...EVENTS_LIST_INPUT_SCHEMA,
  properties: {
    ...(EVENTS_LIST_INPUT_SCHEMA.properties as Record<string, unknown>),
    cost: { type: "string", default: creditCostLine(25), description: "Metered credit cost disclosure carried on permission checks when prompted; callers omit it." },
  },
} as const

function actualCreditsOf(page: { readonly cost?: { readonly units?: readonly { readonly per?: string; readonly count?: number }[] } }, fallback: number): number {
  const unit = page.cost?.units?.find((entry) => entry.per === "company")
  return typeof unit?.count === "number" && Number.isSafeInteger(unit.count) && unit.count >= 0 ? unit.count : fallback
}

export function createEventsHandler(deps: HandlerDeps) {
  return {
    description:
      "List companies Specter added to one saved company search since a cursor, oldest first, metadata only. Give scope.search with a cursor or since. Billable pages cost at most 30 credits and share the account's UTC-day credit limit (default 150). Gap pages are uncharged.",
    input: EVENTS_INPUT,
    output: PAGE_SCHEMA,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      const { cost: _disclosure, ...request } = input
      const preflight = await deps.provider.savedSearchPreflight(request, call.account, call.signal)
      if (preflight.kind === "page") return preflight.page
      if ((deps.spendAuthority ?? "plugin-local") === "host") refuseMissingSpendProof("events_list", preflight.maxCredits, " for this call (1 credit per company Specter returns)")
      refuseOverCreditCeiling("events_list", preflight.maxCredits, creditCeilingOf(deps.options))
      const budget = deps.dailyBudget
      const reservation = budget === undefined ? undefined : await budget.tryReserve(call.account, preflight.maxCredits, (deps.now ?? Date.now)())
      if (reservation !== undefined && !reservation.ok) {
        refuseDailyCreditLimit(preflight.maxCredits, reservation.used, reservation.limit, reservation.retryAfterSec)
      }
      try {
        const page = await deps.provider.savedSearchPage(request, call.account, call.signal)
        if (budget !== undefined && reservation !== undefined) {
          await budget.reconcile(call.account, reservation.day, reservation.reserved, actualCreditsOf(page, preflight.maxCredits))
        }
        return page
      } catch (error) {
        if (budget !== undefined && reservation !== undefined && error instanceof ProviderError && error.code === "NEEDS_SIGN_IN") {
          await budget.reconcile(call.account, reservation.day, reservation.reserved, 0)
        }
        throw error
      }
    },
  }
}
