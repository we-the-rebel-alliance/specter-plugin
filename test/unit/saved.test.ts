import { describe, expect, test } from "vitest"
import { ProviderError } from "../../src/provider/errors.js"
import { MAX_CURSOR_LENGTH } from "@we-the-rebel-alliance/plugin-contract/cursor"
import type { RestInput } from "../../src/provider/request.js"
import { type Read, cursorAt, hashOf, listEvents, maxCursorLength } from "../../src/provider/saved.js"
import { FIXED_NOW, KEY_TAG, OWNER, SAVED, SEARCHES, answer, savedRead } from "./helpers.js"

const owner = OWNER
const otherTag = "0123456789abcdef"
const open = (read: Read, tag = KEY_TAG) => async () => ({ read, owner, keyTag: tag })

/** A read whose page `page` holds `limit` companies, as Specter's paging does. */
function paged(companies: readonly unknown[], onRead?: (path: string) => void): Read {
  return async (input) => {
    onRead?.(input.path)
    const page = typeof input.query?.["page"] === "number" ? input.query["page"] : 0
    const limit = typeof input.query?.["limit"] === "number" ? input.query["limit"] : 25
    const slice = companies.slice(page * limit, page * limit + limit)
    return answer(slice, slice.length)
  }
}

const firstInput = { source: "saved", scope: { search: SEARCHES.work }, since: "2026-11-19T09:00:00Z", limit: 100 }

