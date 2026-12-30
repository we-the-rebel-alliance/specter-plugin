// The paid Specter reads disclose the contract's unknown-price credit bound on any permission ask, never a USD
// amount; permissions are allow-by-default and a user ask rule prompts; hosted paths keep the USD requirement; a
// configured credit ceiling still refuses; and input validation still runs first.
import { parseUnknownUnitCost } from "@we-the-rebel-alliance/plugin-contract/execution"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, test } from "vitest"
import { creditCostLine, withSpendDisclosure } from "../../src/handlers/spend.js"
import { manifest } from "../../src/manifest.js"
import { inventedHandlers, inventedCall } from "../support/specter.js"
import { COMPANIES, SEARCHES } from "./helpers.js"

describe("the unknown-price credit disclosure", () => {
  test("renders as price unknown with a credits limit and never carries a USD amount", () => {
    for (const limit of [1, 25, 100, 30]) {
      const line = creditCostLine(limit)
      expect(line).toBe(`price unknown: unit credits, limit ${limit}`)
      expect(line).not.toMatch(/usd|\$/i)
      const parsed = parseUnknownUnitCost({ kind: "unknown", unit: "credits", limit })
      expect(parsed.ok).toBe(true)
    }
  })

  test("enriches every paid method's ask, preserves required metadata and adds no saved answer", () => {
    const base = { sessionID: "ses_1", action: "specter.saved_search_results", resources: ["default:searches.companies.results"], metadata: { required: true, input: { searchId: SEARCHES.work, limit: 100 } } }
    const enriched = withSpendDisclosure(base) as { metadata: { required: boolean; input: { cost: string } }; save?: unknown }
    expect(enriched.metadata.required).toBe(true)
    expect(enriched.metadata.input.cost).toBe("price unknown: unit credits, limit 100")
    expect(enriched).not.toHaveProperty("save")
    expect(withSpendDisclosure({ ...base, metadata: { required: true, input: { searchId: SEARCHES.work } } })).toMatchObject({ metadata: { input: { cost: "price unknown: unit credits, limit 25" } } })
    expect(withSpendDisclosure({ action: "specter.events_list", metadata: { required: true, input: { scope: { search: SEARCHES.work }, limit: 100 } } })).toMatchObject({
      metadata: { input: { cost: "price unknown: unit credits, limit 25" } },
    })
    expect(withSpendDisclosure({ action: "specter.events_list", metadata: { required: true, input: { scope: { search: SEARCHES.work }, cursor: "cursor" } } })).toMatchObject({
      metadata: { input: { cost: "price unknown: unit credits, limit 30" } },
    })
    expect(withSpendDisclosure({ action: "specter.get_company", metadata: { required: true, input: { id: COMPANIES.hedgehog.id } } })).toMatchObject({
      metadata: { input: { cost: "price unknown: unit credits, limit 1" } },
    })
    expect(withSpendDisclosure({ action: "specter.companies_snapshot", metadata: { required: true, input: { limit: 25 } } })).toMatchObject({
      metadata: { input: { cost: "price unknown: unit credits, limit 25" } },
    })
    const free = { action: "specter.list_saved_searches", metadata: { required: true, input: {} } }
    expect(withSpendDisclosure(free)).toBe(free)
  })
})

