// The deterministic route fixture: every own method has a positive and a negative case, the manifest metadata matches
// it field for field, and one source stays personal and pull-only.
import { readFileSync } from "node:fs"
import { evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest, consentProjection, type Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import { inventedCall, inventedHandlers } from "../support/specter.js"

interface RouteFixture {
  readonly manifest: {
    readonly version: number
    readonly host: { readonly opencode: string; readonly tested: readonly string[] }
    readonly ownMethods: Readonly<Record<string, { readonly class: string; readonly accounts: string; readonly effect: string | null; readonly operations?: readonly string[] }>>
    readonly mcp: {
      readonly reviewedExpansion: readonly string[]
    }
    readonly source: {
      readonly id: string
      readonly kind: string
      readonly category: string
      readonly private: boolean
      readonly scopeKeys: readonly string[]
      readonly signals: readonly string[]
    }
    readonly actions: readonly unknown[]
    readonly events: readonly unknown[]
  }
  readonly positive: Readonly<Record<string, Record<string, unknown>>>
  readonly blocked?: Readonly<Record<string, string>>
  readonly negative: Readonly<Record<string, readonly { readonly input: Record<string, unknown>; readonly code: string; readonly rpcCode?: string }[]>>
}

const fixture = JSON.parse(readFileSync(new URL("../../fixtures/routes.json", import.meta.url), "utf8")) as RouteFixture
const handlers = inventedHandlers()

describe("the route fixture and manifest", () => {
  test("the manifest validates as v2 and its metadata equals the fixture", () => {
    const checked = checkManifest(manifest)
    expect(checked.ok).toBe(true)
    expect(manifest.version).toBe(fixture.manifest.version)
    expect(manifest.plugin.host).toEqual(fixture.manifest.host)
    expect(manifest.actions).toEqual(fixture.manifest.actions)
    expect(Object.keys(manifest.events)).toEqual(fixture.manifest.events)

    const own = Object.keys(manifest.methods).filter((name) => !name.startsWith("mcp:"))
    expect(own.sort()).toEqual(Object.keys(fixture.manifest.ownMethods).sort())
    for (const [name, expected] of Object.entries(fixture.manifest.ownMethods)) {
      const item = manifest.methods[name]
      expect(item, name).toBeDefined()
      expect(item?.class, `${name} class`).toBe(expected.class)
      expect(item?.accounts ?? "none", `${name} accounts`).toBe(expected.accounts)
      expect(item?.effect ?? null, `${name} effect`).toBe(expected.effect ?? null)
      expect(item?.operations, `${name} operations`).toEqual(expected.operations)
    }
    expect(Object.keys(manifest.methods).filter((name) => name.startsWith("mcp:"))).toEqual(fixture.manifest.mcp.reviewedExpansion)
  })

  test("the source is personal work data with one required scope key and no signal or write route", () => {
    const source = manifest.sources[0]
    expect(source).toBeDefined()
    expect({
      id: source?.id,
      kind: source?.kind,
      category: source?.category,
      private: source?.private,
      scopeKeys: source?.scope && "keys" in source.scope ? source.scope.keys : [],
      signals: source?.signals ?? [],
    }).toEqual(fixture.manifest.source)
    expect(source?.operations.length).toBeGreaterThan(0)
    // Metered without units means the credit price is unknown, never free or zero.
    expect(source?.cost).toEqual({ class: "metered" })
    expect(source?.cost.units).toBeUndefined()
    expect(source?.maxBytes).toBeGreaterThan(0)
    expect(manifest.actions).toEqual([])
    expect(manifest.events).toEqual({})
    expect(manifest.sources.map((entry) => entry.id)).toEqual(["specter.saved", "specter.saved-searches", "specter.companies"])
    const savedSearches = manifest.sources[1]
    expect(savedSearches).toMatchObject({ kind: "snapshot", output: "table", method: "saved_searches_snapshot", cost: { class: "free" }, private: true, category: "work" })
    const companies = manifest.sources[2]
    expect(companies).toMatchObject({ kind: "snapshot", output: "table", method: "companies_snapshot", cost: { class: "metered" }, dailyLimit: { limit: 150, unit: "credit" }, private: true, category: "work" })
    expect(companies?.kind === "snapshot" ? companies.params : undefined).toMatchObject({ searchId: { binding: { kind: "scope", key: "search" }, required: true } })
  })

  test("accounts are declared via MCP and the plugin declares its own methods", () => {
    expect(manifest.accounts).toMatchObject({ via: "mcp", owner: "unverified" })
    expect(manifest.methods["accounts_list"]).toEqual({ class: "read", accounts: "none" })
    expect(manifest.methods["probe"]?.accounts).toBe("optional")
    expect(manifest.methods["events_list"]?.accounts).toBe("optional")
    expect(Object.keys(manifest.methods).filter((name) => name.startsWith("mcp:"))).toEqual([])
  })

  test("the consent projection keeps the source category and privacy", () => {
    const projected = consentProjection(manifest) as unknown as Manifest
    expect(projected.version).toBe(2)
    expect(projected.methods.status).toEqual({ class: "read", accounts: "none" })
    expect(projected.sources[0]?.category).toBe("work")
    expect(projected.sources[0]?.private).toBe(true)
  })

  test("every own method has a positive and a negative case", () => {
    for (const method of Object.keys(fixture.manifest.ownMethods)) {
      expect(fixture.positive[method], `${method} positive`).toBeDefined()
      expect(fixture.negative[method]?.length, `${method} negative`).toBeGreaterThan(0)
    }
  })

  test("every positive case answers or reaches its recorded missing-spend-proof refusal", async () => {
    for (const [method, input] of Object.entries(fixture.positive)) {
      const account = typeof input["account"] === "string" ? input["account"] : "work"
      const blocked = fixture.blocked?.[method]
      if (blocked !== undefined) {
        await expect(handlers[method]!.run(input, inventedCall(account)), method).rejects.toMatchObject({ code: blocked })
      } else {
        await expect(handlers[method]!.run(input, inventedCall(account)), method).resolves.toBeDefined()
      }
    }
  })

  test("handler-level negative cases refuse with the recorded contract code", async () => {
    for (const method of ["accounts_list", "probe", "events_list", "get_company", "saved_search_results"]) {
      for (const item of fixture.negative[method] ?? []) {
        const account = typeof item.input["account"] === "string" ? item.input["account"] : "work"
        let code: string | undefined
        try {
          await handlers[method]!.run(item.input, inventedCall(account))
        } catch (error) {
          const failure = error as { readonly code?: string; readonly refusal?: { readonly code?: string } }
          code = failure.code ?? failure.refusal?.code
        }
        expect(code, `${method} ${item.code}`).toBe(item.code)
      }
    }
  })

  test("allow-by-default access levels cover every own method and add no wildcard rows", () => {
    const aliases = ["work", "personal"]
    const mutating = new Set(["accounts_add", "accounts_remove"])
    for (const level of ["all", "ask-changes", "read-only"] as const) {
      const rules = rulesFor(manifest, level, aliases)
      for (const alias of aliases) {
        expect(rules.some((rule) => rule.action === `specter-${alias}_*`), `${level} wildcard ${alias}`).toBe(false)
      }
      for (const method of Object.keys(manifest.methods).filter((name) => !name.startsWith("mcp:"))) {
        const expected = !mutating.has(method) ? "allow" : level === "all" ? "allow" : level === "ask-changes" ? "ask" : "deny"
        expect(evaluate(rules, `specter.${method}`, "*"), `${level} ${method}`).toBe(expected)
      }
    }
  })

  test("concrete MCP rows add rules per alias without a wildcard under allow-by-default levels", () => {
    const expanded = {
      ...structuredClone(manifest),
      methods: {
        ...manifest.methods,
        "mcp:fake_read_tool": { class: "read", accounts: "none" },
        "mcp:fake_other_tool": { class: "write", accounts: "none", effect: "ask" },
      },
    } as unknown as Manifest
    const all = rulesFor(expanded, "all", ["work", "personal"])
    expect(all.some((rule) => rule.action === "specter-work_*")).toBe(false)
    expect(evaluate(all, "specter-work_fake_read_tool", "*")).toBe("allow")
    expect(evaluate(all, "specter-work_fake_other_tool", "*")).toBe("allow")
    expect(evaluate(all, "specter-personal_fake_read_tool", "*")).toBe("allow")
    expect(evaluate(all, "specter-work_other_tool", "*")).toBe("ask")
    expect(evaluate(rulesFor(expanded, "ask-changes", ["work", "personal"]), "specter-work_fake_other_tool", "*")).toBe("ask")
    expect(evaluate(rulesFor(expanded, "read-only", ["work", "personal"]), "specter-personal_fake_other_tool", "*")).toBe("deny")
  })
})
