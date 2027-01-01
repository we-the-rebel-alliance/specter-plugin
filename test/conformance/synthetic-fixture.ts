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
import { isDeepStrictEqual } from "node:util"

/** The plugin's manifest name. */
const SPECTER_PLUGIN_NAME = "specter"
/** Specter's REST origin, the only origin this fixture answers. */
export const SPECTER_REST_ORIGIN = "https://app.tryspecter.com"
/** A clearly synthetic team key for the loopback host and adapter tests. */
export const SPECTER_TEAM_KEY = "synthetic-specter-team-value"
/** The fixed server time the fixture returns. */
export const SPECTER_SERVER_DATE = "Fri, 01 Jan 2027 09:00:00 GMT"
/** The fixed fixture watermark used by the positive inputs and host proofs. */
export const SPECTER_FIXTURE_SINCE = "2026-12-31T00:00:00.000Z"
/** The two synthetic account aliases, each with a clearly synthetic bearer credential. */
export const SPECTER_ACCOUNTS: readonly Readonly<{ readonly alias: "work" | "personal"; readonly credential: string }>[] = Object.freeze([
  Object.freeze({ alias: "work", credential: "synthetic-specter-work" }),
  Object.freeze({ alias: "personal", credential: "synthetic-specter-personal" }),
])

const FIXTURE_NOW_MS = Date.parse(SPECTER_SERVER_DATE)
const RETENTION_MS = 60 * 86_400_000

/** One company entry saved in a saved company search. */
interface SpecterSavedResult {
  readonly company_id: string
  readonly added_at: string
}

/** One independent mutable copy of the provider state. */
export interface SpecterFixtureState {
  readonly searches: Record<string, unknown>[]
  readonly companies: Record<string, Record<string, unknown>>
  readonly savedResults: Record<string, SpecterSavedResult[]>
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
    "5432": [
      { company_id: "hedgehog-co", added_at: "2026-12-31T09:00:00.000Z" },
      { company_id: "otter-co", added_at: "2026-12-31T09:00:01.000Z" },
      { company_id: "badger-co", added_at: "2026-12-31T09:00:02.000Z" },
    ],
    "7788": [{ company_id: "badger-co", added_at: "2026-12-31T09:00:03.000Z" }],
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
    events_list: { source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE, limit: 100 },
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

function invalidFixture(what: string): never {
  throw new Error(`SPECTER_FIXTURE_INVALID: ${what}`)
}

function assertFrozenFixtureData(value: unknown, where: string, active = new Set<object>()): void {
  if (value === null) return
  const kind = typeof value
  if (kind === "string" || kind === "boolean") return
  if (kind === "number") {
    if (!Number.isFinite(value)) invalidFixture(`${where} is not a finite number`)
    return
  }
  if (kind !== "object") invalidFixture(`${where} is not JSON data`)
  const object = value as object
  if (active.has(object)) invalidFixture(`${where} contains a cycle`)
  if (!Object.isFrozen(object)) invalidFixture(`${where} is not frozen`)
  const array = Array.isArray(object)
  if (array) {
    if (Object.getPrototypeOf(object) !== Array.prototype) invalidFixture(`${where} is not a plain array`)
    const keys = Reflect.ownKeys(object)
    if (keys.length !== (object as unknown[]).length + 1) invalidFixture(`${where} is not a dense plain array`)
  } else if (Object.getPrototypeOf(object) !== Object.prototype && Object.getPrototypeOf(object) !== null) {
    invalidFixture(`${where} is not a plain object`)
  }
  active.add(object)
  for (const key of Reflect.ownKeys(object)) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key)
    if (descriptor === undefined || descriptor.configurable || !("value" in descriptor) || descriptor.writable) {
      invalidFixture(`${where} has a mutable, accessor or non-data own descriptor`)
    }
    if (array && key === "length") {
      if (descriptor.enumerable) invalidFixture(`${where} has an enumerable array length`)
      continue
    }
    if (typeof key !== "string" || !descriptor.enumerable) invalidFixture(`${where} has a hidden or non-string own key`)
    assertFrozenFixtureData(descriptor.value, `${where}.${key}`, active)
  }
  active.delete(object)
}

