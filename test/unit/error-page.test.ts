// The error page says which codes a call can reach and which belong to a plugin that writes, schedules or enforces a
// budget. That claim is checked against the code here, from three sides, each its own assertion:
//
// - a code the plugin raises may not be filed as unreachable (it was: the page called `SOURCE_UNKNOWN` unreachable, and
//   `events_list` and `probe` raise it);
// - a code offered a next step in `## The common ones` must have a raise site somewhere, in this plugin or in the
//   contract it loads (`BUDGET_EXCEEDED` had none, and the page still offered a next step);
// - no code may be both offered a next step and filed as one this plugin cannot answer.
//
// The closing paragraph and the common list are different claims on the page, so they are read by different tests.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const PAGE = "docs/reference/errors.md"
/** The pinned contract's build: the code its wiring raises on this plugin's behalf. */
const CONTRACT = "node_modules/@we-the-rebel-alliance/plugin-contract/dist"

/** Every TypeScript file under a folder, at any depth. */
function sourceFiles(folder: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${entry}`
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...sourceFiles(path))
    else if (entry.endsWith(".ts")) found.push(path)
  }
  return found
}

/** Every JavaScript file under the pinned contract's build, at any depth. */
function contractFiles(folder: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${entry}`
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...contractFiles(path))
    else if (entry.endsWith(".js")) found.push(path)
  }
  return found
}

/**
 * The codes a set of files raises: a `refuse`/`refusal`/`failure`/`refused` call naming one, a `ProviderError` or refusal
 * object with `code:`, and a thrown message that opens with `CODE: `. A code that only appears in a table (the
 * `ERROR_CODES` array, or `"CODE": "meaning"` in the docs table) is not a raise.
 */
function raisedIn(files: readonly string[]): Set<string> {
  const codes = new Set<string>()
  const patterns: readonly RegExp[] = [
    /(?:refuse|refusal|refused|failure)\("([A-Z][A-Z0-9_]*)"/gu,
    /code: "([A-Z][A-Z0-9_]*)"/gu,
    /(?:`|")([A-Z][A-Z0-9_]*): /gu,
  ]
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), "utf8")
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) codes.add(match[1] ?? "")
  }
  return codes
}

/** The codes this plugin raises itself. */
const raisedInPlugin = (): Set<string> => raisedIn(sourceFiles("src"))

/** The codes this plugin's own code or the contract it loads raises for a call. */
function reachableCodes(): Set<string> {
  const codes = raisedInPlugin()
  for (const code of raisedIn(contractFiles(CONTRACT))) codes.add(code)
  return codes
}

/** The page's closing paragraph: the codes it files under a plugin this one is not. */
function unreachableInDocs(): string[] {
  const closing = /^The rest of the table[^\n]*(?:\n(?!\n)[^\n]*)*/mu.exec(readFileSync(join(ROOT, PAGE), "utf8"))?.[0] ?? ""
  return [...closing.matchAll(/`([A-Z][A-Z0-9_]*)`/gu)].map((match) => match[1] ?? "")
}

/** The page's `## The common ones` entries: each code it offers a next step for. */
function commonInDocs(): string[] {
  const section = /^## The common ones\s*$([\s\S]*?)(?=^## |(?![\s\S]))/mu.exec(readFileSync(join(ROOT, PAGE), "utf8"))?.[1] ?? ""
  return [...section.matchAll(/^- \*\*`([A-Z][A-Z0-9_]*)`\*\*/gmu)].map((match) => match[1] ?? "")
}

describe("the error page's reachability claims", () => {
  test("a code the plugin raises is never filed as unreachable", () => {
    expect(unreachableInDocs().filter((code) => raisedInPlugin().has(code))).toEqual([])
  })

  test("every code offered a next step has a raise site", () => {
    // `BUDGET_EXCEEDED` is in the contract's code table only, and the page offered it a next step. It is not reachable.
    const reachable = reachableCodes()
    const orphans = commonInDocs().filter((code) => !reachable.has(code))
    expect(orphans, `the page offers a next step for ${orphans.join(", ")}, which no code path raises`).toEqual([])
  })

  test("no code is both offered a next step and filed as unreachable", () => {
    const both = commonInDocs().filter((code) => unreachableInDocs().includes(code))
    expect(both, `the page files ${both.join(", ")} as unreachable and still offers a next step for it`).toEqual([])
  })
})
