// The programmatic synthetic provider fixture for the Specter plugin. It describes two synthetic account aliases,
// independent read-only provider state, exact positive method inputs, and the one provider adapter the plugin uses:
// Specter's REST API. The plugin writes nothing to Specter and declares no provider mutations or mock MCP tools, so
// expectedEffects stays empty and no effect is invented. The team API key is shared by every alias by design; account
// routing, dynamic account slots and permission gates are host-local state, not provider writes.
import {
  syntheticProviderFixture,
  type SyntheticFetchRequest,
  type SyntheticFetchResponse,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"

/** The plugin's manifest name. */
const SPECTER_PLUGIN_NAME = "specter"
/** Specter's REST origin, the only origin this fixture answers. */
export const SPECTER_REST_ORIGIN = "https://app.tryspecter.com"
/** A clearly synthetic team key for the loopback host and adapter tests. */
export const SPECTER_TEAM_KEY = "synthetic-specter-team-value"
/** The fixed server time the fixture returns, matching the repository's recorded fixture clock. */
export const SPECTER_SERVER_DATE = "Fri, 20 Nov 2026 09:00:00 GMT"
/** The two synthetic account aliases, each with a clearly synthetic bearer credential. */
export const SPECTER_ACCOUNTS = [
  { alias: "work", credential: "synthetic-specter-work" },
  { alias: "personal", credential: "synthetic-specter-personal" },
] as const

/** One independent mutable copy of the provider state. */
export interface SpecterFixtureState {
  readonly searches: Record<string, unknown>[]
  readonly companies: Record<string, Record<string, unknown>>
  readonly savedResults: Record<string, string[]>
  readonly resolves: Record<string, string[]>
  readonly credits: Record<string, unknown>
}

const COMPANY_RECORDS: Record<string, Record<string, unknown>> = {
  "hedgehog-co": {
    id: "hedgehog-co",
    organization_name: "Hedgehog Labs",
    website: { domain: "hedgehog.example", url: "https://hedgehog.example" },
    hq: { city: "Bristol", country: "GB" },
    employee_count: 42,
    employee_count_range: "11-50",
    founded_year: 2019,
    industry: ["Software"],
    growth_stage: "seed",
    description: "A company that tests the saved-search feed.",
    funding: { total_funding_usd: 1_000_000, last_funding_type: "seed" },
    last_updated: "2026-11-01",
  },
  "otter-co": {
    id: "otter-co",
    organization_name: "Otter & Co",
    website: { domain: "otter.example", url: "https://otter.example" },
    hq: { city: "Lisbon", country: "PT" },
    employee_count: 120,
    founded_year: 2017,
    industry: "Software",
    last_updated: "2026-11-02",
  },
  "badger-co": {
    id: "badger-co",
    organization_name: "Badger Works",
    hq: { city: "Oslo", country: "NO" },
    employee_count: 8,
    founded_year: 2021,
    industry: ["Design"],
  },
}

const INITIAL_STATE: SpecterFixtureState = {
  searches: [
    { id: 5432, name: "Bristol software", product_type: "company", query_id: "q_company_1", new_count: 3, full_count: 3, owner_id: "owner_work", is_global: false },
    { id: 7788, name: "Nordic design", product_type: "company", query_id: "q_company_2", new_count: 1, full_count: 1, owner_id: "owner_personal", is_global: false },
    { id: 9012, name: "Talent", product_type: "person", query_id: "q_person_1", new_count: 0, full_count: 4, owner_id: "owner_work", is_global: false },
  ],
  companies: COMPANY_RECORDS,
  savedResults: {
    "5432": ["hedgehog-co", "otter-co", "badger-co"],
    "7788": ["badger-co"],
  },
  resolves: {
    "hedgehog.example": ["hedgehog-co"],
    "otter.example": ["otter-co"],
  },
  credits: { credit_limit: 1000, used: 10, remaining: 990, unlimited: false, daily_cap: 0, daily_used: 0, daily_remaining: 0 },
}

/** A fresh, independent copy of the initial provider state. */
export function createSpecterFixtureState(): SpecterFixtureState {
  return structuredClone(INITIAL_STATE)
}

/** Exact positive inputs for every own method, including both account-taking read families. */
export function createSpecterFixtureInputs(): Record<string, Record<string, unknown>> {
  return structuredClone({
    status: {},
    accounts_list: {},
    accounts_add: { alias: "a0123456789ab" },
    accounts_remove: { alias: "a0123456789ab" },
    probe: { source: "saved" },
    events_list: { source: "saved", scope: { search: "5432" }, since: "2020-01-01T00:00:00.000Z", limit: 100 },
    search_companies: { domains: ["hedgehog.example"] },
    get_company: { id: "hedgehog-co" },
    list_saved_searches: {},
    saved_searches_snapshot: { source: "saved-searches" },
    companies_snapshot: { source: "companies", searchId: "5432", limit: 25 },
    saved_search_results: { searchId: "5432" },
  })
}

/** Optional newer-kit controls. They are passed through only when the caller supplies them. */
export interface CreateFixtureControls {
  readonly options?: Readonly<Record<string, unknown>>
  readonly mcpStatus?: Readonly<Record<string, unknown>>
}

type FixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function invalidState(what: string): never {
  throw new Error(`SPECTER_FIXTURE_STATE_INVALID: ${what}`)
}

/** Validate the complete independent fixture state, refusing unknown keys and broken references. */
export function validateSpecterFixtureState(state: unknown): asserts state is SpecterFixtureState {
  if (!plain(state)) invalidState("the state is not an object")
  const keys = Object.keys(state).sort()
  if (keys.join(",") !== ["searches", "companies", "savedResults", "resolves", "credits"].sort().join(",")) {
    invalidState("the state keys are not the fixture's five independent state keys")
  }
  if (!Array.isArray(state["searches"])) invalidState("searches is not an array")
  const searchIds = new Set<string>()
  for (const [index, search] of state["searches"].entries()) {
    if (!plain(search) || typeof search["id"] !== "number" || !Number.isSafeInteger(search["id"]) || search["id"] < 0) {
      invalidState(`searches[${index}] has no canonical id`)
    }
    if (typeof search["name"] !== "string" || search["name"] === "") invalidState(`searches[${index}] has no name`)
    if (searchIds.has(String(search["id"]))) invalidState(`searches repeats id ${search["id"]}`)
    searchIds.add(String(search["id"]))
  }
  if (!plain(state["companies"])) invalidState("companies is not an object")
  const companyIds = new Set(Object.keys(state["companies"]))
  for (const [id, company] of Object.entries(state["companies"])) {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) invalidState(`company id ${JSON.stringify(id)} is not canonical`)
    if (!plain(company) || company["id"] !== id || typeof company["organization_name"] !== "string") {
      invalidState(`company ${id} is malformed`)
    }
  }
  if (!plain(state["savedResults"])) invalidState("savedResults is not an object")
  for (const [searchId, ids] of Object.entries(state["savedResults"])) {
    if (!searchIds.has(searchId)) invalidState(`savedResults names unknown search ${searchId}`)
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !companyIds.has(id))) {
      invalidState(`savedResults.${searchId} names an unknown company`)
    }
  }
  if (!plain(state["resolves"])) invalidState("resolves is not an object")
  for (const [domain, ids] of Object.entries(state["resolves"])) {
    if (domain === "" || !Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !companyIds.has(id))) {
      invalidState(`resolves.${domain} names an unknown company`)
    }
  }
  if (!plain(state["credits"])) invalidState("credits is not an object")
}