const exactKeys = (value: Record<string, unknown>, keys: readonly string[], where: string): void => {
  if (Object.keys(value).sort().join(",") !== [...keys].sort().join(",")) invalidState(`${where} does not carry exactly ${keys.join(", ")}`)
}

const nonEmptyText = (value: unknown): value is string => typeof value === "string" && value.trim() !== ""
const safeNonNegative = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const isRfc3339 = (value: string): boolean => RFC3339.test(value) && !Number.isNaN(Date.parse(value))
const CANONICAL_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const isCanonicalDomain = (value: unknown): value is string => typeof value === "string" && value.length <= 253 && CANONICAL_DOMAIN.test(value)

const EXPECTED_SEARCHES: ReadonlyMap<
  string,
  Readonly<{ readonly name: string; readonly product_type: "company" | "person"; readonly query_id: string; readonly owner_id: string; readonly is_global: boolean; readonly counts?: { readonly new_count: number; readonly full_count: number } }>
> = new Map([
  ["5432", { name: "Bristol software", product_type: "company", query_id: "q_company_1", owner_id: "owner_work", is_global: false }],
  ["7788", { name: "Nordic design", product_type: "company", query_id: "q_company_2", owner_id: "owner_personal", is_global: false }],
  ["9012", { name: "Talent", product_type: "person", query_id: "q_person_1", owner_id: "owner_work", is_global: false, counts: { new_count: 0, full_count: 4 } }],
])
const EXPECTED_COMPANY_RESULTS: ReadonlyMap<string, readonly SpecterSavedResult[]> = new Map([
  [
    "5432",
    [
      { company_id: "hedgehog-co", added_at: "2026-12-31T09:00:00.000Z" },
      { company_id: "otter-co", added_at: "2026-12-31T09:00:01.000Z" },
      { company_id: "badger-co", added_at: "2026-12-31T09:00:02.000Z" },
    ],
  ],
  ["7788", [{ company_id: "badger-co", added_at: "2026-12-31T09:00:03.000Z" }]],
])
const EXPECTED_BASE_RESOLVES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "hedgehog.example": Object.freeze(["hedgehog-co"]),
  "otter.example": Object.freeze(["otter-co"]),
})
const REQUIRED_COMPANIES = ["hedgehog-co", "otter-co", "badger-co"] as const

const COMPANY_KEYS = new Set([
  "id",
  "organization_name",
  "website",
  "hq",
  "employee_count",
  "employee_count_range",
  "founded_year",
  "industry",
  "growth_stage",
  "description",
  "funding",
  "last_updated",
])

