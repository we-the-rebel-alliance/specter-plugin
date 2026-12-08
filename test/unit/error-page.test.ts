// The error page says which codes a call can reach and which belong to a plugin that writes, schedules or enforces a
// budget. That claim is checked against the code here, from both sides and separately:
//
// - a code the plugin raises may not be filed as unreachable (it was: the page called `SOURCE_UNKNOWN` unreachable, and
//   `events_list` and `probe` raise it);
// - a code filed as unreachable may not be raised, so a page that lists a code the code never raises has to say why;
// - a code filed as unreachable may not carry a next step in the common list: `BUDGET_EXCEEDED` was offered one, but no
//   path in this plugin raises it, so the next step sent a caller to a call the plugin cannot make.
//
// The closing paragraph and the common list are different claims on the page, so they are read by different tests.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const PAGE = "docs/reference/errors.md"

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

/** The codes the plugin raises itself: a `refuse(` or a `ProviderError` naming one. */
function raisedCodes(): Set<string> {
  const codes = new Set<string>()
  for (const file of sourceFiles("src")) {
    const text = readFileSync(join(ROOT, file), "utf8")
    for (const match of text.matchAll(/(?:refuse\(|code: )"([A-Z][A-Z0-9_]*)"/gu)) codes.add(match[1] ?? "")
  }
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
    expect(unreachableInDocs().filter((code) => raisedCodes().has(code))).toEqual([])
  })

  test("a code filed as unreachable is one the plugin never raises", () => {
    for (const code of unreachableInDocs()) {
      expect(raisedCodes().has(code), `${code} is filed as unreachable, but the plugin raises it`).toBe(false)
    }
  })

  test("a code filed as unreachable carries no next step in the common list", () => {
    const both = commonInDocs().filter((code) => unreachableInDocs().includes(code))
    expect(both, `the page files ${both.join(", ")} as unreachable and still offers a next step for it`).toEqual([])
  })
})
