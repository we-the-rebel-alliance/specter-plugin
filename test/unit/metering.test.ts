// Metering boundary tests: the source is metered with an unknown credit price, free paths stay usable, stock OpenCode
// runs paid reads with measured credits, and a hosted path keeps the strict finite USD requirement.
import { compileReadPolicySource, verifyReadUsage } from "@we-the-rebel-alliance/plugin-contract/read-policy"
import { describe, expect, test } from "vitest"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest, version } from "../../src/manifest.js"
import { ProviderError } from "../../src/provider/errors.js"
import { request } from "../../src/provider/request.js"
import { createProvider } from "../../src/provider/specter.js"
import { inventedCall } from "../support/specter.js"
import { COMPANIES, FIXED_NOW, INVENTED_KEY, OWNER, SAVED, SEARCHES } from "./helpers.js"

const noKey = async () => "invented-team-key-0001"

function countingHandlers(spendAuthority: "plugin-local" | "host" = "plugin-local") {
  let fetches = 0
  const fetch = async () => {
    fetches += 1
    throw new Error("a billable path must not fetch")
  }
  const provider = createProvider({ key: noKey, timeoutMs: 1000, fetch: fetch as never, now: () => FIXED_NOW })
  const handlers = createHandlers({
    manifest,
    version,
    options: { accounts: { work: {}, personal: {} } },
    hostVersion: "2.6.7",
    provider,
    servers: async () => [],
    problems: () => [],
    spendAuthority,
  })
  return { handlers, fetches: () => fetches }
}

describe("specter metered declaration", () => {
  test("the source is metered without units, never free and never a zero USD price", () => {
    const source = manifest.sources[0]!
    expect(source.cost).toEqual({ class: "metered" })
    expect(source.cost.units).toBeUndefined()
    expect(source.dailyLimit).toEqual({ limit: 150, unit: "credit" })
    expect(JSON.stringify(source.cost)).not.toContain("free")
    expect(JSON.stringify(source.cost)).not.toContain("usd")
    const compiled = compileReadPolicySource(source)
    expect(compiled.ok).toBe(true)
    if (compiled.ok) {
      expect(compiled.value.cost).toEqual({ class: "metered" })
      expect(compiled.value.cost.units).toBeUndefined()
    }
  })

  test("unknown unit price refuses unit-only settlement, missing usage and over-bound USD usage", () => {
    const compiled = compileReadPolicySource(manifest.sources[0]!)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const plan = {
      source: compiled.value,
      invocationId: "inv_specter_test",
      cost: { bound: { usd_micros: 50_000 }, ceiling: { usd_micros: 100_000 } },
    }
    const unitOnly = verifyReadUsage(plan, { units: [{ per: "company", count: 1 }] })
    expect(unitOnly.ok).toBe(false)
    if (!unitOnly.ok) expect(unitOnly.failure.code).toBe("SCHEMA_VIOLATION")
    const missing = verifyReadUsage(plan, undefined)
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.failure.code).toBe("SCHEMA_VIOLATION")
    const over = verifyReadUsage(plan, { invocationId: "inv_specter_test", usd_micros: 50_001 })
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.failure.code).toBe("BUDGET_EXCEEDED")
    expect(verifyReadUsage(plan, { invocationId: "inv_specter_test", usd_micros: 50_000 })).toEqual({ ok: true, value: { usd_micros: 50_000 } })
  })
})

