import type { AccountStorage } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { describe, expect, test } from "vitest"
import { createDailyCreditBudget, DEFAULT_DAILY_CREDIT_LIMIT, secondsUntilUtcMidnight, utcDayKey } from "../../src/daily-limit.js"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest, version } from "../../src/manifest.js"
import { createProvider } from "../../src/provider/specter.js"
import { inventedCall } from "../support/specter.js"
import { COMPANIES, FIXED_NOW, SEARCHES } from "./helpers.js"

function memoryStorage(): AccountStorage & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get(key) {
      return Object.hasOwn(data, key) ? structuredClone(data[key]) : undefined
    },
    async set(key, value) {
      data[key] = structuredClone(value)
    },
  }
}

describe("specter daily credit budget", () => {
  test("defaults to 150, persists across restart, isolates accounts, and resets at UTC midnight", async () => {
    expect(DEFAULT_DAILY_CREDIT_LIMIT).toBe(150)
    const storage = memoryStorage()
    const day1 = Date.parse("2026-12-28T23:45:00.000Z")
    expect(utcDayKey(day1)).toBe("2026-12-28")
    expect(secondsUntilUtcMidnight(day1)).toBe(900)

    const b1 = createDailyCreditBudget({ storage, limit: 30 })
    const r1 = await b1.tryReserve("work", 25, day1)
    expect(r1).toEqual({ ok: true, day: "2026-12-28", reserved: 25, used: 25, limit: 30, remaining: 5 })
    await b1.reconcile("work", "2026-12-28", 25, 3)
    expect(await b1.used("work", day1)).toBe(3)

    // Simulated restart: fresh instance over same storage.
    const b2 = createDailyCreditBudget({ storage, limit: 30 })
    expect(await b2.used("work", day1)).toBe(3)
    expect(await b2.tryReserve("personal", 25, day1)).toMatchObject({ ok: true, used: 25 })
    expect(await b2.tryReserve("work", 28, day1)).toEqual({ ok: false, used: 3, limit: 30, retryAfterSec: 900 })

    // Roll over to next UTC day: reconcile for old day does not touch new day.
    const day2 = Date.parse("2026-12-29T00:00:05.000Z")
    expect(await b2.tryReserve("work", 10, day2)).toMatchObject({ ok: true, day: "2026-12-29", used: 10 })
    await b2.reconcile("work", "2026-12-28", 25, 0)
    expect(await b2.used("work", day2)).toBe(10)
  })

  test("serializes concurrent reservations and fails closed on storage errors", async () => {
    const storage = memoryStorage()
    const budget = createDailyCreditBudget({ storage, limit: 50 })
    const results = await Promise.all(Array.from({ length: 5 }, () => budget.tryReserve("work", 20, FIXED_NOW)))
    expect(results.filter((r) => r.ok)).toHaveLength(2)
    expect(results.filter((r) => !r.ok)).toHaveLength(3)
    expect(await budget.used("work", FIXED_NOW)).toBe(40)

    const broken: AccountStorage = {
      async get() {
        throw new Error("boom")
      },
      async set() {},
    }
    await expect(createDailyCreditBudget({ storage: broken, limit: 150 }).tryReserve("work", 1, FIXED_NOW)).rejects.toMatchObject({ code: "UNAVAILABLE" })
  })

  test("events_list reserves maxCredits, reconciles actual credits, refuses with RATE_LIMITED before fetch, and retains reservation on post-dispatch error", async () => {
    const storage = memoryStorage()
    const budget = createDailyCreditBudget({ storage, limit: 10 })
    let fetches = 0
    let mode: "one" | "fail" = "one"
    const provider = createProvider({
      key: async () => "invented-team-key-0001",
      timeoutMs: 1000,
      now: () => FIXED_NOW,
      fetch: (async () => {
        fetches += 1
        if (mode === "fail") return new Response(JSON.stringify({ errorCode: "server_error" }), { status: 500, headers: { "content-type": "application/json" } })
        return new Response(JSON.stringify([COMPANIES.hedgehog]), { headers: { "content-type": "application/json", date: new Date(FIXED_NOW).toUTCString() } })
      }) as never,
    })
    const handlers = createHandlers({
      manifest,
      version,
      options: { accounts: { work: {}, personal: {} } },
      hostVersion: "2.6.7",
      provider,
      servers: async () => [],
      problems: () => [],
      dailyBudget: budget,
      now: () => FIXED_NOW,
    })

    // Limit 5 reserves 5, server returns 1 company -> reconciles to 1 credit used.
    await handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: new Date(FIXED_NOW - 86_400_000).toISOString(), limit: 5 }, inventedCall("work"))
    expect(fetches).toBe(1)
    expect(await budget.used("work", FIXED_NOW)).toBe(1)

    // Failing call reserves 5 and retains it (1 + 5 = 6).
    mode = "fail"
    await expect(
      handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: new Date(FIXED_NOW - 86_400_000).toISOString(), limit: 5 }, inventedCall("work")),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" })
    expect(fetches).toBe(2)
    expect(await budget.used("work", FIXED_NOW)).toBe(6)

    // Next limit 5 call needs 5 credits (6 + 5 > 10) -> RATE_LIMITED with retryAfterSec, zero fetch!
    await expect(
      handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: new Date(FIXED_NOW - 86_400_000).toISOString(), limit: 5 }, inventedCall("work")),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSec: secondsUntilUtcMidnight(FIXED_NOW) })
    expect(fetches).toBe(2)
  })
})
