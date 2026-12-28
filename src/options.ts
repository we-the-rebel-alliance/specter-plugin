// The plugin's options, read strictly: an unknown key or a bad value is OPTIONS_INVALID, never silently ignored, so a
// typo cannot leave the plugin more open than the person meant. `access` and `accounts` are the contract modules' own
// (they refuse their invalid values); this file covers the plugin-specific ones, reserved aliases and unknown keys.
import { DEFAULT_DAILY_CREDIT_LIMIT, MAX_DAILY_CREDIT_LIMIT } from "./daily-limit.js"

/** The options the manifest declares, and nothing else. */
const KNOWN_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "dailyCreditLimit", "oauth", "requestTimeoutMs"])
/** Aliases reserved for separate integrations so an MCP server never collides with them. */
const RESERVED_ALIASES = new Set(["team"])
/** The `requestTimeoutMs` bounds, as the manifest's options schema declares them. */
export const TIMEOUT = { default: 30_000, min: 5_000, max: 120_000 } as const

function optionsInvalid(reason: string): never {
  throw new Error(`OPTIONS_INVALID: ${reason} Next step: fix the plugin's options in opencode.json, then reload OpenCode.`)
}

/** Reads the plugin's options, and returns the validated request timeout and daily credit limit. */
export function readOptions(raw: Readonly<Record<string, unknown>>): { readonly requestTimeoutMs: number; readonly dailyCreditLimit: number } {
  for (const key of Object.keys(raw)) if (!KNOWN_OPTIONS.has(key)) optionsInvalid(`the option "${key}" does not exist.`)
  const accounts = raw["accounts"]
  if (typeof accounts === "object" && accounts !== null && !Array.isArray(accounts)) {
    for (const alias of Object.keys(accounts)) {
      if (RESERVED_ALIASES.has(alias)) {
        optionsInvalid(`account alias "${alias}" is reserved because "specter-${alias}" is the Specter team API key integration.`)
      }
    }
  }
  const timeout = raw["requestTimeoutMs"]
  if (timeout !== undefined && (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < TIMEOUT.min || timeout > TIMEOUT.max)) {
    optionsInvalid(`requestTimeoutMs must be a whole number of milliseconds from ${TIMEOUT.min} to ${TIMEOUT.max}.`)
  }
  const dailyCreditLimit = raw["dailyCreditLimit"]
  if (dailyCreditLimit !== undefined && (typeof dailyCreditLimit !== "number" || !Number.isSafeInteger(dailyCreditLimit) || dailyCreditLimit < 1 || dailyCreditLimit > MAX_DAILY_CREDIT_LIMIT)) {
    optionsInvalid(`dailyCreditLimit must be a whole number from 1 to ${MAX_DAILY_CREDIT_LIMIT}.`)
  }
  const allow = raw["allowUntestedHost"]
  if (allow !== undefined && typeof allow !== "boolean") optionsInvalid("allowUntestedHost must be true or false.")
  return {
    requestTimeoutMs: (timeout as number | undefined) ?? TIMEOUT.default,
    dailyCreditLimit: (dailyCreditLimit as number | undefined) ?? DEFAULT_DAILY_CREDIT_LIMIT,
  }
}
