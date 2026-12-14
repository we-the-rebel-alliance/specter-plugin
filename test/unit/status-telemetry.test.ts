// The status path writes the account events decision 0005 asks for: one event when an alias changes state, none when
// the answer repeats. The log is the contract's default path, so this test points XDG_DATA_HOME at a scratch root.
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import type { ServerView } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import { inventedCall, inventedHandlers } from "../support/specter.js"

const root = mkdtempSync(join(tmpdir(), "specter-plugin-status-events-"))
const previous = process.env["XDG_DATA_HOME"]
process.env["XDG_DATA_HOME"] = root

afterAll(() => {
  if (previous === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previous
  rmSync(root, { recursive: true, force: true })
})

const logPath = join(root, "opencode", "plugin-data", manifest.plugin.name, "events.jsonl")

interface Written {
  readonly type: string
  readonly account: unknown
  readonly state: unknown
}

function events(): readonly Written[] {
  let text: string
  try {
    text = readFileSync(logPath, "utf8")
  } catch {
    return []
  }
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const event = JSON.parse(line) as { readonly type: string; readonly data: Readonly<Record<string, unknown>> }
      return { type: event.type, account: event.data["account"], state: event.data["state"] }
    })
}

/** The trace context on every written event, so a record continues the call's trace rather than a root one. */
function traceparents(): readonly (string | undefined)[] {
  let text: string
  try {
    text = readFileSync(logPath, "utf8")
  } catch {
    return []
  }
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => (JSON.parse(line) as { readonly traceparent?: string }).traceparent)
}

describe("the status path's account events", () => {
  test("a changed account writes one event, and a repeated answer writes none", async () => {
    let state: ServerView["state"] = "needs_auth"
    const handlers = inventedHandlers({
      servers: async () => [
        { name: "specter-work", state },
        { name: "specter-personal", state: "connected" },
      ],
    })

    await handlers["status"]!.run({}, inventedCall("work"))
    expect(events()).toEqual([
      { type: "account.needs_sign_in@1", account: "work", state: "needs_sign_in" },
      { type: "account.signed_in@1", account: "personal", state: "ready" },
    ])

    await handlers["status"]!.run({}, inventedCall("work"))
    expect(events()).toHaveLength(2)

    state = "connected"
    await handlers["status"]!.run({}, inventedCall("work"))
    expect(events()).toHaveLength(3)
    expect(events()[2]).toEqual({ type: "account.signed_in@1", account: "work", state: "ready" })

    state = "needs_auth"
    await handlers["status"]!.run({}, inventedCall("work"))
    expect(events()).toHaveLength(4)
    expect(events()[3]).toEqual({ type: "account.signed_out@1", account: "work", state: "needs_sign_in" })

    // Every record continues the call's trace, instead of starting a root one.
    expect(traceparents()).toEqual(Array.from({ length: 4 }, () => inventedCall("work").traceparent))
  })
})