function validateCompany(id: string, company: unknown): void {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) invalidState(`company id ${JSON.stringify(id)} is not canonical`)
  if (!plain(company)) invalidState(`company ${id} is not an object`)
  for (const key of Object.keys(company)) if (!COMPANY_KEYS.has(key)) invalidState(`company ${id} has unknown field ${key}`)
  if (company["id"] !== id) invalidState(`company ${id} substitutes another id`)
  if (!nonEmptyText(company["organization_name"])) invalidState(`company ${id} has no organization_name`)
  if (company["website"] !== undefined) {
    if (!plain(company["website"])) invalidState(`company ${id} website is malformed`)
    for (const key of Object.keys(company["website"])) if (key !== "domain" && key !== "url") invalidState(`company ${id} website has unknown field ${key}`)
    const domain = company["website"]["domain"]
    const url = company["website"]["url"]
    if (domain !== undefined && !nonEmptyText(domain)) invalidState(`company ${id} website domain is malformed`)
    if (url !== undefined && !nonEmptyText(url)) invalidState(`company ${id} website url is malformed`)
    if (domain !== undefined && !isCanonicalDomain(domain)) invalidState(`company ${id} website domain is not canonical`)
    if (url !== undefined && !/^https:\/\//.test(url)) invalidState(`company ${id} website url is malformed`)
  }
  if (company["hq"] !== undefined) {
    if (!plain(company["hq"])) invalidState(`company ${id} hq is malformed`)
    for (const key of Object.keys(company["hq"])) if (key !== "city" && key !== "country") invalidState(`company ${id} hq has unknown field ${key}`)
    for (const key of ["city", "country"]) {
      const value = company["hq"][key]
      if (value !== undefined && !nonEmptyText(value)) invalidState(`company ${id} hq ${key} is malformed`)
    }
  }
  if (company["employee_count"] !== undefined && !safeNonNegative(company["employee_count"])) invalidState(`company ${id} employee_count is malformed`)
  if (company["employee_count_range"] !== undefined && !nonEmptyText(company["employee_count_range"])) invalidState(`company ${id} employee_count_range is malformed`)
  if (company["founded_year"] !== undefined && !(typeof company["founded_year"] === "number" && Number.isSafeInteger(company["founded_year"]) && company["founded_year"] > 0)) {
    invalidState(`company ${id} founded_year is malformed`)
  }
  if (company["industry"] !== undefined) {
    const industry = company["industry"]
    if (!(nonEmptyText(industry) || (Array.isArray(industry) && industry.length > 0 && industry.every(nonEmptyText)))) {
      invalidState(`company ${id} industry is malformed`)
    }
  }
  if (company["growth_stage"] !== undefined && !nonEmptyText(company["growth_stage"])) invalidState(`company ${id} growth_stage is malformed`)
  if (company["description"] !== undefined && !nonEmptyText(company["description"])) invalidState(`company ${id} description is malformed`)
  if (company["funding"] !== undefined) {
    if (!plain(company["funding"])) invalidState(`company ${id} funding is malformed`)
    for (const key of Object.keys(company["funding"])) {
      if (key !== "total_funding_usd" && key !== "last_funding_type") invalidState(`company ${id} funding has unknown field ${key}`)
    }
    const total = company["funding"]["total_funding_usd"]
    const type = company["funding"]["last_funding_type"]
    if (total !== undefined && !(typeof total === "number" && Number.isFinite(total) && total >= 0)) invalidState(`company ${id} funding total is malformed`)
    if (type !== undefined && !nonEmptyText(type)) invalidState(`company ${id} funding type is malformed`)
  }
  if (company["last_updated"] !== undefined && !(nonEmptyText(company["last_updated"]) && /^\d{4}-\d{2}-\d{2}$/.test(company["last_updated"]))) {
    invalidState(`company ${id} last_updated is malformed`)
  }
}

