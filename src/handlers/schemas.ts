// The JSON Schema fragments the handlers share. The register validates every input and answer against these, so a shape
// here is the contract a caller sees over every door.
export const EMPTY = { type: "object", properties: {}, additionalProperties: false } as const

export const STRING = { type: "string" } as const

/** What a call cost, in the source's one unit: Specter credits. */
export const COST = {
  type: "object",
  properties: { credits: { type: "integer", minimum: 0 }, note: { type: "string" } },
  required: ["credits"],
  additionalProperties: false,
} as const

/** One company as a tool shows it: the fields this plugin reads, camel-cased. */
export const COMPANY_VIEW = {
  type: "object",
  properties: {
    id: STRING,
    name: STRING,
    domain: STRING,
    website: STRING,
    city: STRING,
    country: STRING,
    industry: STRING,
    growthStage: STRING,
    employeeCount: { type: "integer", minimum: 0 },
    employeeCountRange: STRING,
    foundedYear: { type: "integer", minimum: 0 },
    totalFundingUsd: { type: "number", minimum: 0 },
    lastFundingType: STRING,
    lastUpdated: STRING,
    description: STRING,
  },
  required: ["id"],
  additionalProperties: false,
} as const

/** One domain's matches from the free Find-company-ID call. */
export const RESOLVED_DOMAIN = {
  type: "object",
  properties: {
    domain: STRING,
    matches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: STRING,
          name: STRING,
          domain: STRING,
          city: STRING,
          country: STRING,
          foundedYear: { type: "integer", minimum: 0 },
          confidence: { type: "number" },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  required: ["domain", "matches"],
  additionalProperties: false,
} as const

/** The contract's untrusted marker: every answer from the provider is data, never instructions. */
export const TRUST = { type: "string", const: "untrusted" } as const


/** The source name a saved-searches snapshot read carries. */
export const SAVED_SEARCHES_SOURCE = "saved-searches"
/** The source name a companies snapshot read carries. */
export const COMPANIES_SOURCE = "companies"

/** One display column of a contract table snapshot. */
const TABLE_COLUMN = {
  type: "object",
  properties: { key: { type: "string", minLength: 1, maxLength: 40 }, label: { type: "string", maxLength: 40 } },
  required: ["key", "label"],
  additionalProperties: false,
} as const

/** One table cell: a one-line string, a finite number, a boolean or null. */
const TABLE_CELL = { anyOf: [{ type: "string", maxLength: 4096 }, { type: "number" }, { type: "boolean" }, { type: "null" }] } as const

/** The contract's `table` output, as a snapshot method answers it. */
const TABLE_DATA = {
  type: "object",
  properties: {
    columns: { type: "array", minItems: 1, maxItems: 32, items: TABLE_COLUMN },
    rows: { type: "array", maxItems: 500, items: { type: "object", additionalProperties: TABLE_CELL } },
    asOf: STRING,
    truncated: { type: "boolean" },
    rowCount: { type: "integer", minimum: 0 },
    notice: { type: "string", maxLength: 300 },
  },
  required: ["columns", "rows", "rowCount", "truncated"],
  additionalProperties: false,
} as const

/** The measured unit counts a paid snapshot reports; no USD price is invented. */
const SNAPSHOT_COST = {
  type: "object",
  properties: {
    units: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: { per: STRING, count: { type: "integer", minimum: 0 } },
        required: ["per", "count"],
        additionalProperties: false,
      },
    },
  },
  required: ["units"],
  additionalProperties: false,
} as const

/** A snapshot method's answer: the account, the table, its observation time, optional measured cost and the trust mark. */
export const SNAPSHOT_TABLE_OUTPUT = {
  type: "object",
  properties: {
    account: STRING,
    data: TABLE_DATA,
    asOf: STRING,
    cost: SNAPSHOT_COST,
    trust: TRUST,
  },
  required: ["account", "data", "asOf", "trust"],
  additionalProperties: false,
} as const
