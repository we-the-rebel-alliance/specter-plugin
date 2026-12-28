/**
 * Persisted UTC-day credit budget for Specter's metered saved-search feed (`specter.saved`).
 *
 * Counts are keyed per account alias and UTC day (`YYYY-MM-DD`). Each billable `events_list` page atomically reserves
 * its worst-case `maxCredits` bound in `storage` before calling Specter, serialized across concurrent callers so
 * simultaneous reads cannot exceed the limit, and survives OpenCode restarts. When the page returns, unused credits
 * (`reserved - actual`) are reconciled back into that same UTC day; if the call fails after dispatch with an uncertain
 * outcome, the reservation stays spent. Storage read/write failures fail closed (`UNAVAILABLE`).
 */
import type { AccountStorage } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { refuse } from "./provider/errors.js"

/** Default maximum Specter credits per account alias and UTC day for `specter.saved`. */
export const DEFAULT_DAILY_CREDIT_LIMIT = 150

/** Upper bound accepted for `options.dailyCreditLimit`. */
export const MAX_DAILY_CREDIT_LIMIT = 1_000_000

const STORAGE_KEY = "specter:daily-credits:v1"

const isSafeAlias = (alias: string): boolean => alias !== "__proto__" && alias !== "constructor" && alias !== "prototype"

/** UTC calendar date key (`YYYY-MM-DD`) for `nowMs`. */
export function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

/** Whole seconds from `nowMs` until the next `00:00:00Z` UTC boundary (minimum `1`). */
export function secondsUntilUtcMidnight(nowMs: number): number {
  const date = new Date(nowMs)
  const nextMidnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000))
}

interface StoredBucket {
  readonly day: string
  readonly used: number
}

function readBuckets(raw: unknown): Record<string, StoredBucket> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {}
  const out: Record<string, StoredBucket> = {}
  for (const [alias, value] of Object.entries(raw)) {
    if (!isSafeAlias(alias)) continue
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue
    const rec = value as { readonly day?: unknown; readonly used?: unknown }
    if (typeof rec.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rec.day)) continue
    if (typeof rec.used !== "number" || !Number.isSafeInteger(rec.used) || rec.used < 0) continue
    out[alias] = { day: rec.day, used: rec.used }
  }
  return out
}

type CreditReserveResult =
  | { readonly ok: true; readonly day: string; readonly reserved: number; readonly used: number; readonly limit: number; readonly remaining: number }
  | { readonly ok: false; readonly used: number; readonly limit: number; readonly retryAfterSec: number }

/** Per-account UTC-day credit budget. */
export interface DailyCreditBudget {
  readonly limit: number
  /** Atomically reserve `credits` for `alias` on `nowMs`'s UTC day before dispatching a billable request. */
  tryReserve(alias: string, credits: number, nowMs: number): Promise<CreditReserveResult>
  /** Reconcile a prior reservation on `day` to the actual credits charged (no-op if the bucket rolled to a newer day). */
  reconcile(alias: string, day: string, reserved: number, actual: number): Promise<void>
  /** Read current usage for `alias` on `nowMs`'s UTC day (never mutates storage). */
  used(alias: string, nowMs: number): Promise<number>
}

/** Refuse a call with `RATE_LIMITED` and `retryAfterSec` to UTC midnight. */
export function refuseDailyCreditLimit(credits: number, used: number, limit: number, retryAfterSec: number): never {
  refuse(
    "RATE_LIMITED",
    `This Specter read can spend up to ${credits} credit${credits === 1 ? "" : "s"}, which exceeds the remaining daily limit (${used}/${limit} used today UTC)`,
    `Wait ${retryAfterSec} second${retryAfterSec === 1 ? "" : "s"} until 00:00 UTC for the daily limit to reset, lower the page limit, or raise options.dailyCreditLimit.`,
    { retryAfterSec },
  )
}

function unavailable(detail: string): never {
  refuse(
    "UNAVAILABLE",
    `The daily Specter credit counter could not be ${detail}`,
    "Check OpenCode plugin storage and try again; credit-spending reads fail closed while the counter is unavailable.",
  )
}

/** Create a persisted daily credit budget backed by `storage`, or an in-memory budget when `storage` is omitted in tests. */
export function createDailyCreditBudget(options: { readonly storage?: AccountStorage | undefined; readonly limit?: number | undefined } = {}): DailyCreditBudget {
  const limit = options.limit ?? DEFAULT_DAILY_CREDIT_LIMIT
  const storage = options.storage
  const memory = new Map<string, StoredBucket>()
  let queue: Promise<void> = Promise.resolve()

  const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const readAll = async (): Promise<Record<string, StoredBucket>> => {
    if (storage === undefined) return Object.fromEntries(memory.entries())
    try {
      return readBuckets(await storage.get(STORAGE_KEY))
    } catch {
      unavailable("read")
    }
  }

  const writeAll = async (map: Record<string, StoredBucket>, alias: string, bucket: StoredBucket): Promise<void> => {
    if (storage === undefined) {
      memory.set(alias, bucket)
      return
    }
    try {
      map[alias] = bucket
      await storage.set(STORAGE_KEY, map)
    } catch {
      unavailable("saved")
    }
  }

  return {
    limit,
    tryReserve(alias, credits, nowMs) {
      if (!isSafeAlias(alias)) return Promise.reject(new Error("UNAVAILABLE: invalid account alias for daily credit counter."))
      return serialize(async () => {
        const day = utcDayKey(nowMs)
        const map = await readAll()
        const existing = Object.hasOwn(map, alias) ? map[alias] : undefined
        const current = existing !== undefined && existing.day === day ? existing.used : 0
        if (current + credits > limit) {
          return { ok: false as const, used: current, limit, retryAfterSec: secondsUntilUtcMidnight(nowMs) }
        }
        const next = current + credits
        await writeAll(map, alias, { day, used: next })
        return { ok: true as const, day, reserved: credits, used: next, limit, remaining: Math.max(0, limit - next) }
      })
    },
    reconcile(alias, day, reserved, actual) {
      if (!isSafeAlias(alias)) return Promise.resolve()
      const cleanActual = Number.isSafeInteger(actual) && actual >= 0 ? actual : reserved
      return serialize(async () => {
        const map = await readAll().catch(() => undefined)
        if (map === undefined) return
        const existing = Object.hasOwn(map, alias) ? map[alias] : undefined
        if (existing === undefined || existing.day !== day) return
        const adjusted = Math.max(0, existing.used - reserved + cleanActual)
        if (adjusted === existing.used) return
        await writeAll(map, alias, { day, used: adjusted }).catch(() => undefined)
      })
    },
    used(alias, nowMs) {
      if (!isSafeAlias(alias)) return Promise.resolve(0)
      return serialize(async () => {
        const day = utcDayKey(nowMs)
        const map = await readAll()
        const existing = Object.hasOwn(map, alias) ? map[alias] : undefined
        return existing !== undefined && existing.day === day ? existing.used : 0
      })
    },
  }
}