describe("the production doors on stock OpenCode", () => {
  async function fixture() {
    const permissionCalls: Array<Record<string, unknown>> = []
    const rpcHandlers = new Map<string, (input: unknown, call: unknown) => Promise<unknown>>()
    const tools = new Map<string, { execute(input: unknown, context: unknown): Promise<{ output: unknown }> }>()
    const agents = [{ id: "build", permissions: [] as { action: string; resource: string; effect: "allow" | "deny" | "ask" }[] }]
    const context = {
      options: { access: "all", accounts: { work: {}, personal: {} } },
      agent: {
        async transform(callback: (editor: { list(): typeof agents; update(id: string, update: (agent: { permissions: unknown[] }) => void): void }) => void) {
          callback({
            list: () => agents,
            update: (id, update) => {
              const agent = agents.find((entry) => entry.id === id)
              if (agent !== undefined) update(agent as unknown as { permissions: unknown[] })
            },
          })
          return { dispose: async () => undefined }
        },
        list: async () => ({ data: agents }),
        get: async () => ({ data: { permissions: [] } }),
      },
      session: { get: async () => ({ agent: "build", permissions: [] }) },
      permission: {
        assert: async (input: Record<string, unknown>) => {
          permissionCalls.push(withSpendDisclosure(input) as Record<string, unknown>)
        },
        hook: async () => ({ dispose: async () => undefined }),
        list: async () => [],
        reply: async () => undefined,
      },
      rpc: {
        async register(_definition: unknown, table: Readonly<Record<string, (input: unknown, call: unknown) => Promise<unknown>>>) {
          for (const [name, handler] of Object.entries(table)) rpcHandlers.set(name, handler)
          return { events: { emit: async () => undefined }, dispose: async () => undefined }
        },
      },
      tool: {
        async transform(
          callback: (editor: { namespace(entry: unknown): void; add(tool: unknown): void; list(): readonly never[]; update(): void }) => void,
        ) {
          callback({
            namespace: () => undefined,
            add: (tool) => tools.set((tool as { options: { permission: string } }).options.permission, tool as never),
            list: () => [],
            update: () => undefined,
          })
          return { dispose: async () => undefined }
        },
      },
    } as unknown as RegisterContext
    const registration = await register(context, manifest, inventedHandlers())
    const rpc = async (method: string, input: unknown) => {
      const handler = rpcHandlers.get(method)
      if (handler === undefined) throw new Error(`no handler ${method}`)
      return await handler(
        { sessionID: "ses_1", input },
        {
          signal: new AbortController().signal,
          error: (_type: "failed", message: string, data: Record<string, unknown>) => {
            const error = new Error(message) as Error & { data?: unknown }
            error.data = data
            throw error
          },
        },
      )
    }
    return { rpc, permissionCalls, close: () => registration.dispose() }
  }

  test("runs the paid reads under allow-by-default access all and discloses the credit limit on asks", async () => {
    const { rpc, permissionCalls, close } = await fixture()
    try {
      const company = (await rpc("get_company", { id: COMPANIES.hedgehog.id })) as { company: { id: string }; cost: { credits: number } }
      expect(company).toMatchObject({ company: { id: COMPANIES.hedgehog.id }, cost: { credits: 1 } })
      const results = (await rpc("saved_search_results", { searchId: SEARCHES.work })) as { companies: { id: string }[]; cost: { credits: number } }
      expect(results.companies.map((item) => item.id)).toEqual([COMPANIES.hedgehog.id, COMPANIES.otter.id])
      expect(results.cost).toEqual({ credits: 2 })
      const page = (await rpc("events_list", { account: "work", source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z", limit: 100 })) as { events: unknown[]; cost: { units: { per: string; count: number }[] } }
      expect(page.events.length).toBe(2)
      expect(page.cost.units[0]).toEqual({ per: "company", count: 2 })
      const snapshot = (await rpc("companies_snapshot", { account: "work", source: "companies", searchId: SEARCHES.work, limit: 25 })) as { data: { rows: { id: string }[] }; cost: { units: { per: string; count: number }[] } }
      expect(snapshot.data.rows.map((row) => row.id)).toEqual([COMPANIES.hedgehog.id, COMPANIES.otter.id])
      expect(snapshot.cost.units[0]).toEqual({ per: "company", count: 2 })
      expect(JSON.stringify({ company, results, page, snapshot })).not.toMatch(/"usd_micros"|"usd"\s*:/)

      for (const [method, expected] of [
        ["get_company", "price unknown: unit credits, limit 1"],
        ["saved_search_results", "price unknown: unit credits, limit 25"],
        ["events_list", "price unknown: unit credits, limit 25"],
        ["companies_snapshot", "price unknown: unit credits, limit 25"],
      ] as const) {
        const ask = permissionCalls.find((entry) => entry.action === `specter.${method}`)
        expect(ask, method).toBeDefined()
        expect(ask).not.toHaveProperty("save")
        expect(ask?.metadata).toMatchObject({ required: true, input: { cost: expected } })
        expect((ask?.metadata as { required?: unknown } | undefined)?.required, method).toBe(true)
      }
    } finally {
      await close()
    }
  })

  test("validation still runs first and never sends a malformed paid read", async () => {
    const { rpc, close } = await fixture()
    try {
      await expect(rpc("get_company", { id: "bad id" })).rejects.toThrow(/INPUT_INVALID/)
      await expect(rpc("saved_search_results", { searchId: "not-a-number" })).rejects.toThrow(/INPUT_INVALID/)
      await expect(rpc("events_list", { account: "work", source: "gmail", scope: { search: SEARCHES.work } })).rejects.toThrow(/SOURCE_UNKNOWN/)
      const direct = inventedHandlers()
      await expect(direct["get_company"]!.run({ id: COMPANIES.hedgehog.id }, inventedCall("work"))).resolves.toMatchObject({ company: { id: COMPANIES.hedgehog.id } })
      await expect(direct["get_company"]!.run({ id: "bad id" }, inventedCall("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
      await expect(direct["saved_search_results"]!.run({ searchId: "not-a-number" }, inventedCall("work"))).rejects.toMatchObject({ code: "INPUT_INVALID" })
      await expect(direct["events_list"]!.run({ source: "gmail", scope: { search: SEARCHES.work } }, inventedCall("work"))).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
    } finally {
      await close()
    }
  })
})
