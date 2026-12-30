// Replays fixtures/conformance.json through the plugin's own handlers over the invented Specter: every page, the probe,
// the scope suggest and the status answer must match what was recorded, and the two-account behaviour must hold. The kit's
// `plugin-kit check` checks the same file's shape; this test proves the file is what the code answers.
import { describe, expect, test } from "vitest"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { type Read, listEvents } from "../../src/provider/saved.js"
import { manifest } from "../../src/manifest.js"
import { ACCOUNTS, inventedCall, inventedHandlers, recordedFixture } from "../support/specter.js"
import { FIXED_NOW, KEY_TAG, OWNER, SAVED, SEARCHES, answer } from "../unit/helpers.js"

interface Case {
  readonly name?: string
  readonly input?: Record<string, unknown>
  readonly expect?: string
  readonly refuses?: string
  readonly answer?: unknown
}

const fixture = recordedFixture() as {
  readonly accounts: {
    readonly aliases: readonly string[]
    readonly required: { readonly method: string }
    readonly unknown: { readonly account: string }
    readonly ownerSwap?: { readonly method: string; readonly account: string; readonly previousOwner: string; readonly nextOwner: string; readonly code: string }
    readonly isolation?: { readonly method: string; readonly first: string; readonly second: string; readonly isolated: boolean }
  }
  readonly sources: {
    readonly "specter.saved": { readonly cases: readonly Case[]; readonly probe: { readonly answer: unknown }; readonly suggest: { readonly answer: unknown } }
    readonly "specter.saved-searches": { readonly probe: { readonly answer: unknown }; readonly snapshot: { readonly answer: unknown } }
    readonly "specter.companies": { readonly probe: { readonly answer: unknown }; readonly snapshot: { readonly answer: unknown } }
  }
  readonly events: { readonly status: unknown }
  readonly namespace: string
}