const response = (status: number, body: unknown, headers: Record<string, string> = {}): SyntheticFetchResponse => ({
  status,
  headers: { "content-type": "application/json", "x-request-id": "specter-fixture", date: SPECTER_SERVER_DATE, ...headers },
  body,
})

const error = (status: number, errorCode: string, message: string, headers: Record<string, string> = {}): SyntheticFetchResponse =>
  response(status, { errorCode, message }, headers)

const parseBody = (request: SyntheticFetchRequest): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  if (request.json !== undefined) return { ok: true, value: request.json }
  if (request.body.trim() === "") return { ok: false }
  try {
    return { ok: true, value: JSON.parse(request.body) }
  } catch {
    return { ok: false }
  }
}

function readQuery(url: URL, allowed: readonly string[]): { readonly ok: true; readonly query: URLSearchParams } | { readonly ok: false } {
  const seen = new Set<string>()
  for (const [key] of url.searchParams) {
    if (!allowed.includes(key) || seen.has(key)) return { ok: false }
    seen.add(key)
  }
  return { ok: true, query: url.searchParams }
}

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const isRfc3339 = (value: string): boolean => RFC3339.test(value) && !Number.isNaN(Date.parse(value))

function queryInteger(query: URLSearchParams, key: string, fallback: number, minimum: number, maximum: number): number | undefined {
  const raw = query.get(key)
  if (raw === null) return fallback
  if (!/^(?:0|[1-9][0-9]*)$/.test(raw)) return undefined
  const value = Number(raw)
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : undefined
}

