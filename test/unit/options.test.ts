import { describe, expect, test } from "vitest"
import { DEFAULT_DAILY_CREDIT_LIMIT } from "../../src/daily-limit.js"
import { TIMEOUT, readOptions } from "../../src/options.js"

describe("the plugin's options", () => {
  test("the defaults need no options at all", () => {
    expect(readOptions({})).toEqual({ requestTimeoutMs: TIMEOUT.default, dailyCreditLimit: DEFAULT_DAILY_CREDIT_LIMIT })
  })

  test("the one request setting is read within the manifest's bounds", () => {
    expect(readOptions({ requestTimeoutMs: 60_000 })).toEqual({ requestTimeoutMs: 60_000, dailyCreditLimit: DEFAULT_DAILY_CREDIT_LIMIT })
    expect(() => readOptions({ requestTimeoutMs: 1000 })).toThrow(/OPTIONS_INVALID: requestTimeoutMs must be a whole number/)
    expect(() => readOptions({ requestTimeoutMs: 120_001 })).toThrow(/OPTIONS_INVALID/)
    expect(() => readOptions({ requestTimeoutMs: 1.5 })).toThrow(/OPTIONS_INVALID/)
  })

  test("dailyCreditLimit accepts positive integers and rejects invalid values", () => {
    expect(readOptions({ dailyCreditLimit: 300 })).toEqual({ requestTimeoutMs: TIMEOUT.default, dailyCreditLimit: 300 })
    for (const bad of [0, -5, 1.5, "150", 1_000_001, Number.NaN, null]) {
      expect(() => readOptions({ dailyCreditLimit: bad })).toThrow(/OPTIONS_INVALID: dailyCreditLimit/)
    }
  })

  test("an unknown option or reserved alias stops the plugin rather than being ignored", () => {
    expect(() => readOptions({ acess: "all" })).toThrow(/OPTIONS_INVALID: the option "acess" does not exist/)
    expect(() => readOptions({ allowUntestedHost: "yes" })).toThrow(/allowUntestedHost must be true or false/)
    expect(() => readOptions({ accounts: { team: {} } })).toThrow(/OPTIONS_INVALID: account alias "team" is reserved/)
  })
})
