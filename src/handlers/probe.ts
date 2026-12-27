// `probe`: confirm the team key is accepted and answer its unverified owner label, without reading company data.
// A team key names no verified person or organisation, so the owner is marked verified: false and never uses a key hash
// as a provider identifier. The register resolves the account alias; the read itself uses the team key.
import { PROBE_SCHEMA, probeResult } from "@we-the-rebel-alliance/plugin-contract/events"
import { refuse } from "../provider/errors.js"
import { SOURCE } from "../provider/saved.js"
import { STRING } from "./schemas.js"
import type { HandlerDeps } from "./types.js"

export function createProbeHandler(deps: HandlerDeps) {
  return {
    description: "Confirm the team key is accepted and answer its unverified owner label, without reading any company.",
    input: { type: "object", properties: { source: STRING }, additionalProperties: false },
    output: PROBE_SCHEMA,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      if (input["source"] !== undefined && input["source"] !== SOURCE) {
        refuse("SOURCE_UNKNOWN", `This plugin's saved-search source is "${SOURCE}"`, `Pass source "${SOURCE}", or leave it out.`)
      }
      const owner = await deps.provider.owner(call.signal)
      return probeResult({ source: SOURCE, account: call.account, owner })
    },
  }
}
