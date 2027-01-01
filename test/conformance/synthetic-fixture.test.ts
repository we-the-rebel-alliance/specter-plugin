import { isTrustedSyntheticFixture, syntheticProviderFixture, type SyntheticFetchRequest, type SyntheticProviderContext } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import {
  createFixture,
  createSpecterFixtureInputs,
  createSpecterFixtureState,
  SPECTER_ACCOUNTS,
  SPECTER_REST_ORIGIN,
  SPECTER_SERVER_DATE,
  SPECTER_TEAM_KEY,
  specterFixtureFetch,
  validateSpecterFixtureState,
  type CreateFixtureControls,
  type SpecterFixtureState,
} from "./synthetic-fixture.js"

interface Attempt {
  readonly method: string
  readonly url: string
  readonly status: number | undefined
  readonly errorCode: string | undefined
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
    const answer = specterFixtureFetch(request, context)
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
    call(raw(method, path, { "x-api-key": SPECTER_TEAM_KEY, ...headers }, body))
  return { attempts, effects, state, context, raw, call, valid }
}

describe("the Specter programmatic synthetic provider fixture", () => {
  test("is trusted through the default and the injected public factory and declares two independent aliases", () => {
    const fixture = createFixture()
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.plugin).toBe("specter")
    expect(fixture.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.accounts.map((account) => account.credential)).toEqual(["synthetic-specter-work", "synthetic-specter-personal"])
    expect(SPECTER_ACCOUNTS).toHaveLength(2)
    expect(fixture.expectedEffects).toEqual({})
    expect(isTrustedSyntheticFixture({ ...fixture })).toBe(false)

    const captured: Record<string, unknown>[] = []
    const factory = (spec: Record<string, unknown>) => {
      captured.push({ ...spec })
      return syntheticProviderFixture(spec as never)
    }
    const controls: CreateFixtureControls = {
      options: { dailyCreditLimit: 7, requestTimeoutMs: 9000 },
      mcpStatus: {
        "specter-work": { status: "needs_auth", error: "synthetic sign-in required" },
        "specter-personal": { status: "connected" },
      },
    }
    const injected = createFixture(factory as never, controls)
    expect(isTrustedSyntheticFixture(injected)).toBe(true)
    expect(injected).not.toBe(fixture)
    expect(captured[0]?.["options"]).toEqual(controls.options)
    expect(captured[0]?.["mcpStatus"]).toEqual(controls.mcpStatus)
    expect(captured[0]?.["plugin"]).toBe("specter")
  })

  test("supplies exact positive inputs for every own method without inventing provider mutations", () => {
    const fixture = createFixture()
    const ownMethods = Object.keys(manifest.methods).sort()
    expect(Object.keys(fixture.inputs).sort()).toEqual(ownMethods)
    expect(fixture.expectedEffects).toEqual({})
    expect(createSpecterFixtureInputs()).toEqual(fixture.inputs)
    expect(createSpecterFixtureInputs()).not.toBe(createSpecterFixtureInputs())
    expect(fixture.inputs["accounts_add"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["accounts_remove"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["events_list"]).toMatchObject({ source: "saved", scope: { search: "5432" } })
    expect(fixture.inputs["get_company"]).toEqual({ id: "hedgehog-co" })
    expect(fixture.inputs["saved_search_results"]).toEqual({ searchId: "5432" })
    expect(fixture.inputs["companies_snapshot"]).toMatchObject({ searchId: "5432" })
    expect(fixture.inputs["search_companies"]).toEqual({ domains: ["hedgehog.example"] })
  })

  test("serves exact independent state for every read endpoint without changing state or recording effects", () => {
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

    const first = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2")
    expect(first.status).toBe(200)
    expect((first.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co"])
    const second = session.valid("GET", "/api/v1/searches/companies/5432/results?page=1&limit=2")
    expect((second.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const empty = session.valid("GET", "/api/v1/searches/companies/5432/results?page=2&limit=2")
    expect(empty.body).toEqual([])
    const other = session.valid("GET", "/api/v1/searches/companies/7788/results?page=0&limit=25")
    expect((other.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const withAfter = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=25&new_results_after=2026-11-19T09%3A00%3A00.000Z")
    expect((withAfter.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co", "badger-co"])
    expect(session.valid("GET", "/api/v1/searches/companies/9999/results").status).toBe(404)

    expect(session.attempts).toHaveLength(11)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
    expect([session.state.savedResults["5432"]!.length, session.state.savedResults["7788"]!.length]).toEqual([3, 1])
  })

  test("validates complete independent state and refuses malformed or unknown state", () => {
    const base = createSpecterFixtureState()
    expect(() => validateSpecterFixtureState(base)).not.toThrow()
    const broken: Record<string, unknown>[] = [
      { ...base, extra: true },
      { ...base, searches: "not-an-array" },
      { ...base, searches: [{ id: 5432, name: "Boom" }, { id: 5432, name: "Duplicate" }] },
      { ...base, companies: { ...base.companies, "hedgehog-co": { id: "other", organization_name: "Mismatch" } } },
      { ...base, savedResults: { ...base.savedResults, "5432": ["missing-co"] } },
      { ...base, savedResults: { ...base.savedResults, "9999": ["hedgehog-co"] } },
      { ...base, resolves: { ...base.resolves, "hedgehog.example": ["missing-co"] } },
      { ...base, credits: "not-an-object" },
    ]
    for (const state of broken) {
      expect(() => validateSpecterFixtureState(state)).toThrow(/SPECTER_FIXTURE_STATE_INVALID/)
      const context: SyntheticProviderContext = {
        state,
        credentials: {},
        recordEffect: () => {
          throw new Error("state validation before effect")
        },
      }
      expect(() => specterFixtureFetch({ url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: { "x-api-key": SPECTER_TEAM_KEY }, body: "", json: undefined }, context)).toThrow(
        /SPECTER_FIXTURE_STATE_INVALID/,
      )
    }
  })

  test("counts attempted fetches separately from application and rejects wrong credentials, host or method", () => {
    const session = harness()
    const before = JSON.stringify(session.state)
    const cases: [string, SyntheticFetchRequest, number, string][] = [
      ["missing key", session.raw("GET", "/api/v1/searches"), 401, "API_KEY_MISSING"],
      ["wrong key", session.raw("GET", "/api/v1/searches", { "x-api-key": "synthetic-wrong-team" }), 401, "API_KEY_NOT_VALID"],
      ["bearer on REST", session.raw("GET", "/api/v1/searches", { "x-api-key": SPECTER_TEAM_KEY, authorization: "Bearer synthetic-work" }), 401, "API_KEY_NOT_VALID"],
      ["foreign MCP host", session.raw("GET", "https://mcp.tryspecter.com/mcp", { "x-api-key": SPECTER_TEAM_KEY }), 404, "NOT_FOUND"],
      ["wrong REST origin", session.raw("GET", "https://other.tryspecter.com/api/v1/searches", { "x-api-key": SPECTER_TEAM_KEY }), 404, "NOT_FOUND"],
      ["unknown path", session.raw("GET", "/api/v1/companies", { "x-api-key": SPECTER_TEAM_KEY }), 404, "NOT_FOUND"],
      ["wrong credits method", session.raw("POST", "/api/v1/organization/credits", { "x-api-key": SPECTER_TEAM_KEY }, ""), 405, "METHOD_NOT_ALLOWED"],
      ["wrong searches method", session.raw("POST", "/api/v1/searches", { "x-api-key": SPECTER_TEAM_KEY }, "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong resolve method", session.raw("GET", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }), 405, "METHOD_NOT_ALLOWED"],
      ["wrong company method", session.raw("POST", "/api/v1/companies/hedgehog-co", { "x-api-key": SPECTER_TEAM_KEY }, "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong results method", session.raw("POST", "/api/v1/searches/companies/5432/results", { "x-api-key": SPECTER_TEAM_KEY }, "{}"), 405, "METHOD_NOT_ALLOWED"],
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
      ["credits query", session.raw("GET", "/api/v1/organization/credits?extra=1", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["credits body", session.raw("GET", "/api/v1/organization/credits", { "x-api-key": SPECTER_TEAM_KEY }, "{}"), 400, "VALIDATION_ERROR"],
      ["searches query", session.raw("GET", "/api/v1/searches?page=1", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["resolve query", session.raw("POST", "/api/v1/companies/resolve?extra=1", { "x-api-key": SPECTER_TEAM_KEY }, JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve malformed JSON", session.raw("POST", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }, "{not-json"), 400, "VALIDATION_ERROR"],
      ["resolve extra body key", session.raw("POST", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }, JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }], extra: true })), 400, "VALIDATION_ERROR"],
      ["resolve empty list", session.raw("POST", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }, JSON.stringify({ to_resolve: [] })), 400, "VALIDATION_ERROR"],
      ["resolve extra item key", session.raw("POST", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }, JSON.stringify({ to_resolve: [{ domain: "hedgehog.example", extra: "yes" }] })), 400, "VALIDATION_ERROR"],
      ["resolve non-string domain", session.raw("POST", "/api/v1/companies/resolve", { "x-api-key": SPECTER_TEAM_KEY }, JSON.stringify({ to_resolve: [{ domain: 7 }] })), 400, "VALIDATION_ERROR"],
      ["results extra query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2&extra=1", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["results duplicate query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&page=1", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["results bad page", session.raw("GET", "/api/v1/searches/companies/5432/results?page=01", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["results bad limit", session.raw("GET", "/api/v1/searches/companies/5432/results?limit=0", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["results bad date", session.raw("GET", "/api/v1/searches/companies/5432/results?new_results_after=yesterday", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
      ["results body", session.raw("GET", "/api/v1/searches/companies/5432/results", { "x-api-key": SPECTER_TEAM_KEY }, "{}"), 400, "VALIDATION_ERROR"],
      ["company query", session.raw("GET", "/api/v1/companies/hedgehog-co?extra=1", { "x-api-key": SPECTER_TEAM_KEY }), 400, "VALIDATION_ERROR"],
    ]
    for (const [name, request, status, code] of cases) {
      const answer = session.call(request)
      expect(answer.status, name).toBe(status)
      expect((answer.body as { errorCode?: string }).errorCode, name).toBe(code)
    }
    expect(session.attempts).toHaveLength(cases.length)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)

    // Caller values in a valid payload are preserved in order.
    const accepted = session.valid("POST", "/api/v1/companies/resolve", JSON.stringify({ to_resolve: [{ domain: "otter.example" }, { domain: "hedgehog.example" }] }))
    expect(accepted.status).toBe(200)
    expect((accepted.body as { query: { domain: string } }[]).map((item) => item.query.domain)).toEqual(["otter.example", "hedgehog.example"])
  })
})
