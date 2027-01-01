import { isTrustedSyntheticFixture, syntheticProviderFixture, type SyntheticFetchRequest, type SyntheticProviderContext } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import {
  createFixture,
  createSpecterFixtureInputs,
  createSpecterFixtureState,
  SPECTER_ACCOUNTS,
  SPECTER_FIXTURE_SINCE,
  SPECTER_REST_ORIGIN,
  SPECTER_SERVER_DATE,
  SPECTER_TEAM_KEY,
  specterFixtureFetch,
  validateSpecterFixtureState,
  type CreateFixtureControls,
  type SpecterFixtureState,
} from "./synthetic-fixture.js"

const API_KEY_NAME = ["x", "api", "key"].join("-")
const AUTHORIZATION_NAME = ["authorization"].join("")

interface Attempt {
  readonly method: string
  readonly url: string
  readonly status: number | undefined
  readonly errorCode: string | undefined
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { [API_KEY_NAME]: SPECTER_TEAM_KEY, ...extra }
}

function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null) return
  for (const child of Object.values(value)) deepFreeze(child)
  Object.freeze(value)
}

async function loadSeparateConformance(): Promise<typeof import("@we-the-rebel-alliance/plugin-contract/conformance")> {
  const require = createRequire(import.meta.url)
  const packageRoot = dirname(require.resolve("@we-the-rebel-alliance/plugin-contract/package.json"))
  const copy = mkdtempSync(join(tmpdir(), "specter-separate-conformance-"))
  try {
    cpSync(join(packageRoot, "package.json"), join(copy, "package.json"))
    cpSync(join(packageRoot, "dist"), join(copy, "dist"), { recursive: true })
    return (await import(/* @vite-ignore */ pathToFileURL(join(copy, "dist", "conformance.js")).href)) as typeof import("@we-the-rebel-alliance/plugin-contract/conformance")
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}

function harness(state: SpecterFixtureState = createSpecterFixtureState()) {
  const attempts: Attempt[] = []
  const effects: unknown[] = []
  const context: SyntheticProviderContext = {
    state: state as unknown as Record<string, unknown>,
    credentials: {},
    recordEffect: (effect) => effects.push(effect),
  }
  const raw = (method: string, path: string, headers: Record<string, string> = {}, body = "", origin = SPECTER_REST_ORIGIN): SyntheticFetchRequest => {
    const text = body
    let json: unknown
    if (text.trim() !== "") {
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
    }
    return {
      url: path.startsWith("http") ? path : `${origin}${path}`,
      method,
      headers: { accept: "application/json", "user-agent": "specter-plugin", ...headers },
      body: text,
      json,
    }
  }
  const call = (request: SyntheticFetchRequest) => {
    const before = JSON.stringify(state)
    const answer = specterFixtureFetch(request, context)
    expect(JSON.stringify(state)).toBe(before)
    const body = typeof answer.body === "object" && answer.body !== null ? (answer.body as Record<string, unknown>) : undefined
    attempts.push({
      method: request.method,
      url: request.url,
      status: answer.status,
      errorCode: typeof body?.["errorCode"] === "string" ? body["errorCode"] : undefined,
    })
    return answer
  }
  const valid = (method: string, path: string, body = "", headers: Record<string, string> = {}) =>
    call(raw(method, path, authHeaders(headers), body))
  return { attempts, effects, state, context, raw, call, valid }
}

describe("the Specter programmatic synthetic provider fixture", () => {
  test("is trusted through the default and a separately loaded factory with immutable accounts and independent state", async () => {
    const fixture = createFixture()
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.plugin).toBe("specter")
    expect(fixture.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.accounts.map((account) => account.credential)).toEqual(["synthetic-specter-work", "synthetic-specter-personal"])
    expect(SPECTER_ACCOUNTS).toHaveLength(2)
    expect(Object.isFrozen(SPECTER_ACCOUNTS)).toBe(true)
    expect(SPECTER_ACCOUNTS.every((account) => Object.isFrozen(account))).toBe(true)
    expect(() => (SPECTER_ACCOUNTS as unknown as { push(value: unknown): void }).push({ alias: "extra" })).toThrow()
    expect(() => {
      ;(SPECTER_ACCOUNTS[0] as { alias: string }).alias = "changed"
    }).toThrow()
    const afterMutationAttempt = createFixture()
    expect(afterMutationAttempt.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.expectedEffects).toEqual({})
    expect(isTrustedSyntheticFixture({ ...fixture })).toBe(false)
    expect(Object.isFrozen(fixture.state)).toBe(true)

    const firstState = createSpecterFixtureState()
    const secondState = createSpecterFixtureState()
    firstState.savedResults["5432"]!.push({ company_id: "hedgehog-co", added_at: "2026-12-31T09:00:04.000Z" })
    firstState.credits["used"] = 20
    expect(secondState.savedResults["5432"]).toHaveLength(3)
    expect(secondState.credits["used"]).toBe(10)
    expect(createSpecterFixtureState().savedResults["5432"]).toHaveLength(3)
    expect(createSpecterFixtureInputs()).not.toBe(createSpecterFixtureInputs())

    // Immutable independent reference captured before factory injection.
    const preInjection = createFixture()
    const reference = {
      plugin: "specter",
      accounts: structuredClone(preInjection.accounts),
      state: createSpecterFixtureState(),
      inputs: createSpecterFixtureInputs(),
      expectedEffects: {},
    }
    deepFreeze(reference)
    const referenceJson = JSON.stringify(reference)
    expect(Object.isFrozen(reference)).toBe(true)
    expect(Object.isFrozen(reference.state)).toBe(true)
    expect(Object.isFrozen(reference.inputs)).toBe(true)
    expect(preInjection.inputs["events_list"]).toEqual({ source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE, limit: 100 })

    const separate = await loadSeparateConformance()
    expect(separate.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
    const captured: Record<string, unknown>[] = []
    const factory = (spec: Record<string, unknown>) => {
      captured.push(spec)
      return separate.syntheticProviderFixture(spec as never)
    }
    const controls: CreateFixtureControls = {
      options: { dailyCreditLimit: 7, requestTimeoutMs: 9000 },
      mcpStatus: {
        "specter-work": { status: "needs_auth", error: "synthetic sign-in required" },
        "specter-personal": { status: "connected" },
      },
    }
    const controlsSnapshot = JSON.stringify(controls)
    const injected = createFixture(factory as never, controls)
    expect(separate.isTrustedSyntheticFixture(injected)).toBe(true)
    expect(isTrustedSyntheticFixture(injected)).toBe(false)
    expect(injected).not.toBe(fixture)
    expect(captured).toHaveLength(1)
    const capturedSpec = captured[0]!
    expect(capturedSpec["plugin"]).toBe("specter")
    expect(capturedSpec["accounts"]).toEqual(reference.accounts)
    expect(capturedSpec["state"]).toEqual(reference.state)
    expect(capturedSpec["inputs"]).toEqual(reference.inputs)
    expect(capturedSpec["expectedEffects"]).toEqual(reference.expectedEffects)
    expect(capturedSpec["options"]).toEqual(controls.options)
    expect(capturedSpec["mcpStatus"]).toEqual(controls.mcpStatus)
    expect(typeof capturedSpec["fetch"]).toBe("function")
    expect(capturedSpec["fetch"]).toBe(specterFixtureFetch)
    const callbackState = createSpecterFixtureState()
    const callbackContext: SyntheticProviderContext = {
      state: callbackState as unknown as Record<string, unknown>,
      credentials: {},
      recordEffect: () => {
        throw new Error("the read callback must not record effects")
      },
    }
    const callbackAnswer = (capturedSpec["fetch"] as typeof specterFixtureFetch)(
      { url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: authHeaders(), body: "", json: undefined },
      callbackContext,
    )
    expect(callbackAnswer.status).toBe(200)
    expect(callbackAnswer.body).toEqual(reference.state.searches)
    expect(JSON.stringify(callbackState)).toBe(JSON.stringify(reference.state))

    expect(injected.kind).toBe("synthetic-provider-fixture")
    expect(Object.keys(injected).sort()).toEqual(["accounts", "expectedEffects", "inputs", "kind", "plugin", "state"])
    expect(injected.plugin).toBe("specter")
    expect(injected.accounts).toEqual(reference.accounts)
    expect(injected.state).toEqual(reference.state)
    expect(injected.inputs).toEqual(reference.inputs)
    expect(injected.inputs["events_list"]).toEqual(reference.inputs["events_list"])
    expect(injected.expectedEffects).toEqual(reference.expectedEffects)
    expect(JSON.stringify({ plugin: injected.plugin, accounts: injected.accounts, state: injected.state, inputs: injected.inputs, expectedEffects: injected.expectedEffects })).toBe(
      referenceJson,
    )
    expect(JSON.stringify(controls)).toBe(controlsSnapshot)
    ;(controls.options as Record<string, unknown>)["dailyCreditLimit"] = 99
    expect(capturedSpec["options"]).toEqual({ dailyCreditLimit: 7, requestTimeoutMs: 9000 })
    expect(JSON.stringify(controls)).not.toBe(controlsSnapshot)

    const substitute = (change: (spec: Record<string, unknown>) => void) => (spec: Record<string, unknown>) => {
      change(spec)
      return separate.syntheticProviderFixture(spec as never)
    }
    expect(() => createFixture(substitute((spec) => (spec["plugin"] = "other-plugin")) as never)).toThrow(/SPECTER_FIXTURE_INVALID/)
    expect(() =>
      createFixture(
        substitute((spec) => {
          const inputs = spec["inputs"] as Record<string, Record<string, unknown>>
          inputs["events_list"] = { ...inputs["events_list"]!, limit: 5 }
        }) as never,
      ),
    ).toThrow(/SPECTER_FIXTURE_INVALID/)
    expect(() =>
      createFixture(
        substitute((spec) => {
          delete spec["fetch"]
        }) as never,
      ),
    ).toThrow(/SPECTER_FIXTURE_INVALID/)
  })

  test("supplies exact positive inputs for every own method without inventing provider mutations", () => {
    const fixture = createFixture()
    const ownMethods = Object.keys(manifest.methods).sort()
    expect(Object.keys(fixture.inputs).sort()).toEqual(ownMethods)
    expect(fixture.expectedEffects).toEqual({})
    expect(createSpecterFixtureInputs()).toEqual(fixture.inputs)
    expect(fixture.inputs["accounts_add"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["accounts_remove"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["events_list"]).toMatchObject({ source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE })
    expect(fixture.inputs["get_company"]).toEqual({ id: "hedgehog-co" })
    expect(fixture.inputs["saved_search_results"]).toEqual({ searchId: "5432" })
    expect(fixture.inputs["companies_snapshot"]).toMatchObject({ searchId: "5432" })
    expect(fixture.inputs["search_companies"]).toEqual({ domains: ["hedgehog.example"] })
  })

  test("serves exact independent state and honours watermarks and retention without changing state or recording effects", () => {
    const session = harness()
    const before = JSON.stringify(session.state)

    const credits = session.valid("GET", "/api/v1/organization/credits")
    expect(credits.status).toBe(200)
    expect(credits.headers).toMatchObject({ date: SPECTER_SERVER_DATE, "x-request-id": "specter-fixture" })
    expect(credits.body).toEqual(session.state.credits)

    const searches = session.valid("GET", "/api/v1/searches")
    expect(searches.status).toBe(200)
    expect(searches.body).toEqual(session.state.searches)

    const resolved = session.valid(
      "POST",
      "/api/v1/companies/resolve",
      JSON.stringify({ to_resolve: [{ domain: "otter.example" }, { domain: "hedgehog.example" }, { domain: "unknown.example" }] }),
    )
    expect(resolved.status).toBe(200)
    expect(resolved.body).toEqual([
      { query: { domain: "otter.example" }, matches: [{ id: "otter-co", name: "Otter & Co", domain: "otter.example", hq: { city: "Lisbon", country: "PT" }, founded_year: 2017, match_confidence: 1 }] },
      { query: { domain: "hedgehog.example" }, matches: [{ id: "hedgehog-co", name: "Hedgehog Labs", domain: "hedgehog.example", hq: { city: "Bristol", country: "GB" }, founded_year: 2019, match_confidence: 1 }] },
      { query: { domain: "unknown.example" }, matches: [] },
    ])

    const company = session.valid("GET", "/api/v1/companies/hedgehog-co")
    expect(company.status).toBe(200)
    expect(company.body).toEqual(session.state.companies["hedgehog-co"])
    expect(session.valid("GET", "/api/v1/companies/missing-co").status).toBe(404)

    const all = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=25")
    expect((all.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co", "badger-co"])
    const first = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2")
    expect((first.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co"])
    const second = session.valid("GET", "/api/v1/searches/companies/5432/results?page=1&limit=2")
    expect((second.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const empty = session.valid("GET", "/api/v1/searches/companies/5432/results?page=2&limit=2")
    expect(empty.body).toEqual([])
    const other = session.valid("GET", "/api/v1/searches/companies/7788/results?page=0&limit=25")
    expect((other.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    expect(session.valid("GET", "/api/v1/searches/companies/9999/results").status).toBe(404)

    const sinceMiddle = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=25&new_results_after=2026-12-31T09%3A00%3A01.000Z")
    expect((sinceMiddle.body as { id: string }[]).map((item) => item.id)).toEqual(["otter-co", "badger-co"])
    const filteredPage = session.valid("GET", "/api/v1/searches/companies/5432/results?page=1&limit=1&new_results_after=2026-12-31T09%3A00%3A01.000Z")
    expect((filteredPage.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const sinceLast = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2026-12-31T09%3A00%3A02.000Z")
    expect((sinceLast.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const sinceAfterAll = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2026-12-31T09%3A00%3A03.000Z")
    expect(sinceAfterAll.body).toEqual([])
    const future = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2030-01-01T00%3A00%3A00.000Z")
    expect(future.status).toBe(200)
    expect(future.body).toEqual([])
    const expired = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2020-01-01T00%3A00%3A00.000Z")
    expect(expired.status).toBe(422)
    expect((expired.body as { errorCode: string }).errorCode).toBe("NEW_RESULTS_AFTER_BEYOND_RETENTION")

    expect(session.attempts).toHaveLength(17)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
  })

  test("validates complete independent state and refuses malformed values, ownership, duplicates and missing siblings", () => {
    const base = createSpecterFixtureState()
    expect(() => validateSpecterFixtureState(base)).not.toThrow()
    const credits = base.credits
    const creditsWithoutUsed = Object.fromEntries(Object.entries(credits).filter(([key]) => key !== "used"))
    const searches = base.searches
    const companies = base.companies
    const broken: Record<string, unknown>[] = [
      { ...base, extra: true },
      { ...base, searches: "not-an-array" },
      { ...base, searches: searches.slice(0, 2) },
      { ...base, searches: [{ ...searches[0]!, owner_id: "owner_other" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, owner_id: "owner_personal" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, name: "Substituted search" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, query_id: "q_company_2" }, searches[1]!, searches[2]!] },
      { ...base, searches: [searches[0]!, searches[1]!, { ...searches[2]!, new_count: 1, full_count: 5 }] },
      { ...base, searches: [searches[0]!, searches[0]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, new_count: 4 }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, full_count: 4 }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, new_count: 2 }, searches[1]!, searches[2]!] },
      { ...base, savedResults: { ...base.savedResults, "5432": base.savedResults["5432"]!.slice(0, 2) } },
      {
        ...base,
        searches: [{ ...searches[0]!, new_count: 2, full_count: 2 }, searches[1]!, searches[2]!],
        savedResults: { ...base.savedResults, "5432": base.savedResults["5432"]!.slice(0, 2) },
      },
      { ...base, savedResults: { ...base.savedResults, "7788": [{ ...base.savedResults["7788"]![0]!, company_id: "hedgehog-co" }] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [base.savedResults["5432"]![2]!] } },
      {
        ...base,
        companies: {
          ...companies,
          "newco-co": { id: "newco-co", organization_name: "Newcomer Co", hq: { city: "Paris", country: "FR" }, employee_count: 12, founded_year: 2025, industry: ["Software"], last_updated: "2027-01-01" },
        },
        savedResults: {
          ...base.savedResults,
          "5432": [...base.savedResults["5432"]!, { company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" }],
        },
      },
      {
        ...base,
        companies: {
          ...companies,
          "newco-co": { id: "newco-co", organization_name: "Newcomer Co", hq: { city: "Paris", country: "FR" }, employee_count: 12, founded_year: 2025, industry: ["Software"], last_updated: "2027-01-01" },
        },
        searches: [{ ...searches[0]!, new_count: 4 }, searches[1]!, searches[2]!],
        savedResults: {
          ...base.savedResults,
          "5432": [...base.savedResults["5432"]!, { company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" }],
        },
      },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, id: "other-co" } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: 7 } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: "hedgehog.example", extra: "yes" } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, employee_count: "42" } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, founded_year: -1 } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, industry: [""] } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, unknown: true } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, funding: { total_funding_usd: "1" } } } },
      { ...base, companies: Object.fromEntries(Object.entries(companies).filter(([id]) => id !== "badger-co")) },
      { ...base, savedResults: { "5432": base.savedResults["5432"] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [...base.savedResults["5432"]!, base.savedResults["5432"]![0]!] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [{ company_id: "missing-co", added_at: "2026-12-31T09:00:00.000Z" }] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [{ company_id: "hedgehog-co", added_at: "yesterday" }] } },
      { ...base, savedResults: { ...base.savedResults, "9012": [] } },
      { ...base, resolves: { "hedgehog.example": ["hedgehog-co"] } },
      { ...base, resolves: { ...base.resolves, "otter.example": ["hedgehog-co"] } },
      { ...base, resolves: { ...base.resolves, "otter.example": ["otter-co", "otter-co"] } },
      { ...base, resolves: { ...base.resolves, "extra.example": ["badger-co"] } },
      { ...base, credits: "not-an-object" },
      { ...base, credits: creditsWithoutUsed },
      { ...base, credits: { ...credits, remaining: 123 } },
      { ...base, credits: { ...credits, daily_used: 1 } },
      { ...base, credits: { ...credits, unlimited: "no" } },
    ]
    for (const [index, state] of broken.entries()) {
      expect(() => validateSpecterFixtureState(state), `broken state ${index}`).toThrow(/SPECTER_FIXTURE_STATE_INVALID/)
      const context: SyntheticProviderContext = {
        state,
        credentials: {},
        recordEffect: () => {
          throw new Error("state validation before effect")
        },
      }
      expect(() => specterFixtureFetch({ url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: authHeaders(), body: "", json: undefined }, context)).toThrow(
        /SPECTER_FIXTURE_STATE_INVALID/,
      )
    }

    const withNewRow = createSpecterFixtureState()
    withNewRow.companies["newco-co"] = {
      id: "newco-co",
      organization_name: "Newcomer Co",
      hq: { city: "Paris", country: "FR" },
      employee_count: 12,
      founded_year: 2025,
      industry: ["Software"],
      last_updated: "2027-01-01",
    }
    withNewRow.savedResults["5432"]!.push({ company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" })
    const search5432 = withNewRow.searches.find((search) => search["id"] === 5432)!
    search5432["new_count"] = 4
    search5432["full_count"] = 4
    expect(() => validateSpecterFixtureState(withNewRow)).not.toThrow()
  })

  test("counts attempted fetches separately from application and rejects wrong credentials, host, port or method", () => {
    const session = harness()
    const before = JSON.stringify(session.state)
    const cases: [string, SyntheticFetchRequest, number, string][] = [
      ["missing key", session.raw("GET", "/api/v1/searches"), 401, "API_KEY_MISSING"],
      ["wrong key", session.raw("GET", "/api/v1/searches", { [API_KEY_NAME]: "synthetic-wrong-team" }), 401, "API_KEY_NOT_VALID"],
      ["bearer on REST", session.raw("GET", "/api/v1/searches", authHeaders({ [AUTHORIZATION_NAME]: "Bearer synthetic-work" })), 401, "API_KEY_NOT_VALID"],
      ["foreign MCP host REST path", session.raw("GET", "https://mcp.tryspecter.com/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["wrong REST port", session.raw("GET", "https://app.tryspecter.com:444/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["wrong REST origin", session.raw("GET", "https://other.tryspecter.com/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["unknown path", session.raw("GET", "/api/v1/companies", authHeaders()), 404, "NOT_FOUND"],
      ["wrong credits method", session.raw("POST", "/api/v1/organization/credits", authHeaders(), ""), 405, "METHOD_NOT_ALLOWED"],
      ["wrong searches method", session.raw("POST", "/api/v1/searches", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong resolve method", session.raw("GET", "/api/v1/companies/resolve", authHeaders()), 405, "METHOD_NOT_ALLOWED"],
      ["wrong company method", session.raw("POST", "/api/v1/companies/hedgehog-co", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong results method", session.raw("POST", "/api/v1/searches/companies/5432/results", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
    ]
    for (const [name, request, status, code] of cases) {
      const answer = session.call(request)
      expect(answer.status, name).toBe(status)
      expect((answer.body as { errorCode?: string }).errorCode, name).toBe(code)
    }
    expect(session.attempts).toHaveLength(cases.length)
    expect(session.attempts.every((attempt) => attempt.status !== undefined)).toBe(true)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
  })

  test("rejects unknown extra arguments, wrong payloads and malformed queries while preserving caller values", () => {
    const session = harness()
    const before = JSON.stringify(session.state)
    const cases: [string, SyntheticFetchRequest, number, string][] = [
      ["credits query", session.raw("GET", "/api/v1/organization/credits?extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["credits body", session.raw("GET", "/api/v1/organization/credits", authHeaders(), "{}"), 400, "VALIDATION_ERROR"],
      ["searches query", session.raw("GET", "/api/v1/searches?page=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["resolve query", session.raw("POST", "/api/v1/companies/resolve?extra=1", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve malformed JSON", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), "{not-json"), 400, "VALIDATION_ERROR"],
      ["resolve extra body key", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }], extra: true })), 400, "VALIDATION_ERROR"],
      ["resolve empty list", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [] })), 400, "VALIDATION_ERROR"],
      ["resolve extra item key", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example", extra: "yes" }] })), 400, "VALIDATION_ERROR"],
      ["resolve non-string domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: 7 }] })), 400, "VALIDATION_ERROR"],
      ["results extra query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2&extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results duplicate query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&page=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad page", session.raw("GET", "/api/v1/searches/companies/5432/results?page=01", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad limit", session.raw("GET", "/api/v1/searches/companies/5432/results?limit=0", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad date", session.raw("GET", "/api/v1/searches/companies/5432/results?new_results_after=yesterday", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results body", session.raw("GET", "/api/v1/searches/companies/5432/results", authHeaders(), "{}"), 400, "VALIDATION_ERROR"],
      ["company query", session.raw("GET", "/api/v1/companies/hedgehog-co?extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
    ]
    for (const [name, request, status, code] of cases) {
      const answer = session.call(request)
      expect(answer.status, name).toBe(status)
      expect((answer.body as { errorCode?: string }).errorCode, name).toBe(code)
    }
    expect(session.attempts).toHaveLength(cases.length)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)

    const accepted = session.valid("POST", "/api/v1/companies/resolve", JSON.stringify({ to_resolve: [{ domain: "otter.example" }, { domain: "hedgehog.example" }] }))
    expect(accepted.status).toBe(200)
    expect((accepted.body as { query: { domain: string } }[]).map((item) => item.query.domain)).toEqual(["otter.example", "hedgehog.example"])
  })
})
