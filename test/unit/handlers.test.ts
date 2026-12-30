import { describe, expect, test } from "vitest"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { createHandlers } from "../../src/handlers/index.js"
import { createDailyCreditBudget } from "../../src/daily-limit.js"
import { isRfc3339DateTime } from "../../src/handlers/saved_search_results.js"
import type { CompanyRecord } from "../../src/provider/companies.js"
import { createProvider, keyTagOf, TEAM_INTEGRATION_ID, TEAM_KEY_LABEL, TEAM_KEY_OWNER } from "../../src/provider/specter.js"
import { API_KEY_HEADER } from "../../src/provider/endpoints.js"
import type { SpecterProvider } from "../../src/provider/specter.js"
import { manifest, version } from "../../src/manifest.js"
import { COMPANIES, FIXED_NOW, INVENTED_KEY, OWNER, SAVED, SEARCHES } from "./helpers.js"

const signal = new AbortController().signal

/** A call as the register hands a handler: the account, the signal, and the agents the rules miss. */
const call = (account = "work", unguarded: readonly string[] = []): MethodCall =>
  ({
    sessionID: "ses_test",
    agent: "build",
    messageID: "msg_test",
    id: "call_test",
    signal,
    progress: async () => {},
    account,
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    unguardedAgents: async () => ({ ok: true as const, agents: unguarded }),
    door: "rpc",
  }) as unknown as MethodCall

const owner = OWNER

function fakeProvider(over: Partial<SpecterProvider> = {}): SpecterProvider {
  return {
    requireKey: async () => {},
    resolveCompanies: async (domains) => domains.map((domain) => ({ domain, matches: [{ id: "hedgehog-co", name: "Hedgehog Labs" }] })),
    getCompany: async () => COMPANIES.hedgehog as unknown as CompanyRecord,
    listSavedSearches: async () => [{ id: SEARCHES.work, label: "Bristol software (company, 2 new, 2 total)" }],
    savedSearchResults: async (input) => ({ searchId: input.searchId, page: input.page, limit: input.limit, companies: [COMPANIES.hedgehog as unknown as CompanyRecord], truncated: false, credits: 1 }),
    savedSearchPreflight: async () => ({ kind: "billable", maxCredits: 30 }),
    savedSearchPage: async () => ({
      source: "saved",
      account: "work",
      owner,
      events: [],
      cursor: "cursor",
      more: false,
      trust: "untrusted",
      cost: { units: [{ per: "company", count: 0 }] },
    }),
    owner: async () => owner,
    ...over,
  }
}

const deps = (provider: SpecterProvider = fakeProvider(), servers: () => Promise<readonly { name: string; state: "connected" | "needs_auth" }[]> = async () => []) => ({
  manifest,
  version,
  options: { accounts: { work: {}, personal: {} } },
  hostVersion: "2.6.7",
  provider,
  servers,
  problems: () => [] as readonly string[],
  now: () => FIXED_NOW,
})

