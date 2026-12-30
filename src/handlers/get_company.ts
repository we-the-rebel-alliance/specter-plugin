// `get_company`: one company's Specter profile by its ID. It spends credits (1 per result returned, 0 on a miss). On stock
// OpenCode it carries an unknown-price credit bound on permission checks when prompted and runs under the person's rules;
// a hosted path still refuses without a verified finite USD ceiling.
import { COMPANY_ID, companyView } from "../provider/companies.js"
import { refuse } from "../provider/errors.js"
import { COMPANY_VIEW, COST, STRING, TRUST } from "./schemas.js"
import { creditCeilingOf, creditCostLine, refuseMissingSpendProof, refuseOverCreditCeiling } from "./spend.js"
import type { HandlerDeps } from "./types.js"

const GET_INPUT = {
  type: "object",
  properties: {
    id: { ...STRING, minLength: 4, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$", description: "The Specter company ID, as search_companies or a saved search's results give it." },
    cost: { ...STRING, default: creditCostLine(1), description: "Metered credit cost disclosure carried on permission checks when prompted; callers omit it." },
  },
  required: ["id"],
  additionalProperties: false,
} as const

const GET_OUTPUT = {
  type: "object",
  properties: { company: COMPANY_VIEW, cost: COST, trust: TRUST },
  required: ["company", "cost", "trust"],
  additionalProperties: false,
} as const

export function createGetCompanyHandler(deps: HandlerDeps) {
  return {
    description:
      "One company's Specter profile by ID: name, domain, headquarters, industry, stage, headcount, founding year and funding. Costs 1 credit on a result and 0 on a miss; discloses an unknown-price credit bound on permission checks when prompted; hosted paths need USD proof.",
    input: GET_INPUT,
    output: GET_OUTPUT,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly signal: AbortSignal }) {
      const id = input["id"]
      if (typeof id !== "string" || !COMPANY_ID.test(id)) {
        refuse("INPUT_INVALID", "id must be a Specter company ID of 4 to 64 letters, digits, underscores or hyphens", "Pass the id search_companies or a saved search's results gives you.")
      }
      await deps.provider.requireKey(call.signal)
      if ((deps.spendAuthority ?? "plugin-local") === "host") refuseMissingSpendProof("get_company", 1, " when it returns a profile and 0 on a miss")
      refuseOverCreditCeiling("get_company", 1, creditCeilingOf(deps.options))
      const company = await deps.provider.getCompany(id, call.signal)
      return { company: companyView(company), cost: { credits: 1 }, trust: "untrusted" }
    },
  }
}
