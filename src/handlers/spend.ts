// The one boundary before a Specter credit-spending read. Specter publishes no credit-to-USD price. On stock OpenCode
// the paid read runs after the register's fresh forced question with an honest unknown-price credit bound, and a
// user-configured credit ceiling (when present) still refuses over-bound work. A hosted path keeps the strict USD
// requirement: without a host-supplied independently verified spend bound and finite USD ceiling it refuses before any
// provider request. No option, caller field, environment value or fallback invents a dollar price.
import { refuse } from "../provider/errors.js"

/** Where a call's spend bound comes from: a hosted USD path or stock OpenCode's unknown-price credit disclosure. */
export type SpendAuthority = "host" | "plugin-local"

/** The one sentence every stock-OpenCode credit confirmation carries. */
export function creditCostLine(limit: number): string {
  return `price unknown: unit credits, limit ${limit}`
}

/** The credit bound of a saved-search results page: one credit per result, bounded by the caller's limit (default 25). */
export function savedSearchCreditLimit(limit: unknown): number {
  return typeof limit === "number" && Number.isFinite(limit) && limit >= 1 && limit <= 100 ? Math.trunc(limit) : 25
}

/**
 * The credit bound of one events_list page: one vendor page plus, inside a window past offset zero, the read overlap.
 * A fresh page is bounded by the caller's page limit (default 100) capped at 25; a cursor page is bounded by 30.
 */
function eventsCreditLimit(limit: unknown, hasCursor: boolean): number {
  if (hasCursor) return 30
  const requested = typeof limit === "number" && Number.isFinite(limit) && limit >= 1 && limit <= 500 ? Math.trunc(limit) : 100
  if (requested < 5) return Math.max(1, requested)
  return Math.min(25, Math.floor(requested / 5) * 5)
}

/** Refuse a hosted paid read with the exact credit bound and why no independent host spend proof exists. */
export function refuseMissingSpendProof(method: string, credits: number, detail: string): never {
  const unit = credits === 1 ? "credit" : "credits"
  refuse(
    "BUDGET_EXCEEDED",
    `${method} can spend up to ${credits} Specter ${unit}${detail}, but Specter publishes no price per credit in USD and the host supplies no independently verified spend bound or finite USD ceiling, so the call was refused before any provider request`,
    "No provider request was sent and no credit was spent. Use the free reads (search_companies, list_saved_searches, probe, status and accounts_list); paid reads stay blocked until the host supplies an independently verified credit-to-USD mapping and finite spend ceiling.",
  )
}

/** Refuse a credit bound over the user's configured ceiling when one is present in the trusted options. */
export function refuseOverCreditCeiling(method: string, credits: number, ceiling: number | undefined): void {
  if (ceiling === undefined || credits <= ceiling) return
  const unit = credits === 1 ? "credit" : "credits"
  refuse(
    "BUDGET_EXCEEDED",
    `${method} can spend up to ${credits} Specter ${unit}, over the configured ceiling of ${ceiling} credit${ceiling === 1 ? "" : "s"}, so the call was refused before any provider request`,
    "No provider request was sent and no credit was spent. Lower the request's bound or raise the configured credit ceiling, then try again.",
  )
}

/** The trusted credit ceiling option, when the host or caller configured one. */
export function creditCeilingOf(options: Readonly<Record<string, unknown>>): number | undefined {
  const candidates = [options["maxCredits"], options["maxCreditsPerCall"]]
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 1) return candidate
  }
  return undefined
}

/** One forced-confirmation request as the register built it. Only its action and metadata are read. */
export interface PermissionRequestLike {
  readonly action?: unknown
  readonly metadata?: unknown
  readonly [key: string]: unknown
}

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The credit bound the paid methods disclose in a permission ask. */
function disclosedLimit(method: string, input: Record<string, unknown>): number {
  if (method === "get_company") return 1
  if (method === "saved_search_results" || method === "companies_snapshot") return savedSearchCreditLimit(input["limit"])
  return eventsCreditLimit(input["limit"], typeof input["cursor"] === "string" && input["cursor"].length > 0)
}

/**
 * Add the contract's unknown-price credit cost line to a permission request for one of Specter's paid reads. It never
 * removes the register's required flag, never adds a saved answer, and leaves every other request field untouched so
 * the host still decides.
 */
export function withSpendDisclosure(request: PermissionRequestLike): PermissionRequestLike {
  if (typeof request.action !== "string" || !request.action.startsWith("specter.")) return request
  const method = request.action.slice("specter.".length)
  if (method !== "get_company" && method !== "events_list" && method !== "saved_search_results" && method !== "companies_snapshot") return request
  if (!plain(request.metadata)) return request
  const input = plain(request.metadata["input"]) ? request.metadata["input"] : {}
  const limit = disclosedLimit(method, input)
  return {
    ...request,
    metadata: {
      ...request.metadata,
      required: true,
      input: { ...input, cost: creditCostLine(limit) },
    },
  }
}