describe("the recorded conformance fixture", () => {
  test("is the installed package's own, and its namespace is the manifest's summary", () => {
    expect(fixture).toMatchObject({ plugin: "@we-the-rebel-alliance/specter-plugin" })
    expect(fixture.namespace).toBe(manifest.plugin.summary)
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
  })

  test("every recorded page or spend refusal is what events_list answers, for its own account", async () => {
    const handlers = inventedHandlers()
    for (const item of fixture.sources["specter.saved"].cases) {
      const input = item.input ?? {}
      const call = inventedCall(typeof input["account"] === "string" ? input["account"] : "default")
      if (item.expect === "expired") {
        const answer = (await handlers["events_list"]!.run(input, call)) as { gap?: { reason: string }; more: boolean; cost?: unknown }
        expect(answer.gap, item.name).toEqual({ reason: "expired", since: "2026-01-01T00:00:00.000Z" })
        expect(answer.more).toBe(true)
        expect(answer.cost).toEqual({ units: [{ per: "company", count: 0 }] })
      } else if (item.refuses !== undefined) {
        await expect(handlers["events_list"]!.run(input, call), item.name).rejects.toMatchObject({ code: item.expect, message: item.refuses })
      } else {
        await expect(handlers["events_list"]!.run(input, call), item.name).resolves.toEqual(item.answer)
      }
    }
  })

  test("a gap page costs nothing and its next billable page runs on stock OpenCode with measured credits", async () => {
    const handlers = inventedHandlers()
    const gap = (await handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: "2020-01-01T00:00:00.000Z" }, inventedCall("work"))) as { cursor: string; gap?: { reason: string } }
    expect(gap.gap).toEqual({ reason: "expired", since: "2020-01-01T00:00:00.000Z" })
    const page = (await handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, cursor: gap.cursor }, inventedCall("work"))) as { cost?: { units?: { per: string; count: number }[] } }
    expect(page.cost?.units?.[0]).toEqual({ per: "company", count: 2 })
  })

  test("the probe and the scope suggest are what the handlers answer, and the owner is unverified rather than a key hash", async () => {
    const handlers = inventedHandlers()
    const probe = fixture.sources["specter.saved"].probe.answer as { readonly owner: unknown }
    expect(probe.owner).toEqual(OWNER)
    expect(await handlers["probe"]!.run({ source: "saved" }, inventedCall("work"))).toEqual(fixture.sources["specter.saved"].probe.answer)
    expect(await handlers["list_saved_searches"]!.run({}, inventedCall("work"))).toEqual(fixture.sources["specter.saved"].suggest.answer)
  })

  test("the snapshot sources and their probes are what the handlers answer", async () => {
    const handlers = inventedHandlers()
    expect(await handlers["saved_searches_snapshot"]!.run({ source: "saved-searches" }, inventedCall("work"))).toEqual(fixture.sources["specter.saved-searches"].snapshot.answer)
    expect(await handlers["companies_snapshot"]!.run({ source: "companies", searchId: SEARCHES.work, limit: 25 }, inventedCall("work"))).toEqual(fixture.sources["specter.companies"].snapshot.answer)
    for (const source of ["saved-searches", "companies"] as const) {
      expect(await handlers["probe"]!.run({ source }, inventedCall("work"))).toEqual(fixture.sources[`specter.${source}`].probe.answer)
    }
  })

  test("two aliases: a missing account is ACCOUNT_REQUIRED, an unknown one ACCOUNT_UNKNOWN, a cursor does not cross", async () => {
    const plan = accountsOf(manifest, { accounts: ACCOUNTS })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.value.accounts.map((account) => account.alias)).toEqual([...fixture.accounts.aliases])
    expect(resolveAccount(plan.value.accounts, {})).toMatchObject({ ok: false, code: "ACCOUNT_REQUIRED" })
    expect(resolveAccount(plan.value.accounts, { account: fixture.accounts.unknown.account })).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })

    const handlers = inventedHandlers()
    const work = (await handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, since: "2020-01-01T00:00:00.000Z" }, inventedCall("work"))) as { cursor: string }
    await expect(handlers["events_list"]!.run({ source: "saved", scope: { search: SEARCHES.work }, cursor: work.cursor }, inventedCall("personal"))).rejects.toMatchObject({ code: "CURSOR_INVALID" })
  })

  test("two companies at one observed timestamp are delivered once each across a page boundary", async () => {
    const read: Read = async (input) => {
      const page = typeof input.query?.["page"] === "number" ? input.query["page"] : 0
      const limit = typeof input.query?.["limit"] === "number" ? input.query["limit"] : 25
      const slice = SAVED[SEARCHES.work].slice(page * limit, page * limit + limit)
      return answer(slice, slice.length)
    }
    const open = async () => ({ read, owner: OWNER, keyTag: KEY_TAG })
    const input = { source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z", limit: 1 }
    const first = await listEvents(input, { open, now: FIXED_NOW, account: "work" })
    expect(first.events.map((event) => event.external_id)).toEqual(["company:hedgehog-co"])
    expect(first.more).toBe(true)
    const second = await listEvents({ ...input, cursor: first.cursor, since: undefined }, { open, now: FIXED_NOW, account: "work" })
    expect(second.events.map((event) => event.external_id)).toEqual(["company:otter-co"])
    // Both reads are observed at the same time: a timestamp-only cursor would skip the second event.
    expect(second.events[0]!.occurred_at).toBe(first.events[0]!.occurred_at)
    const third = await listEvents({ ...input, cursor: second.cursor, since: undefined }, { open, now: FIXED_NOW, account: "work" })
    expect(third.events).toEqual([])
    const delivered = [...first.events, ...second.events].map((event) => event.external_id)
    expect(delivered).toEqual(["company:hedgehog-co", "company:otter-co"])
    expect(new Set(delivered).size).toBe(delivered.length)
  })

  test("the status answer is the handler's", async () => {
    const handlers = inventedHandlers()
    await expect(handlers["status"]!.run({}, inventedCall("work"))).resolves.toEqual(fixture.events.status)
  })

  test("ownerSwap and isolation: swapping the team key refuses the old cursor and aliases stay isolated", async () => {
    expect(fixture.accounts.ownerSwap).toMatchObject({ method: "events_list", account: "work", code: "CURSOR_INVALID" })
    expect(fixture.accounts.isolation).toMatchObject({ method: "events_list", first: "work", second: "personal", isolated: true })

    const read: Read = async (input) => {
      const page = typeof input.query?.["page"] === "number" ? input.query["page"] : 0
      const limit = typeof input.query?.["limit"] === "number" ? input.query["limit"] : 25
      const slice = SAVED[SEARCHES.work].slice(page * limit, page * limit + limit)
      return answer(slice, slice.length)
    }
    const input = { source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00.000Z" }
    const issued = await listEvents(input, { open: async () => ({ read, owner: OWNER, keyTag: KEY_TAG }), now: FIXED_NOW, account: "work" })
    const swappedTag = "fedcba9876543210"
    await expect(
      listEvents({ ...input, cursor: issued.cursor, since: undefined }, { open: async () => ({ read, owner: OWNER, keyTag: swappedTag }), now: FIXED_NOW, account: "work" }),
    ).rejects.toMatchObject({ code: "CURSOR_INVALID" })
    await expect(
      listEvents({ ...input, cursor: issued.cursor, since: undefined }, { open: async () => ({ read, owner: OWNER, keyTag: KEY_TAG }), now: FIXED_NOW, account: "personal" }),
    ).rejects.toMatchObject({ code: "CURSOR_INVALID" })
  })
})
