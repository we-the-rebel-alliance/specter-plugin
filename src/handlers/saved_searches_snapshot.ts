// `saved_searches_snapshot`: every saved company search shared with the API as the contract's `table` snapshot for the
// `specter.saved-searches` source. Free: it reads Specter's saved-search list and no company.
import { refuse } from "../provider/errors.js"
import { SAVED_SEARCHES_SOURCE, SNAPSHOT_TABLE_OUTPUT, STRING } from "./schemas.js"
import type { HandlerDeps } from "./types.js"

/** The most bytes one snapshot answer holds, matching the source's `maxBytes`. */
const MAX_SNAPSHOT_BYTES = 65_536
/** The contract table's row cap, and the most rows one snapshot lists. */
const MAX_ROWS = 500

const COLUMNS = [
  { key: "id", label: "Id" },
  { key: "label", label: "Label" },
] as const

const INPUT = {
  type: "object",
  properties: { source: { ...STRING, enum: [SAVED_SEARCHES_SOURCE] } },
  additionalProperties: false,
} as const

export function createSavedSearchesSnapshotHandler(deps: HandlerDeps) {
  return {
    description:
      "Every saved company search shared with the API as a contract table snapshot with id and label; free, reads no company. Fails explicitly if Specter's answer is cut.",
    input: INPUT,
    output: SNAPSHOT_TABLE_OUTPUT,
    async run(input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      if (input["source"] !== undefined && input["source"] !== SAVED_SEARCHES_SOURCE) {
        refuse("SOURCE_UNKNOWN", `This snapshot reads the source "${SAVED_SEARCHES_SOURCE}"`, `Pass source "${SAVED_SEARCHES_SOURCE}", or leave it out.`)
      }
      const options = await deps.provider.listSavedSearches(call.signal)
      const asOf = new Date((deps.now ?? Date.now)()).toISOString()
      const all = options.map((option) => ({ id: option.id, label: option.label }))
      let truncated = all.length > MAX_ROWS
      const rows = all.slice(0, MAX_ROWS)
      const answer = (kept: readonly { readonly id: string; readonly label: string }[], cut: boolean) => ({
        account: call.account,
        data: {
          columns: [...COLUMNS],
          rows: [...kept],
          asOf,
          rowCount: kept.length,
          truncated: cut,
        },
        asOf,
        trust: "untrusted" as const,
      })
      while (rows.length > 0 && Buffer.byteLength(JSON.stringify(answer(rows, truncated)), "utf8") > MAX_SNAPSHOT_BYTES) {
        rows.pop()
        truncated = true
      }
      return answer(rows, truncated)
    },
  }
}