const matchOf = (state: SpecterFixtureState, id: string, domain: string | undefined) => {
  const company = state.companies[id]!
  const website = plain(company["website"]) ? company["website"] : undefined
  const hq = plain(company["hq"]) ? company["hq"] : undefined
  return {
    id,
    name: company["organization_name"],
    ...(domain === undefined ? {} : { domain }),
    ...(hq === undefined ? {} : { hq: structuredClone(hq) }),
    ...(typeof company["founded_year"] === "number" ? { founded_year: company["founded_year"] } : {}),
    ...(website !== undefined && website["domain"] === domain ? { match_confidence: 1 } : {}),
  }
}

/**
 * The fixture's provider adapter. It validates the independent state and the exact host, credential, method, path,
 * query, body and payload, returns only records drawn from state, and never mutates state or records an effect.
 */
export function specterFixtureFetch(request: SyntheticFetchRequest, context: SyntheticProviderContext): SyntheticFetchResponse {
  validateSpecterFixtureState(context.state)
  const state = context.state
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return error(400, "VALIDATION_ERROR", "The request URL is malformed")
  }
  if (url.origin !== SPECTER_REST_ORIGIN || !url.pathname.startsWith("/api/v1")) {
    return error(404, "NOT_FOUND", "The fixture answers only Specter's REST API")
  }
  const headers = request.headers
  const authorization = typeof headers["authorization"] === "string" ? headers["authorization"] : ""
  if (authorization !== "") return error(401, "API_KEY_NOT_VALID", "A bearer credential is not accepted on the REST API")
  const presented = typeof headers["x-api-key"] === "string" ? headers["x-api-key"] : ""
  if (presented === "") return error(401, "API_KEY_MISSING", "No API Key was presented on the header X-API-KEY")
  if (presented !== SPECTER_TEAM_KEY) return error(401, "API_KEY_NOT_VALID", "API key present, but not valid")
  const method = request.method.toUpperCase()
  const path = url.pathname

  if (path === "/api/v1/organization/credits") {
    if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Only GET is allowed", { allow: "GET" })
    if (!readQuery(url, []).ok || request.body.trim() !== "") return error(400, "VALIDATION_ERROR", "Unexpected query or body")
    return response(200, structuredClone(state.credits))
  }

  if (path === "/api/v1/searches") {
    if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Only GET is allowed", { allow: "GET" })
    if (!readQuery(url, []).ok || request.body.trim() !== "") return error(400, "VALIDATION_ERROR", "Unexpected query or body")
    return response(200, structuredClone(state.searches))
  }

  if (path === "/api/v1/companies/resolve") {
    if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED", "Only POST is allowed", { allow: "POST" })
    if (!readQuery(url, []).ok) return error(400, "VALIDATION_ERROR", "Unexpected query")
    const parsed = parseBody(request)
    if (!parsed.ok || !plain(parsed.value)) return error(400, "VALIDATION_ERROR", "The resolve body is not an object")
    const body = parsed.value
    if (Object.keys(body).join(",") !== "to_resolve") return error(400, "VALIDATION_ERROR", "The resolve body must carry only to_resolve")
    const items = body["to_resolve"]
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) return error(400, "VALIDATION_ERROR", "to_resolve must be a non-empty list")
    const domains: string[] = []
    for (const item of items) {
      if (!plain(item) || Object.keys(item).join(",") !== "domain" || typeof item["domain"] !== "string" || item["domain"] === "") {
        return error(400, "VALIDATION_ERROR", "Each resolve item must carry only a domain")
      }
      domains.push(item["domain"])
    }
    return response(
      200,
      domains.map((domain) => ({
        query: { domain },
        matches: (state.resolves[domain] ?? []).map((id) => matchOf(state, id, domain)),
      })),
    )
  }

  const results = /^\/api\/v1\/searches\/companies\/([0-9]+)\/results$/.exec(path)
  if (results !== null) {
    if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Only GET is allowed", { allow: "GET" })
    if (request.body.trim() !== "") return error(400, "VALIDATION_ERROR", "Unexpected body")
    const searchId = results[1]!
    if (String(Number(searchId)) !== searchId || !Object.hasOwn(state.savedResults, searchId)) {
      return error(404, "NOT_FOUND", "The saved search is unknown")
    }
    const allowed = readQuery(url, ["page", "limit", "new_results_after"])
    if (!allowed.ok) return error(400, "VALIDATION_ERROR", "Unexpected query argument")
    const page = queryInteger(allowed.query, "page", 0, 0, 10_000)
    const limit = queryInteger(allowed.query, "limit", 25, 1, 5000)
    if (page === undefined || limit === undefined) return error(400, "VALIDATION_ERROR", "page or limit is out of range")
    const after = allowed.query.get("new_results_after")
    if (after !== null && !isRfc3339(after)) return error(400, "VALIDATION_ERROR", "new_results_after is not an RFC 3339 date-time")
    const ids = state.savedResults[searchId]!
    const slice = ids.slice(page * limit, page * limit + limit)
    return response(
      200,
      slice.map((id) => structuredClone(state.companies[id]!)),
    )
  }

  const company = /^\/api\/v1\/companies\/([A-Za-z0-9_-]{4,64})$/.exec(path)
  if (company !== null) {
    if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Only GET is allowed", { allow: "GET" })
    if (!readQuery(url, []).ok || request.body.trim() !== "") return error(400, "VALIDATION_ERROR", "Unexpected query or body")
    const id = company[1]!
    if (!Object.hasOwn(state.companies, id)) return error(404, "NOT_FOUND", "The company is unknown")
    return response(200, structuredClone(state.companies[id]!))
  }

  return error(404, "NOT_FOUND", "The fixture does not answer this path")
}

/**
 * Build the trusted programmatic fixture through the supplied public factory. A caller that passes its own same-version
 * factory shares that factory's trust identity with runConformance; the default uses the pinned dependency's public
 * factory. Newer-kit `options` and `mcpStatus` are included only when explicitly supplied.
 */
export function createFixture(
  factory: FixtureFactory = syntheticProviderFixture as unknown as FixtureFactory,
  controls: CreateFixtureControls = {},
): SyntheticProviderFixture {
  const spec: Record<string, unknown> = {
    plugin: SPECTER_PLUGIN_NAME,
    accounts: SPECTER_ACCOUNTS.map((account) => ({ ...account, profile: {} })),
    state: createSpecterFixtureState(),
    inputs: createSpecterFixtureInputs(),
    expectedEffects: {},
    fetch: specterFixtureFetch,
  }
  if (controls.options !== undefined) spec["options"] = structuredClone(controls.options)
  if (controls.mcpStatus !== undefined) spec["mcpStatus"] = structuredClone(controls.mcpStatus)
  return factory(spec as unknown as SyntheticProviderFixtureSpec)
}
