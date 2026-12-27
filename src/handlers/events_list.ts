// `events_list`: the saved-search feed. The register resolves the account alias (the page and cursor belong to it); the
// provider reads with the team key and binds the cursor to the key's non-secret tag, the source and the canonical
// saved-search id. Validation and gap pages make no provider call; a billable page asks freshly on stock OpenCode
// with an unknown-price credit bound and runs, while a hosted path keeps the verified finite USD requirement.
import { EVENTS_LIST_INPUT_SCHEMA, PAGE_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/events"
import { creditCeilingOf, creditCostLine, refuseMissingSpendProof, refuseOverCreditCeiling } from "./spend.js"
import type { HandlerDeps } from "./types.js"

const EVENTS_INPUT = {
  ...EVENTS_LIST_INPUT_SCHEMA,
  properties: {
    ...(EVENTS_LIST_INPUT_SCHEMA.properties as Record<string, unknown>),
    cost: { type: "string", default: creditCostLine(25), description: "The forced confirmation's unknown-price disclosure; callers omit it." },
  },
} as const

export function createEventsHandler(deps: HandlerDeps) {
  return {
    description:
      "List companies Specter added to one saved company search since a cursor, oldest first, metadata only. Give scope.search with a cursor or since. Billable pages cost at most 30 credits; stock OpenCode asks fresh with an unknown-price credit bound, hosted paths need USD proof. Gap pages are uncharged.",
    input: EVENTS_INPUT,
    output: PAGE_SCHEMA,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      const { cost: _disclosure, ...request } = input
      const preflight = await deps.provider.savedSearchPreflight(request, call.account, call.signal)
      if (preflight.kind === "page") return preflight.page
      if ((deps.spendAuthority ?? "plugin-local") === "host") refuseMissingSpendProof("events_list", preflight.maxCredits, " for this call (1 credit per company Specter returns)")
      refuseOverCreditCeiling("events_list", preflight.maxCredits, creditCeilingOf(deps.options))
      return await deps.provider.savedSearchPage(request, call.account, call.signal)
    },
  }
}