describe("the handler table", () => {
  test("declares exactly the manifest's methods", () => {
    const handlers = createHandlers(deps())
    expect(Object.keys(handlers).sort()).toEqual(["accounts_add", "accounts_list", "accounts_remove", "companies_snapshot", "events_list", "get_company", "list_saved_searches", "probe", "saved_search_results", "saved_searches_snapshot", "search_companies", "status"])
  })

  test("keeps every tool description single-line within 300 characters and the namespace within 400", () => {
    for (const [name, handler] of Object.entries(createHandlers(deps()))) {
      expect(handler.description, name).not.toMatch(/[\r\n]/)
      expect(handler.description.length, name).toBeLessThanOrEqual(300)
    }
    expect(manifest.plugin.summary).not.toMatch(/[\r\n]/)
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
  })

  test("accounts_list returns every non-reserved alias in options order and validates empty object input", async () => {
    const handlers = createHandlers(
      deps(fakeProvider(), async () => [
        { name: "specter-work", state: "connected" },
        { name: "specter-personal", state: "needs_auth" },
      ]),
    )
    expect(await handlers["accounts_list"]!.run({}, call())).toEqual({
      accounts: [
        { account: "work", server: "specter-work", active: true },
        { account: "personal", server: "specter-personal", active: false },
      ],
      trust: "untrusted",
    })
    await expect(handlers["accounts_list"]!.run({ extra: true }, call())).rejects.toMatchObject({ refusal: { code: "INPUT_INVALID" } })
  })

  test("status names every alias, the host range and the unguarded agents", async () => {
    const handlers = createHandlers(
      deps(fakeProvider(), async () => [
        { name: "specter-work", state: "needs_auth" },
        { name: "specter-personal", state: "connected" },
      ]),
    )
    const answer = (await handlers["status"]!.run({}, call("work", ["explore"]))) as Record<string, unknown>
    expect(answer).toMatchObject({
      name: "specter",
      version,
      host: { version: "2.6.7", range: "2.6.7", tested: [] },
      state: "needs_sign_in",
      accounts: [
        { alias: "work", state: "needs_sign_in" },
        { alias: "personal", state: "ready" },
      ],
      unguardedAgents: ["explore"],
      nextStep: "Open /mcps, choose specter-work and sign in, or run: opencode mcp auth specter-work",
    })
  })

  test("an unreadable server or agent list is unknown, never zero", async () => {
    const handlers = createHandlers(deps(fakeProvider(), async () => Promise.reject(new Error("the host did not answer"))))
    const answer = (await handlers["status"]!.run({}, call())) as Record<string, unknown>
    expect(answer["state"]).toBe("error")
    expect(answer["accounts"]).toEqual([
      { alias: "work", state: "error", reason: "OpenCode did not report its MCP servers: the host did not answer" },
      { alias: "personal", state: "error", reason: "OpenCode did not report its MCP servers: the host did not answer" },
    ])
    const agentsFail = createHandlers(deps())
    const noAgents = (await agentsFail["status"]!.run({}, { ...call(), unguardedAgents: async () => ({ ok: false as const, error: "OpenCode did not report its agents: no list" }) })) as Record<string, unknown>
    expect(noAgents["state"]).toBe("error")
    expect(noAgents["unguardedAgents"]).toEqual([])
    expect(noAgents["nextStep"]).toMatch(/OpenCode did not report its agents/)
  })

  test("probe answers an unverified team-key owner label, never a key hash or provider id, with no content", async () => {
    const handlers = createHandlers(deps())
    expect(await handlers["probe"]!.run({ source: "saved" }, call("personal"))).toEqual({ source: "saved", account: "personal", owner, trust: "untrusted" })
    expect(owner).toEqual(TEAM_KEY_OWNER)
    expect(owner.id).not.toContain("key:")
    expect(owner.verified).toBe(false)
    await expect(handlers["probe"]!.run({ source: "gmail" }, call())).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
  })

  test("events_list answers an uncharged gap page and runs a billable page on stock OpenCode", async () => {
    let seen: unknown
    const page = { source: "saved", account: "personal", owner, events: [], cursor: "cursor", more: true, trust: "untrusted" as const, gap: { reason: "expired" as const, since: "2020-01-01T00:00:00.000Z" }, cost: { units: [{ per: "company", count: 0 }] } }
    const billable = { source: "saved", account: "personal", owner, events: [], cursor: "cursor-2", more: false, trust: "untrusted" as const, cost: { units: [{ per: "company", count: 2 }] } }
    const handlers = createHandlers(
      deps(
        fakeProvider({
          savedSearchPreflight: async (input, account) => {
            seen = { input, account }
            return { kind: "page", page }
          },
        }),
      ),
    )
    const input = { source: "saved", scope: { search: "5432" } }
    await expect(handlers["events_list"]!.run(input, call("personal"))).resolves.toEqual(page)
    expect(seen).toEqual({ input, account: "personal" })
    const stock = createHandlers(deps(fakeProvider({ savedSearchPreflight: async () => ({ kind: "billable", maxCredits: 25 }), savedSearchPage: async () => billable })))
    await expect(stock["events_list"]!.run(input, call("personal"))).resolves.toEqual(billable)
    const hosted = createHandlers({
      ...deps(fakeProvider({ savedSearchPreflight: async () => ({ kind: "billable", maxCredits: 30 }) })),
      spendAuthority: "host",
    })
    await expect(hosted["events_list"]!.run(input, call("personal"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      message: expect.stringContaining("up to 30 Specter credits"),
    })
  })

  test("saved_search_results refuses malformed RFC 3339 dates before the key check and spend boundary", async () => {
    let keyChecks = 0
    const handlers = createHandlers(deps(fakeProvider({ requireKey: async () => { keyChecks += 1 } })))
    const invalid = [
      "2026-13-01T00:00:00Z",
      "2026-00-10T00:00:00Z",
      "2026-02-30T00:00:00Z",
      "2026-02-29T00:00:00Z",
      "2026-04-31T00:00:00Z",
      "2026-11-19T24:00:00Z",
      "2026-11-19T09:60:00Z",
      "2026-11-19T09:00:60Z",
      "2026-11-19T09:00:00+24:00",
      "2026-11-19T09:00:00+02:60",
      "2026-11-19T09:00:00",
      "2026-11-19 09:00:00Z",
      "2026-11-19t09:00:00Z",
      "2026-11-19T09:00:00z",
      "not-a-date",
    ]
    for (const newResultsAfter of invalid) {
      await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, newResultsAfter }, call("default")), newResultsAfter).rejects.toMatchObject({ code: "INPUT_INVALID" })
    }
    expect(keyChecks).toBe(0)
    for (const newResultsAfter of ["2024-02-29T09:00:00Z", "2026-11-19T09:00:00Z", "2026-11-19T09:00:00.123+05:30", "2026-11-19T09:00:00-00:00", "2026-11-19T09:00:00+23:59"]) {
      await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, newResultsAfter }, call("default")), newResultsAfter).resolves.toMatchObject({
        searchId: SEARCHES.work,
        cost: { credits: 1 },
        trust: "untrusted",
      })
    }
    expect(keyChecks).toBe(5)
    expect(isRfc3339DateTime("2024-02-29T09:00:00Z")).toBe(true)
    expect(isRfc3339DateTime("2026-02-29T09:00:00Z")).toBe(false)
    const schema = handlers["saved_search_results"]!.input as { properties?: { newResultsAfter?: { format?: string } } }
    expect(schema.properties?.newResultsAfter?.format).toBe("date-time")
  })


  test("the snapshot handlers answer contract tables and enforce their source and credit bounds", async () => {
    const handlers = createHandlers(deps(fakeProvider()))
    expect(await handlers["saved_searches_snapshot"]!.run({ source: "saved-searches" }, call("work"))).toEqual({
      account: "work",
      data: {
        columns: [{ key: "id", label: "Id" }, { key: "label", label: "Label" }],
        rows: [{ id: SEARCHES.work, label: "Bristol software (company, 2 new, 2 total)" }],
        asOf: "2026-11-20T09:00:00.000Z",
        rowCount: 1,
        truncated: false,
      },
      asOf: "2026-11-20T09:00:00.000Z",
      trust: "untrusted",
    })
    await expect(handlers["saved_searches_snapshot"]!.run({ source: "other" }, call("work"))).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })

    const company = (await handlers["companies_snapshot"]!.run({ source: "companies", searchId: SEARCHES.work, limit: 25 }, call("work"))) as {
      account: string
      data: { rows: { id: string; name: string; website: string | null }[]; truncated: boolean }
      cost: { units: { per: string; count: number }[] }
      asOf: string
      trust: string
    }
    expect(company.account).toBe("work")
    expect(company.cost).toEqual({ units: [{ per: "company", count: 1 }] })
    expect(company.data.rows).toEqual([expect.objectContaining({ id: "hedgehog-co", name: "Hedgehog Labs", website: "https://hedgehog.example" })])
    expect(company.data.truncated).toBe(false)
    expect(company.trust).toBe("untrusted")
    await expect(handlers["companies_snapshot"]!.run({ source: "other", searchId: SEARCHES.work }, call("work"))).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
    await expect(handlers["companies_snapshot"]!.run({ source: "companies", searchId: "not-a-number" }, call("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    await expect(handlers["companies_snapshot"]!.run({ source: "companies", searchId: SEARCHES.work, limit: 101 }, call("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })

    const hosted = createHandlers({ ...deps(fakeProvider()), spendAuthority: "host" })
    await expect(hosted["companies_snapshot"]!.run({ source: "companies", searchId: SEARCHES.work }, call("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      message: expect.stringContaining("up to 25 Specter credits"),
    })
    const budgeted = createHandlers({ ...deps(fakeProvider()), dailyBudget: createDailyCreditBudget({ limit: 1 }) })
    await expect(budgeted["companies_snapshot"]!.run({ source: "companies", searchId: SEARCHES.work }, call("work"))).rejects.toMatchObject({ code: "RATE_LIMITED" })
  })

  test("probe accepts the snapshot sources and refuses an unknown source", async () => {
    const handlers = createHandlers(deps())
    expect(await handlers["probe"]!.run({ source: "saved-searches" }, call("work"))).toMatchObject({ source: "saved-searches", account: "work", owner })
    expect(await handlers["probe"]!.run({ source: "companies" }, call("work"))).toMatchObject({ source: "companies", account: "work", owner })
    await expect(handlers["probe"]!.run({ source: "gmail" }, call("work"))).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
  })

  test("free tools answer their shapes and paid tools run with credit costs and no USD claim on stock OpenCode", async () => {
    let paidCalls = 0
    const handlers = createHandlers(
      deps(
        fakeProvider({
          getCompany: async () => {
            paidCalls += 1
            return COMPANIES.hedgehog as unknown as CompanyRecord
          },
          savedSearchResults: async (input) => {
            paidCalls += 1
            return { searchId: input.searchId, page: input.page, limit: input.limit, companies: [], truncated: false, credits: 1 }
          },
        }),
      ),
    )
    expect(await handlers["search_companies"]!.run({ domains: ["hedgehog.example"] }, call("default"))).toEqual({
      resolved: [{ domain: "hedgehog.example", matches: [{ id: "hedgehog-co", name: "Hedgehog Labs" }] }],
      cost: { credits: 0 },
      trust: "untrusted",
    })
    const company = (await handlers["get_company"]!.run({ id: "hedgehog-co" }, call("default"))) as { company: { id: string; name: string }; cost: { credits: number }; trust: string }
    expect(company).toMatchObject({ company: { id: "hedgehog-co", name: "Hedgehog Labs" }, cost: { credits: 1 }, trust: "untrusted" })
    await expect(handlers["get_company"]!.run({ id: "bad id" }, call("default"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    expect(await handlers["list_saved_searches"]!.run({}, call("default"))).toEqual({ options: [{ id: SEARCHES.work, label: "Bristol software (company, 2 new, 2 total)" }] })
    const results = (await handlers["saved_search_results"]!.run({ searchId: SEARCHES.work }, call("default"))) as { limit: number; page: number; cost: { credits: number }; trust: string }
    expect(results).toMatchObject({ limit: 25, page: 0, cost: { credits: 1 }, trust: "untrusted" })
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, limit: 100 }, call("default"))).resolves.toMatchObject({ limit: 100, cost: { credits: 1 } })
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, limit: 101 }, call("default"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    await expect(handlers["saved_search_results"]!.run({ searchId: "not-a-number" }, call("default"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    expect(paidCalls).toBe(3)
    // A hosted path keeps the USD requirement and refuses before the provider.
    const hosted = createHandlers({ ...deps(fakeProvider()), spendAuthority: "host" })
    await expect(hosted["get_company"]!.run({ id: "hedgehog-co" }, call("default"))).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" })
  })
})

describe("the provider", () => {
  test("no team key is NEEDS_SIGN_IN, whose next step names the integration", async () => {
    const provider = createProvider({ key: async () => undefined, timeoutMs: 1000, fetch: async () => new Response("[]") })
    await expect(provider.resolveCompanies(["hedgehog.example"], signal)).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
    await expect(provider.owner(signal)).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
    await expect(provider.savedSearchPage({ source: "saved", scope: { search: SEARCHES.work } }, "work", signal)).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
    await expect(provider.savedSearchPreflight({ source: "saved", scope: { search: SEARCHES.work } }, "work", signal)).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
  })

  test("the owner is an unverified static label, and the internal key tag is non-secret and stable", () => {
    expect(keyTagOf(INVENTED_KEY)).toMatch(/^[0-9a-f]{16}$/)
    expect(keyTagOf(INVENTED_KEY)).toBe(keyTagOf(INVENTED_KEY))
    expect(keyTagOf(INVENTED_KEY)).not.toBe(keyTagOf("another-invented-key"))
    expect(TEAM_INTEGRATION_ID).toBe("specter-team")
    expect(TEAM_KEY_LABEL).toBe("Specter team API key")
    expect(TEAM_KEY_OWNER).toEqual({ id: "unverified:specter-team-key", label: "Specter team API key", verified: false })
  })

  test("reads the saved-search results page and the free list through the provider", async () => {
    const provider = createProvider({
      key: async () => INVENTED_KEY,
      timeoutMs: 1000,
      fetch: async (url) =>
        new Response(JSON.stringify(url.includes("/results") ? [COMPANIES.hedgehog] : [{ id: 5432, name: "Bristol software", product_type: "company" }, { id: 9012, name: "Talent", product_type: "person" }]), {
          headers: { "content-type": "application/json" },
        }),
    })
    const page = await provider.savedSearchResults({ searchId: SEARCHES.work, page: 0, limit: 25 }, signal)
    expect(page.credits).toBe(1)
    expect(page.companies.map((company) => company.id)).toEqual(["hedgehog-co"])
    expect((await provider.listSavedSearches(signal)).map((option) => option.id)).toEqual(["5432"])
    await expect(provider.savedSearchResults({ searchId: "9007199254740992", page: 0, limit: 25 }, signal)).rejects.toMatchObject({ code: "INPUT_INVALID" })
    await expect(provider.savedSearchResults({ searchId: "05432", page: 0, limit: 25 }, signal)).rejects.toMatchObject({ code: "INPUT_INVALID" })
  })

  test("a retention 422 on a direct results read is INPUT_INVALID, not a cursor gap", async () => {
    const provider = createProvider({
      key: async () => INVENTED_KEY,
      timeoutMs: 1000,
      fetch: async () => new Response(JSON.stringify({ errorCode: "NEW_RESULTS_AFTER_BEYOND_RETENTION" }), { status: 422, headers: { "content-type": "application/json", date: "Fri, 20 Nov 2026 09:00:00 GMT" } }),
    })
    await expect(provider.savedSearchResults({ searchId: SEARCHES.work, newResultsAfter: "2026-01-01T00:00:00Z", page: 0, limit: 25 }, signal)).rejects.toMatchObject({
      code: "INPUT_INVALID",
      what: expect.stringContaining("60 days"),
    })
  })

  test("the saved-search list is complete, not silently cut at 64, and a truncated body fails explicitly", async () => {
    const many = Array.from({ length: 100 }, (_, index) => ({ id: 1000 + index, name: `Search ${index}`, product_type: "company" }))
    const full = createProvider({
      key: async () => INVENTED_KEY,
      timeoutMs: 1000,
      fetch: async () => new Response(JSON.stringify(many), { headers: { "content-type": "application/json" } }),
    })
    expect((await full.listSavedSearches(signal)).length).toBe(100)

    const huge = Array.from({ length: 1200 }, (_, index) => ({ id: 10_000 + index, name: `${"x".repeat(180)}-${index}`, product_type: "company" }))
    const cut = createProvider({
      key: async () => INVENTED_KEY,
      timeoutMs: 1000,
      fetch: async () => new Response(JSON.stringify(huge), { headers: { "content-type": "application/json" } }),
    })
    await expect(cut.listSavedSearches(signal)).rejects.toMatchObject({ code: "UNAVAILABLE", what: expect.stringContaining("cut") })
  })

  test("the saved-search page reads through the team key and the fixed clock", async () => {
    let headers: Record<string, string> = {}
    const provider = createProvider({
      key: async () => INVENTED_KEY,
      timeoutMs: 1000,
      fetch: async (_url, init) => {
        headers = (init.headers ?? {}) as Record<string, string>
        return new Response(JSON.stringify(SAVED[SEARCHES.work]), { headers: { "content-type": "application/json", date: "Fri, 20 Nov 2026 09:00:00 GMT" } })
      },
    })
    const page = await provider.savedSearchPage({ source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00Z" }, "work", signal)
    expect(page.events).toHaveLength(2)
    expect(page.account).toBe("work")
    expect(page.owner).toEqual(OWNER)
    expect(page.cost).toEqual({ units: [{ per: "company", count: 2 }] })
    expect(headers[API_KEY_HEADER]).toBe(INVENTED_KEY)
  })
})