describe("paid production handlers on stock OpenCode and the hosted USD requirement", () => {
  test("get_company refuses on a hosted path with its credit bound and makes zero provider requests", async () => {
    const { handlers, fetches } = countingHandlers("host")
    await expect(handlers["get_company"]!.run({ id: COMPANIES.hedgehog.id }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      what: expect.stringContaining("up to 1 Specter credit"),
    })
    await expect(handlers["get_company"]!.run({ id: COMPANIES.hedgehog.id }, inventedCall("work"))).rejects.toMatchObject({
      message: expect.stringContaining("no independently verified spend bound or finite USD ceiling"),
    })
    expect(fetches()).toBe(0)
  })

  test("saved_search_results bounds the hosted refusal by limit and validates input first", async () => {
    const { handlers, fetches } = countingHandlers("host")
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      message: expect.stringContaining("up to 25 Specter credits"),
    })
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, limit: 100 }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      message: expect.stringContaining("up to 100 Specter credits"),
    })
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work, limit: 101 }, inventedCall("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    await expect(handlers["saved_search_results"]!.run({ searchId: "not-a-number" }, inventedCall("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    expect(fetches()).toBe(0)
  })

  test("events_list refuses a billable page on a hosted path, keeps validation and answers an uncharged gap page", async () => {
    const { handlers, fetches } = countingHandlers("host")
    await expect(
      handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z", limit: 100 }, inventedCall("work")),
    ).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      message: expect.stringContaining("up to 25 Specter credits"),
    })
    await expect(handlers["events_list"]!.run({ source: "gmail", scope: { search: SEARCHES.work } }, inventedCall("work"))).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
    await expect(handlers["events_list"]!.run({ source: "saved", scope: {} }, inventedCall("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
    await expect(handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, cursor: "not-a-cursor" }, inventedCall("work"))).rejects.toMatchObject({ code: "CURSOR_INVALID" })
    const gap = (await handlers["events_list"]!.run(
      { source: "saved", scope: { search: SEARCHES.work }, since: "2020-01-01T00:00:00.000Z" },
      inventedCall("work"),
    )) as { gap?: { reason: string; since: string }; cost?: unknown; cursor: string }
    expect(gap.gap).toEqual({ reason: "expired", since: "2020-01-01T00:00:00.000Z" })
    expect(gap.cost).toEqual({ units: [{ per: "company", count: 0 }] })
    await expect(handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, cursor: gap.cursor }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
    })
    expect(fetches()).toBe(0)
  })

  test("stock OpenCode runs the three paid reads and reports measured credits with no USD claim", async () => {
    const paths: string[] = []
    const provider = createProvider({
      key: noKey,
      timeoutMs: 1000,
      fetch: async (url) => {
        const path = new URL(url).pathname
        paths.push(path)
        if (path === `/api/v1/companies/${COMPANIES.hedgehog.id}`) return new Response(JSON.stringify(COMPANIES.hedgehog), { headers: { "content-type": "application/json" } })
        if (/^\/api\/v1\/searches\/companies\/[0-9]+\/results$/.test(path)) {
          return new Response(JSON.stringify(SAVED[SEARCHES.work]), { headers: { "content-type": "application/json", date: "Fri, 20 Nov 2026 09:00:00 GMT" } })
        }
        throw new Error(`unexpected ${path}`)
      },
      now: () => FIXED_NOW,
    })
    const handlers = createHandlers({
      manifest,
      version,
      options: { accounts: { work: {}, personal: {} } },
      hostVersion: "2.6.7",
      provider,
      servers: async () => [],
      problems: () => [],
    })
    const company = (await handlers["get_company"]!.run({ id: COMPANIES.hedgehog.id }, inventedCall("work"))) as { company: { id: string }; cost: { credits: number } }
    expect(company).toMatchObject({ company: { id: COMPANIES.hedgehog.id }, cost: { credits: 1 } })
    const results = (await handlers["saved_search_results"]!.run({ searchId: SEARCHES.work }, inventedCall("work"))) as { companies: { id: string }[]; cost: { credits: number } }
    expect(results.companies.map((item) => item.id)).toEqual(SAVED[SEARCHES.work].map((item) => item.id))
    expect(results.cost).toEqual({ credits: SAVED[SEARCHES.work].length })
    const page = (await handlers["events_list"]!.run(
      { source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z", limit: 100 },
      inventedCall("work"),
    )) as { events: { external_id: string }[]; cost: { units: { per: string; count: number }[] } }
    expect(page.events.length).toBe(SAVED[SEARCHES.work].length)
    expect(page.cost.units[0]?.per).toBe("company")
    expect(JSON.stringify({ company, results, page })).not.toMatch(/"usd|USD/)
    expect(paths).toContain(`/api/v1/companies/${COMPANIES.hedgehog.id}`)
    expect(paths.filter((path) => path === `/api/v1/searches/companies/${SEARCHES.work}/results`).length).toBeGreaterThanOrEqual(2)
  })

  test("a missing team key is still NEEDS_SIGN_IN before the spend refusal, with zero provider requests", async () => {
    let fetches = 0
    const provider = createProvider({
      key: async () => undefined,
      timeoutMs: 1000,
      fetch: async () => {
        fetches += 1
        throw new Error("no request expected")
      },
      now: () => FIXED_NOW,
    })
    for (const spendAuthority of ["plugin-local", "host"] as const) {
      const handlers = createHandlers({
        manifest,
        version,
        options: { accounts: { work: {} } },
        hostVersion: "2.6.7",
        provider,
        servers: async () => [],
        problems: () => [],
        spendAuthority,
      })
      await expect(handlers["get_company"]!.run({ id: COMPANIES.hedgehog.id }, inventedCall("work"))).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
      await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work }, inventedCall("work"))).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
      await expect(handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work } }, inventedCall("work"))).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
    }
    expect(fetches).toBe(0)
  })

  test("a configured credit ceiling still refuses over-bound paid reads on stock OpenCode", async () => {
    const provider = createProvider({ key: noKey, timeoutMs: 1000, fetch: async () => new Response("{}"), now: () => FIXED_NOW })
    const handlers = createHandlers({
      manifest,
      version,
      options: { accounts: { work: {} }, maxCredits: 1 },
      hostVersion: "2.6.7",
      provider,
      servers: async () => [],
      problems: () => [],
    })
    await expect(handlers["saved_search_results"]!.run({ searchId: SEARCHES.work }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      what: expect.stringContaining("over the configured ceiling of 1 credit"),
    })
    await expect(handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z", limit: 100 }, inventedCall("work"))).rejects.toMatchObject({
      code: "BUDGET_EXCEEDED",
      what: expect.stringContaining("over the configured ceiling of 1 credit"),
    })
  })

  test("free reads still reach the provider on stock OpenCode", async () => {
    let paths: string[] = []
    const provider = createProvider({
      key: noKey,
      timeoutMs: 1000,
      fetch: async (url) => {
        const path = new URL(url).pathname
        paths.push(path)
        if (path === "/api/v1/searches") return new Response(JSON.stringify([{ id: 5432, name: "Bristol software", product_type: "company" }]), { headers: { "content-type": "application/json" } })
        if (path === "/api/v1/organization/credits") return new Response(JSON.stringify({ credits_remaining: 100 }), { headers: { "content-type": "application/json" } })
        if (path === "/api/v1/companies/resolve") return new Response(JSON.stringify([{ matches: [{ id: COMPANIES.hedgehog.id, name: COMPANIES.hedgehog.organization_name }] }]), { headers: { "content-type": "application/json" } })
        throw new Error(`unexpected ${path}`)
      },
      now: () => FIXED_NOW,
    })
    const handlers = createHandlers({
      manifest,
      version,
      options: { accounts: { work: {} } },
      hostVersion: "2.6.7",
      provider,
      servers: async () => [],
      problems: () => [],
    })
    expect(await handlers["list_saved_searches"]!.run({}, inventedCall("work"))).toMatchObject({ options: [{ id: "5432" }] })
    expect(await handlers["probe"]!.run({ source: "saved" }, inventedCall("work"))).toMatchObject({ owner: OWNER })
    expect(await handlers["search_companies"]!.run({ domains: ["hedgehog.example"] }, inventedCall("work"))).toMatchObject({ resolved: [{ domain: "hedgehog.example" }] })
    expect(paths).toEqual(["/api/v1/searches", "/api/v1/organization/credits", "/api/v1/companies/resolve"])
    expect(await provider.savedSearchPreflight({ source: "saved", scope: { search: SEARCHES.work }, since: "2020-01-01T00:00:00.000Z" }, "work", new AbortController().signal)).toMatchObject({
      kind: "page",
      page: { gap: { reason: "expired" }, cost: { units: [{ per: "company", count: 0 }] } },
    })
  })

  test("a paid call whose post-dispatch outcome is unknown is reported uncertain and does not invite a retry", async () => {
    let attempts = 0
    await expect(
      request(
        { method: "GET", path: `/companies/${COMPANIES.hedgehog.id}`, retry: "never" },
        {
          key: INVENTED_KEY,
          timeoutMs: 1000,
          fetch: async () => {
            attempts += 1
            throw new TypeError("connection reset")
          },
          sleep: async () => {},
          random: () => 0,
        },
      ),
    ).rejects.toThrow(/outcome is uncertain.*do not retry automatically/)
    expect(attempts).toBe(1)
    try {
      await request(
        { method: "GET", path: `/companies/${COMPANIES.hedgehog.id}`, retry: "never" },
        { key: INVENTED_KEY, timeoutMs: 1000, fetch: async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } }), sleep: async () => {}, random: () => 0 },
      )
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderError)
      expect((error as ProviderError).next).toContain("outcome is uncertain")
      expect((error as ProviderError).next).toContain("do not retry automatically")
    }
  })

  test("a paid redirect failure is reported uncertain and never invites a retry", async () => {
    const paid = { method: "GET" as const, path: `/companies/${COMPANIES.hedgehog.id}`, retry: "never" as const }
    const deps = (fetch: (url: string) => Promise<Response>) => ({ key: INVENTED_KEY, timeoutMs: 1000, fetch, sleep: async () => {}, random: () => 0 })
    const expected = {
      code: "UNAVAILABLE",
      next: expect.stringMatching(/outcome is uncertain[\s\S]*do not retry automatically/),
    }
    let calls = 0
    await expect(
      request(paid, deps(async () => {
        calls += 1
        return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/next" } })
      })),
    ).rejects.toMatchObject(expected)
    expect(calls).toBe(1)
    calls = 0
    await expect(
      request(paid, deps(async () => {
        calls += 1
        return new Response(null, { status: 302, headers: { location: "http://app.tryspecter.com/api/v1/elsewhere" } })
      })),
    ).rejects.toMatchObject(expected)
    expect(calls).toBe(1)
    calls = 0
    await expect(
      request(paid, deps(async () => {
        calls += 1
        return new Response(null, { status: 302, headers: { location: `/api/v1/companies/${COMPANIES.hedgehog.id}` } })
      })),
    ).rejects.toMatchObject({ ...expected, what: expect.stringContaining("redirected more than") })
    expect(calls).toBe(6)
  })

  test("a paid body-stream failure is reported uncertain and never retried", async () => {
    let attempts = 0
    const fetch = async () => {
      attempts += 1
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([123]))
            controller.error(new Error("stream reset"))
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    await expect(
      request(
        { method: "GET", path: `/companies/${COMPANIES.hedgehog.id}`, retry: "never" },
        { key: INVENTED_KEY, timeoutMs: 1000, fetch, sleep: async () => {}, random: () => 0 },
      ),
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      what: expect.stringContaining("body could not be read"),
      next: expect.stringMatching(/outcome is uncertain[\s\S]*do not retry automatically/),
    })
    expect(attempts).toBe(1)
  })
})
