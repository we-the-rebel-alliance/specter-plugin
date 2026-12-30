// `companies_snapshot`: one saved company search's first matches as the contract's `table` snapshot for the
// `specter.companies` source. It spends 1 credit per company Specter returns, bounded by `limit`; stock OpenCode
// discloses an unknown-price credit bound on permission checks when prompted, and a hosted path refuses without USD proof.
import { companyView, isSavedSearchId } from "../provider/companies.js"
import { refuse } from "../provider/errors.js"
import { refuseDailyCreditLimit } from "../daily-limit.js"
import { ProviderError } from "../provider/errors.js"
import { COMPANIES_SOURCE, SNAPSHOT_TABLE_OUTPUT, STRING } from "./schemas.js"
import { creditCeilingOf, creditCostLine, refuseMissingSpendProof, refuseOverCreditCeiling } from "./spend.js"
import type { HandlerDeps } from "./types.js"

/** The most bytes one snapshot answer holds, matching the source's `maxBytes`. */
const MAX_SNAPSHOT_BYTES = 65_536
/** The contract table's row cap, and the most rows one snapshot lists. */
const MAX_ROWS = 500
/** The most results one call asks Specter for. */
const LIMIT_MAX = 100
const LIMIT_DEFAULT = 25

const INPUT = {
  type: "object",
  properties: {
    source: { ...STRING, enum: [COMPANIES_SOURCE] },
    searchId: {
      ...STRING,
      minLength: 1,
      maxLength: 16,
      pattern: "^(?:0|[1-9][0-9]{0,15})$",
      description: "The saved company search's canonical decimal safe-integer id.",
    },
    limit: { type: "integer", minimum: 1, maximum: LIMIT_MAX, description: "How many companies to list, 1 to 100; the source fixes 25." },
    scope: { type: "object", description: "The granted scope, merged by the contract's snapshot read." },
    cost: { ...STRING, default: creditCostLine(LIMIT_DEFAULT), description: "Metered credit cost disclosure carried on permission checks when prompted; callers omit it." },
  },
  required: ["searchId"],
  additionalProperties: false,
} as const

const COLUMNS = [
  { key: "id", label: "Id" },
  { key: "name", label: "Name" },
  { key: "domain", label: "Domain" },
  { key: "website", label: "Website" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "industry", label: "Industry" },
  { key: "growthStage", label: "Growth stage" },
  { key: "employeeCount", label: "Employees" },
  { key: "employeeCountRange", label: "Employee range" },
  { key: "foundedYear", label: "Founded" },
  { key: "totalFundingUsd", label: "Total funding (USD)" },
  { key: "lastFundingType", label: "Last funding" },
  { key: "lastUpdated", label: "Last updated" },
  { key: "description", label: "Description" },
] as const

type TableCell = string | number | boolean | null

/** One-line text for a table cell: no control characters and bounded length. */
function cellText(value: string): string {
  return value
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000)
}

/** One company record as a table row, every column present with null when Specter gave no value. */
function rowOf(company: Parameters<typeof companyView>[0]): Record<string, TableCell> {
  const view = companyView(company) as unknown as Readonly<Record<string, unknown>>
  const row: Record<string, TableCell> = {}
  for (const { key } of COLUMNS) {
    const value = view[key]
    row[key] =
      typeof value === "string" ? cellText(value) : typeof value === "number" && Number.isFinite(value) ? value : typeof value === "boolean" ? value : null
  }
  return row
}

/** The credit bound one snapshot call spends: one credit per result, bounded by `limit`. */
function creditLimitOf(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= LIMIT_MAX ? value : LIMIT_DEFAULT
}

function actualCreditsOf(credits: number, fallback: number): number {
  return Number.isSafeInteger(credits) && credits >= 0 ? credits : fallback
}

export function createCompaniesSnapshotHandler(deps: HandlerDeps) {
  return {
    description:
      "One saved company search's first matches as a contract table snapshot of company profiles. Costs 1 credit per row, bounded by limit (1 to 100; the source fixes 25), and discloses an unknown-price credit bound on permission checks when prompted; hosted paths need USD proof.",
    input: INPUT,
    output: SNAPSHOT_TABLE_OUTPUT,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      if (input["source"] !== undefined && input["source"] !== COMPANIES_SOURCE) {
        refuse("SOURCE_UNKNOWN", `This snapshot reads the source "${COMPANIES_SOURCE}"`, `Pass source "${COMPANIES_SOURCE}", or leave it out.`)
      }
      const searchId = input["searchId"]
      if (typeof searchId !== "string" || !isSavedSearchId(searchId)) {
        refuse("INPUT_INVALID", "A saved-search id must be a canonical decimal safe integer from the free saved-search list", "Call list_saved_searches, then pass its id as a string.")
      }
      const rawLimit = input["limit"]
      if (rawLimit !== undefined && (typeof rawLimit !== "number" || !Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > LIMIT_MAX)) {
        refuse("INPUT_INVALID", `limit must be a whole number from 1 to ${LIMIT_MAX}`, `Pass a limit from 1 to ${LIMIT_MAX}, or leave it out for ${LIMIT_DEFAULT}.`)
      }
      const limit = creditLimitOf(rawLimit)
      await deps.provider.requireKey(call.signal)
      if ((deps.spendAuthority ?? "plugin-local") === "host") {
        refuseMissingSpendProof("companies_snapshot", limit, ` for this call (1 credit per result returned, bounded by limit ${limit})`)
      }
      refuseOverCreditCeiling("companies_snapshot", limit, creditCeilingOf(deps.options))
      const nowMs = (deps.now ?? Date.now)()
      const budget = deps.dailyBudget
      const reservation = budget === undefined ? undefined : await budget.tryReserve(call.account, limit, nowMs)
      if (reservation !== undefined && !reservation.ok) {
        refuseDailyCreditLimit(limit, reservation.used, reservation.limit, reservation.retryAfterSec)
      }
      try {
        const result = await deps.provider.savedSearchResults({ searchId, page: 0, limit }, call.signal)
        if (budget !== undefined && reservation !== undefined) {
          await budget.reconcile(call.account, reservation.day, reservation.reserved, actualCreditsOf(result.credits, limit))
        }
        const asOf = new Date(nowMs).toISOString()
        const all = result.companies.map(rowOf)
        let truncated = result.truncated || all.length > MAX_ROWS
        const rows = all.slice(0, MAX_ROWS)
        const cost = { units: [{ per: "company", count: result.credits }] }
        const answer = (kept: readonly Record<string, TableCell>[], cut: boolean) => ({
          account: call.account,
          data: {
            columns: [...COLUMNS],
            rows: [...kept],
            asOf,
            rowCount: kept.length,
            truncated: cut,
          },
          asOf,
          cost,
          trust: "untrusted" as const,
        })
        while (rows.length > 0 && Buffer.byteLength(JSON.stringify(answer(rows, truncated)), "utf8") > MAX_SNAPSHOT_BYTES) {
          rows.pop()
          truncated = true
        }
        return answer(rows, truncated)
      } catch (error) {
        if (budget !== undefined && reservation !== undefined && error instanceof ProviderError && error.code === "NEEDS_SIGN_IN") {
          await budget.reconcile(call.account, reservation.day, reservation.reserved, 0)
        }
        throw error
      }
    },
  }
}