describe("the saved-search feed", () => {
  test("answers a page of contract events under the internal default account, with bounded credits and a key-bound cursor", async () => {
    const page = await listEvents(firstInput, { open: open(savedRead()), now: FIXED_NOW, account: "default" })
    expect(page.account).toBe("default")
    expect(page.source).toBe("saved")
    expect(page.owner).toEqual(owner)
    expect(page.owner.verified).toBe(false)
    expect(page.events.map((event) => event.external_id)).toEqual(["company:hedgehog-co", "company:otter-co"])
    expect(page.events[0]).toMatchObject({ kind: "x-specter/company", occurred_at: "2026-11-20T09:00:00.000Z", title: "Hedgehog Labs", text: "", url: null, account: "default" })
    expect(page.cost).toEqual({ units: [{ per: "company", count: 2 }] })
    expect(page.more).toBe(false)
    expect(page.trust).toBe("untrusted")
    expect(page.plugin).toBe("@we-the-rebel-alliance/specter-plugin")
    expect(page.scope).toEqual({ search: SEARCHES.work })
    expect(page.cursor).toEqual(expect.any(String))
  })

  test("a cursor belongs to its team key and saved search, never another key or search", async () => {
    const page = await listEvents(firstInput, { open: open(savedRead()), now: FIXED_NOW, account: "default" })
    await expect(listEvents({ ...firstInput, cursor: page.cursor, since: undefined }, { open: open(savedRead(), otherTag), now: FIXED_NOW, account: "default" })).rejects.toMatchObject({
      code: "CURSOR_INVALID",
    })
    await expect(
      listEvents({ ...firstInput, scope: { search: SEARCHES.personal }, cursor: page.cursor, since: undefined }, { open: open(savedRead()), now: FIXED_NOW, account: "default" }),
    ).rejects.toMatchObject({ code: "CURSOR_INVALID" })
    await expect(listEvents({ ...firstInput, cursor: page.cursor, since: undefined }, { open: open(savedRead()), now: FIXED_NOW, account: "default" })).resolves.toMatchObject({ account: "default" })
  })

  test("pages by the caller's limit without listing a company twice", async () => {
    const read = paged(SAVED[SEARCHES.work])
    const first = await listEvents({ ...firstInput, limit: 1 }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(first.events.map((event) => event.external_id)).toEqual(["company:hedgehog-co"])
    expect(first.more).toBe(true)
    expect(first.cost).toEqual({ units: [{ per: "company", count: 1 }] })
    const second = await listEvents({ ...firstInput, limit: 1, cursor: first.cursor, since: undefined }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(second.events.map((event) => event.external_id)).toEqual(["company:otter-co"])
    expect(second.more).toBe(true)
    expect(second.cost).toEqual({ units: [{ per: "company", count: 2 }] })
    const third = await listEvents({ ...firstInput, cursor: second.cursor, since: undefined }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(third.events).toEqual([])
    expect(third.more).toBe(false)
    // The poll still reads the overlap, so it can cost credits without listing anything.
    expect(third.cost).toEqual({ units: [{ per: "company", count: 2 }] })
  })

  test("credits per call are bounded at 30: at most 25 page records plus up to 5 overlap records", async () => {
    const companies = Array.from({ length: 60 }, (_, index) => ({ id: `company-${index}`, organization_name: `Company ${index}` }))
    const read = paged(companies)
    const first = await listEvents({ ...firstInput, limit: 100 }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(first.events).toHaveLength(25)
    expect(first.cost).toEqual({ units: [{ per: "company", count: 25 }] })
    expect(first.more).toBe(true)
    const second = await listEvents({ ...firstInput, limit: 100, cursor: first.cursor, since: undefined }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(second.events).toHaveLength(25)
    expect(second.cost?.units?.[0]?.count).toBeLessThanOrEqual(30)
    expect(second.cost).toEqual({ units: [{ per: "company", count: 30 }] })
  })

  test("a since filter is carried in the cursor, never replaced by the default window", async () => {
    const calls: RestInput[] = []
    const read = savedRead((input) => calls.push(input))
    const since = "2026-11-19T09:00:00Z"
    const first = await listEvents({ source: "saved", scope: { search: SEARCHES.work }, since, limit: 1 }, { open: open(read), now: FIXED_NOW, account: "default" })
    const second = await listEvents({ source: "saved", scope: { search: SEARCHES.work }, cursor: first.cursor, limit: 1 }, { open: open(read), now: FIXED_NOW, account: "default" })
    const third = await listEvents({ source: "saved", scope: { search: SEARCHES.work }, cursor: second.cursor, limit: 1 }, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(first.events.map((event) => event.external_id)).toEqual(["company:hedgehog-co"])
    expect(second.events.map((event) => event.external_id)).toEqual(["company:otter-co"])
    expect(third.events).toEqual([])
    // Every vendor read names the first call's since, not a fresh 24-hour default: the filter lives in the cursor.
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(calls.map((call) => call.query?.["new_results_after"]).every((cutoff) => cutoff === "2026-11-19T09:00:00.000Z")).toBe(true)
  })

  test("a watermark older than Specter's 60 days answers one gap, without a read", async () => {
    let reads = 0
    const old = cursorAt("default", SEARCHES.work, "2026-01-01T00:00:00.000Z", KEY_TAG)
    const page = await listEvents({ ...firstInput, cursor: old, since: undefined }, { open: open(paged(SAVED[SEARCHES.work], () => reads++)), now: FIXED_NOW, account: "default" })
    expect(reads).toBe(0)
    expect(page.events).toEqual([])
    expect(page.more).toBe(true)
    expect(page.gap).toEqual({ reason: "expired", since: "2026-01-01T00:00:00.000Z" })
    // The page it answers carries a fresh key-bound watermark: reading on lists what Specter still holds, and no second gap.
    const next = await listEvents({ ...firstInput, cursor: page.cursor, since: undefined }, { open: open(paged(SAVED[SEARCHES.work])), now: FIXED_NOW, account: "default" })
    expect(next.gap).toBeUndefined()
    expect(next.events.map((event) => event.external_id)).toEqual(["company:hedgehog-co", "company:otter-co"])
  })

  test("a cursor that is not this source's is CURSOR_INVALID, never a silent restart", async () => {
    await expect(listEvents({ ...firstInput, cursor: "not-a-cursor", since: undefined }, { open: open(savedRead()), now: FIXED_NOW, account: "default" })).rejects.toMatchObject({ code: "CURSOR_INVALID" })
  })

  test("a source the plugin does not have is SOURCE_UNKNOWN, and a missing, empty or non-canonical search is INPUT_INVALID", async () => {
    await expect(listEvents({ ...firstInput, source: "gmail" }, { open: open(savedRead()), now: FIXED_NOW, account: "default" })).rejects.toMatchObject({ code: "SOURCE_UNKNOWN" })
    for (const scope of [
      {},
      { search: "" },
      { search: [] },
      { search: ["5432"] },
      { search: "not-a-search" },
      { search: "05432" },
      { search: "9007199254740992" },
      { search: "99999999999999999999" },
      { other: "5432" },
    ]) {
      await expect(listEvents({ source: "saved", scope }, { open: open(savedRead()), now: FIXED_NOW, account: "default" }), JSON.stringify(scope)).rejects.toMatchObject({
        code: "INPUT_INVALID",
      })
    }
    // The largest canonical safe integer is accepted by the same grammar list_saved_searches suggests.
    const max = await listEvents({ source: "saved", scope: { search: "9007199254740991" }, since: "2026-11-19T09:00:00Z" }, { open: open(savedRead()), now: FIXED_NOW, account: "default" })
    expect(max.scope).toEqual({ search: "9007199254740991" })
  })

  test("a read without scope answers an empty, uncharged page and makes no provider read", async () => {
    let reads = 0
    const page = await listEvents({ source: "saved", since: "2020-01-01T00:00:00.000Z" }, { open: open(paged([], () => reads++)), now: FIXED_NOW, account: "work" })
    expect(page.events).toEqual([])
    expect(page.more).toBe(false)
    expect(page.cost).toEqual({ units: [{ per: "company", count: 0 }] })
    expect(page.cursor).toEqual(expect.any(String))
    expect(page.scope).toBeUndefined()
    expect(reads).toBe(0)
    const continued = await listEvents({ source: "saved", cursor: page.cursor }, { open: open(paged([], () => reads++)), now: FIXED_NOW, account: "work" })
    expect(continued.events).toEqual([])
    expect(reads).toBe(0)
    await expect(listEvents({ source: "saved", scope: { search: SEARCHES.work }, cursor: page.cursor }, { open: open(savedRead()), now: FIXED_NOW, account: "work" })).rejects.toMatchObject({ code: "CURSOR_INVALID" })
  })

  test("a provider failure is the contract's refusal", async () => {
    const read: Read = async () => ({ ok: false, status: 401, truncated: false, error: { errorCode: "API_KEY_NOT_VALID" }, attempts: 1, trust: { specterContent: "untrusted" } })
    await expect(listEvents(firstInput, { open: open(read), now: FIXED_NOW, account: "default" })).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
  })

  test("a cut answer fails the page as uncertain without advising another paid call", async () => {
    const read: Read = async () => ({ ...answer(SAVED[SEARCHES.work], 2), truncated: true })
    const error = await listEvents(firstInput, { open: open(read), now: FIXED_NOW, account: "default" }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ProviderError)
    expect((error as ProviderError).code).toBe("UNAVAILABLE")
    expect((error as ProviderError).next).toContain("outcome is uncertain")
    expect((error as ProviderError).next).toContain("do not retry automatically")
    expect((error as ProviderError).next).not.toMatch(/events_list again|same cursor/)
  })

  test("the cursor stays inside the contract's 1,024 characters", () => {
    expect(maxCursorLength("default", SEARCHES.work)).toBeLessThanOrEqual(MAX_CURSOR_LENGTH)
    expect(maxCursorLength("default", "9007199254740991")).toBeLessThanOrEqual(MAX_CURSOR_LENGTH)
  })

  test("a company name that carries a secret is refused before it reaches the page", async () => {
    const secret = ["sk-proj-", "AbCdEfGhIjKl", "MnOpQrStUvWx", "Yz123456"].join("")
    const read: Read = async () => answer([{ ...SAVED[SEARCHES.work][0], organization_name: secret }], 1)
    const page = await listEvents(firstInput, { open: open(read), now: FIXED_NOW, account: "default" })
    expect(page.events).toEqual([])
    expect(page.refused).toEqual([{ external_id: "company:hedgehog-co", reason: "secret", detail: "holds a secret (api key)" }])
    expect(JSON.stringify(page)).not.toContain(secret)
  })

  test("a company id's hash is 40 bits of its SHA-256, never the id", () => {
    expect(hashOf("hedgehog-co")).toMatch(/^[0-9a-f]{10}$/)
    expect(hashOf("hedgehog-co")).not.toContain("hedgehog")
    expect(hashOf("hedgehog-co")).toBe(hashOf("hedgehog-co"))
    expect(hashOf("hedgehog-co")).not.toBe(hashOf("otter-co"))
  })

  test("a refusal keeps the contract's one sentence", () => {
    expect(new ProviderError({ code: "CURSOR_INVALID", what: "The cursor is foreign", next: "Read again." }).message).toBe("CURSOR_INVALID: The cursor is foreign. Next step: Read again.")
  })
})