/** Validate the complete independent fixture state, refusing unknown keys, malformed values and broken references. */
export function validateSpecterFixtureState(state: unknown): asserts state is SpecterFixtureState {
  if (!plain(state)) invalidState("the state is not an object")
  exactKeys(state, ["searches", "companies", "savedResults", "resolves", "credits"], "the state")
  if (!Array.isArray(state["searches"])) invalidState("searches is not an array")
  if (state["searches"].length !== EXPECTED_SEARCHES.size) invalidState("searches does not carry every sibling search")
  const seenSearches = new Set<string>()
  for (const [index, search] of state["searches"].entries()) {
    if (!plain(search)) invalidState(`searches[${index}] is not an object`)
    exactKeys(search, ["id", "name", "product_type", "query_id", "new_count", "full_count", "owner_id", "is_global"], `searches[${index}]`)
    if (!(typeof search["id"] === "number" && Number.isSafeInteger(search["id"]) && search["id"] >= 0)) invalidState(`searches[${index}] has no canonical id`)
    const id = String(search["id"])
    const expectedSearch = EXPECTED_SEARCHES.get(id)
    if (expectedSearch === undefined || seenSearches.has(id)) invalidState(`searches[${index}] names an unexpected or repeated id ${search["id"]}`)
    seenSearches.add(id)
    if (search["owner_id"] !== expectedSearch.owner_id) invalidState(`search ${id} substitutes ownership`)
    if (search["name"] !== expectedSearch.name) invalidState(`search ${id} substitutes name`)
    if (search["product_type"] !== expectedSearch.product_type) invalidState(`search ${id} substitutes product_type`)
    if (search["query_id"] !== expectedSearch.query_id) invalidState(`search ${id} substitutes query_id`)
    if (!safeNonNegative(search["new_count"]) || !safeNonNegative(search["full_count"])) invalidState(`search ${id} has malformed counts`)
    if ((search["new_count"] as number) > (search["full_count"] as number)) invalidState(`search ${id} reports more new results than total`)
    if (expectedSearch.counts !== undefined && (search["new_count"] !== expectedSearch.counts.new_count || search["full_count"] !== expectedSearch.counts.full_count)) {
      invalidState(`search ${id} substitutes fixed totals`)
    }
    if (search["is_global"] !== expectedSearch.is_global) invalidState(`search ${id} substitutes is_global`)
  }

  if (!plain(state["companies"])) invalidState("companies is not an object")
  const companyIds = new Set(Object.keys(state["companies"]))
  for (const id of REQUIRED_COMPANIES) if (!companyIds.has(id)) invalidState(`companies is missing sibling ${id}`)
  for (const id of REQUIRED_COMPANIES) {
    if (!isDeepStrictEqual(state["companies"][id], COMPANY_RECORDS[id])) invalidState(`companies.${id} substitutes a complete expected baseline record`)
  }
  const websiteDomains = new Map<string, string[]>()
  for (const [id, company] of Object.entries(state["companies"])) {
    validateCompany(id, company)
    const record = company as Record<string, unknown>
    const website = plain(record["website"]) ? record["website"] : undefined
    const domain = website?.["domain"]
    if (typeof domain === "string") websiteDomains.set(domain, [...(websiteDomains.get(domain) ?? []), id])
  }

  if (!plain(state["savedResults"])) invalidState("savedResults is not an object")
  const companySearchIds = state["searches"]
    .filter((search) => search["product_type"] === "company")
    .map((search) => String(search["id"]))
    .sort()
  if (Object.keys(state["savedResults"]).sort().join(",") !== companySearchIds.join(",")) {
    invalidState("savedResults does not carry exactly every sibling company search")
  }
  const searchById = new Map(state["searches"].map((search) => [String(search["id"]), search]))
  for (const [searchId, entries] of Object.entries(state["savedResults"])) {
    if (!Array.isArray(entries)) invalidState(`savedResults.${searchId} is not an array`)
    const seenCompanies = new Set<string>()
    for (const [index, entry] of entries.entries()) {
      if (!plain(entry)) invalidState(`savedResults.${searchId}[${index}] is not an object`)
      exactKeys(entry, ["company_id", "added_at"], `savedResults.${searchId}[${index}]`)
      if (typeof entry["company_id"] !== "string" || !companyIds.has(entry["company_id"])) invalidState(`savedResults.${searchId}[${index}] names an unknown company`)
      if (seenCompanies.has(entry["company_id"])) invalidState(`savedResults.${searchId} repeats company ${entry["company_id"]}`)
      seenCompanies.add(entry["company_id"])
      if (typeof entry["added_at"] !== "string" || !isRfc3339(entry["added_at"])) invalidState(`savedResults.${searchId}[${index}] has a malformed added_at`)
    }
    const expected = EXPECTED_COMPANY_RESULTS.get(searchId)
    if (expected === undefined || entries.length < expected.length) invalidState(`savedResults.${searchId} is missing existing rows`)
    for (const [index, base] of expected.entries()) {
      if (!isDeepStrictEqual(entries[index], base)) invalidState(`savedResults.${searchId} substitutes sibling row ${index}`)
    }
    const search = searchById.get(searchId)
    if (search === undefined) invalidState(`savedResults.${searchId} names an unknown search`)
    if (search["full_count"] !== entries.length || search["new_count"] !== entries.length) {
      invalidState(`search ${searchId} totals disagree with its complete result rows`)
    }
  }

  if (!plain(state["resolves"])) invalidState("resolves is not an object")
  const expectedDomains = [...websiteDomains.keys()].sort()
  if (Object.keys(state["resolves"]).sort().join(",") !== expectedDomains.join(",")) invalidState("resolves does not carry exactly every company website domain")
  for (const [domain, expectedIds] of Object.entries(EXPECTED_BASE_RESOLVES)) {
    if (!Object.hasOwn(state["resolves"], domain) || !isDeepStrictEqual(state["resolves"][domain], expectedIds)) {
      invalidState(`resolves.${domain} substitutes a complete expected baseline resolution`)
    }
  }
  for (const [domain, ids] of Object.entries(state["resolves"])) {
    if (!isCanonicalDomain(domain) || !Array.isArray(ids) || ids.length === 0) invalidState(`resolves.${domain} is malformed`)
    if (new Set(ids).size !== ids.length) invalidState(`resolves.${domain} repeats a company`)
    for (const id of ids) if (typeof id !== "string" || !companyIds.has(id)) invalidState(`resolves.${domain} names an unknown company`)
    for (const id of websiteDomains.get(domain) ?? []) if (!ids.includes(id)) invalidState(`resolves.${domain} is missing sibling ${id}`)
    for (const id of ids) if (!(websiteDomains.get(domain) ?? []).includes(id)) invalidState(`resolves.${domain} substitutes company ${id}`)
  }

  if (!plain(state["credits"])) invalidState("credits is not an object")
  exactKeys(state["credits"], ["credit_limit", "used", "remaining", "unlimited", "daily_cap", "daily_used", "daily_remaining"], "credits")
  for (const key of ["credit_limit", "used", "remaining", "daily_cap", "daily_used", "daily_remaining"]) {
    if (!safeNonNegative(state["credits"][key])) invalidState(`credits.${key} is malformed`)
  }
  if (typeof state["credits"]["unlimited"] !== "boolean") invalidState("credits.unlimited is malformed")
  if ((state["credits"]["used"] as number) > (state["credits"]["credit_limit"] as number) && state["credits"]["unlimited"] !== true) {
    invalidState("credits.used exceeds credit_limit")
  }
  if (state["credits"]["unlimited"] !== true && state["credits"]["remaining"] !== Math.max(0, (state["credits"]["credit_limit"] as number) - (state["credits"]["used"] as number))) {
    invalidState("credits.remaining disagrees with credit_limit and used")
  }
  if ((state["credits"]["daily_used"] as number) > (state["credits"]["daily_cap"] as number)) invalidState("credits.daily_used exceeds daily_cap")
  const expectedDailyRemaining = (state["credits"]["daily_cap"] as number) === 0 ? 0 : (state["credits"]["daily_cap"] as number) - (state["credits"]["daily_used"] as number)
  if (state["credits"]["daily_remaining"] !== expectedDailyRemaining) invalidState("credits.daily_remaining disagrees with daily_cap and daily_used")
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

function handleSpecterFixtureFetch(request: SyntheticFetchRequest, state: SpecterFixtureState): SyntheticFetchResponse {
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
      if (!plain(item) || Object.keys(item).join(",") !== "domain" || !isCanonicalDomain(item["domain"])) {
        return error(400, "VALIDATION_ERROR", "Each resolve item must carry only a canonical domain")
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
    let afterMs: number | undefined
    if (after !== null) {
      if (!isRfc3339(after)) return error(400, "VALIDATION_ERROR", "new_results_after is not an RFC 3339 date-time")
      afterMs = Date.parse(after)
      if (afterMs < FIXTURE_NOW_MS - RETENTION_MS) {
        return error(422, "NEW_RESULTS_AFTER_BEYOND_RETENTION", "new_results_after is older than Specter's 60 day retention")
      }
    }
    const entries = afterMs === undefined ? state.savedResults[searchId]! : state.savedResults[searchId]!.filter((entry) => Date.parse(entry.added_at) >= afterMs!)
    const slice = entries.slice(page * limit, page * limit + limit)
    return response(
      200,
      slice.map((entry) => structuredClone(state.companies[entry.company_id]!)),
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
 * The fixture's provider adapter. It validates the independent state before and after the read, rejects the exact
 * host, credential, method, path, query, body and payload, returns only records drawn from state, and never mutates
 * state or records an effect.
 */
export function specterFixtureFetch(request: SyntheticFetchRequest, context: SyntheticProviderContext): SyntheticFetchResponse {
  validateSpecterFixtureState(context.state)
  const before = JSON.stringify(context.state)
  const answer = handleSpecterFixtureFetch(request, context.state)
  if (JSON.stringify(context.state) !== before) throw new Error("SPECTER_FIXTURE_STATE_MUTATED: the provider read changed state")
  validateSpecterFixtureState(context.state)
  return answer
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
    accounts: SPECTER_ACCOUNTS.map((account) => ({ alias: account.alias, credential: account.credential, profile: {} })),
    state: createSpecterFixtureState(),
    inputs: createSpecterFixtureInputs(),
    expectedEffects: {},
    fetch: specterFixtureFetch,
  }
  if (controls.options !== undefined) spec["options"] = structuredClone(controls.options)
  if (controls.mcpStatus !== undefined) spec["mcpStatus"] = structuredClone(controls.mcpStatus)
  if (typeof spec["fetch"] !== "function") invalidFixture("the fixture has no provider fetch callback")
  const expected = structuredClone({
    plugin: spec["plugin"],
    accounts: spec["accounts"],
    state: spec["state"],
    inputs: spec["inputs"],
    expectedEffects: spec["expectedEffects"],
    ...(spec["options"] === undefined ? {} : { options: spec["options"] }),
    ...(spec["mcpStatus"] === undefined ? {} : { mcpStatus: spec["mcpStatus"] }),
  })
  const expectedKeys = [
    "accounts",
    "expectedEffects",
    "fetch",
    "inputs",
    "plugin",
    "state",
    ...(expected["options"] === undefined ? [] : ["options"]),
    ...(expected["mcpStatus"] === undefined ? [] : ["mcpStatus"]),
  ].sort()
  const fixture = factory(spec as unknown as SyntheticProviderFixtureSpec)
  if (
    Object.keys(spec).sort().join(",") !== expectedKeys.join(",") ||
    spec["fetch"] !== specterFixtureFetch ||
    !isDeepStrictEqual(spec["plugin"], expected["plugin"]) ||
    !isDeepStrictEqual(spec["accounts"], expected["accounts"]) ||
    !isDeepStrictEqual(spec["state"], expected["state"]) ||
    !isDeepStrictEqual(spec["inputs"], expected["inputs"]) ||
    !isDeepStrictEqual(spec["expectedEffects"], expected["expectedEffects"]) ||
    !isDeepStrictEqual(spec["options"], expected["options"]) ||
    !isDeepStrictEqual(spec["mcpStatus"], expected["mcpStatus"])
  ) {
    invalidFixture("the factory altered the fixture callbacks or data passed to it")
  }
  if (!plain(fixture)) invalidFixture("the factory did not return a fixture object")
  assertFrozenFixtureData(fixture, "fixture")
  const actualKeys = Reflect.ownKeys(fixture as object) as string[]
  const baseKeys = ["accounts", "expectedEffects", "inputs", "kind", "plugin", "state"]
  const hasOptions = actualKeys.includes("options")
  const hasMcpStatus = actualKeys.includes("mcpStatus")
  if (hasOptions !== hasMcpStatus) invalidFixture("the factory returned only one of options and mcpStatus")
  const expectedReturnedKeys = hasOptions ? [...baseKeys, "options", "mcpStatus"].sort() : baseKeys
  if ([...actualKeys].sort().join(",") !== expectedReturnedKeys.join(",")) {
    invalidFixture("the factory returned missing, extra or hidden fixture fields")
  }
  const expectedReturned: Record<string, unknown> = {
    kind: "synthetic-provider-fixture",
    plugin: expected["plugin"],
    accounts: expected["accounts"],
    state: expected["state"],
    inputs: expected["inputs"],
    expectedEffects: expected["expectedEffects"],
    ...(hasOptions ? { options: expected["options"] ?? {}, mcpStatus: expected["mcpStatus"] ?? {} } : {}),
  }
  for (const key of Object.keys(expectedReturned)) {
    const descriptor = Object.getOwnPropertyDescriptor(fixture as object, key)
    if (descriptor === undefined || !("value" in descriptor) || !isDeepStrictEqual(descriptor.value, expectedReturned[key])) {
      invalidFixture(`the factory returned a substituted ${key} or fixture field`)
    }
  }
  return fixture
}
