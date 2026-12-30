// `saved_search_results`: one saved company search's matches, page by page, optionally only what was added since a moment.
// It spends credits (1 per result returned, bounded by the page's limit of 1 to 100). On stock OpenCode it carries an
// unknown-price credit bound on permission checks when prompted and runs under the person's rules; a hosted path still
// refuses without a verified finite USD ceiling. For a feed with a cursor, use events_list. It uses the team key and
// takes no account alias.
import { companyView, isSavedSearchId } from "../provider/companies.js"
import { refuse } from "../provider/errors.js"
import { COMPANY_VIEW, COST, STRING, TRUST } from "./schemas.js"
import { creditCeilingOf, creditCostLine, refuseMissingSpendProof, refuseOverCreditCeiling, savedSearchCreditLimit } from "./spend.js"
import type { HandlerDeps } from "./types.js"

/** The most results one call returns: Specter takes up to 5000, and a page that size is not an answer. */
const RESULTS_MAX = 100

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-](\d{2}):(\d{2}))$/
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

/**
 * Strict RFC 3339 date-time with a real Gregorian calendar date and a valid numeric offset or Z. The schema's format
 * check runs before the permission ask at the register; this same check guards a direct handler call.
 */
export function isRfc3339DateTime(value: string): boolean {
  if (value.length > 40) return false
  const match = RFC3339.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (month < 1 || month > 12) return false
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const normal = DAYS[month - 1]
  if (normal === undefined) return false
  const limit = month === 2 && leap ? 29 : normal
  if (day < 1 || day > limit) return false
  if (hour > 23 || minute > 59 || second > 59) return false
  if (match[8] !== "Z") {
    if (Number(match[9]) > 23 || Number(match[10]) > 59) return false
  }
  return true
}

const RESULTS_INPUT = {
  type: "object",
  properties: {
    searchId: {
      ...STRING,
      minLength: 1,
      maxLength: 16,
      pattern: "^(?:0|[1-9][0-9]{0,15})$",
      description: "The saved company search's canonical decimal safe-integer id.",
    },
    newResultsAfter: {
      type: "string",
      maxLength: 40,
      format: "date-time",
      pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$",
      description: "Only companies added to the search on or after this RFC 3339 moment, with Z or a numeric offset. Specter keeps additions for 60 days.",
    },
    page: { type: "integer", minimum: 0, maximum: 10_000, description: "The page to read, counting from 0." },
    limit: { type: "integer", minimum: 1, maximum: RESULTS_MAX, default: 25, description: `How many companies to return, 1 to ${RESULTS_MAX}; 25 by default.` },
    cost: { ...STRING, default: creditCostLine(25), description: "Metered credit cost disclosure carried on permission checks when prompted; callers omit it." },
  },
  required: ["searchId"],
  additionalProperties: false,
} as const

const RESULTS_OUTPUT = {
  type: "object",
  properties: {
    searchId: STRING,
    page: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1 },
    companies: { type: "array", items: COMPANY_VIEW },
    /** True when Specter's answer was cut at the inline cap: the page is shorter than what was charged for. */
    truncated: { type: "boolean" },
    cost: COST,
    trust: TRUST,
  },
  required: ["searchId", "page", "limit", "companies", "truncated", "cost", "trust"],
  additionalProperties: false,
} as const

export function createSavedSearchResultsHandler(deps: HandlerDeps) {
  return {
    description:
      "The companies matching one saved company search, page by page, optionally added since a moment. Costs 1 credit per result, bounded by limit (1 to 100; default 25), discloses an unknown-price credit bound on permission checks when prompted; hosted paths need USD proof. For a feed, use events_list.",
    input: RESULTS_INPUT,
    output: RESULTS_OUTPUT,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly signal: AbortSignal }) {
      const searchId = input["searchId"]
      if (typeof searchId !== "string" || !isSavedSearchId(searchId)) {
        refuse("INPUT_INVALID", "A saved-search id must be a canonical decimal safe integer from the free saved-search list", "Call list_saved_searches, then pass its id as a string.")
      }
      const rawLimit = input["limit"]
      if (rawLimit !== undefined && (typeof rawLimit !== "number" || !Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > RESULTS_MAX)) {
        refuse("INPUT_INVALID", `limit must be a whole number from 1 to ${RESULTS_MAX}`, "Pass a limit from 1 to 100, or leave it out for 25.")
      }
      const limit = savedSearchCreditLimit(rawLimit)
      const rawPage = input["page"]
      if (rawPage !== undefined && (typeof rawPage !== "number" || !Number.isSafeInteger(rawPage) || rawPage < 0 || rawPage > 10_000)) {
        refuse("INPUT_INVALID", "page must be a whole number from 0 to 10000", "Pass page 0 or a later page returned by a previous read.")
      }
      const page = typeof rawPage === "number" ? rawPage : 0
      const after = input["newResultsAfter"]
      if (after !== undefined && (typeof after !== "string" || !isRfc3339DateTime(after))) {
        refuse(
          "INPUT_INVALID",
          "newResultsAfter must be a real RFC 3339 date-time with Z or a numeric offset",
          "Pass a date such as 2026-11-19T09:00:00Z with a valid calendar date and offset within ±23:59, or omit newResultsAfter.",
        )
      }
      await deps.provider.requireKey(call.signal)
      if ((deps.spendAuthority ?? "plugin-local") === "host") refuseMissingSpendProof("saved_search_results", limit, ` for this call (1 credit per result returned, bounded by limit ${limit})`)
      refuseOverCreditCeiling("saved_search_results", limit, creditCeilingOf(deps.options))
      const result = await deps.provider.savedSearchResults(
        { searchId, ...(typeof after === "string" ? { newResultsAfter: after } : {}), page, limit },
        call.signal,
      )
      return {
        searchId: result.searchId,
        page: result.page,
        limit: result.limit,
        companies: result.companies.map(companyView),
        truncated: result.truncated,
        cost: { credits: result.credits },
        trust: "untrusted",
      }
    },
  }
}
