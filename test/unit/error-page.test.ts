// The error page says which codes a call can reach and which belong to a plugin that writes or schedules. That claim is
// checked against the code here: a code the plugin raises may not be described as unreachable, and a code it never raises
// may not be sold as a next step. It keeps the page honest through a change. (The swept doc said `SOURCE_UNKNOWN` was
// unreachable, and `events_list` and `probe` raise it.)
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))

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

/** The codes the error page describes as belonging to another kind of plugin: its closing paragraph. */
function unreachableInDocs(): string[] {
  const page = readFileSync(join(ROOT, "docs/reference/errors.md"), "utf8")
  const closing = /^The rest of the table, (.+?), belongs to/msu.exec(page)?.[1] ?? ""
  return [...closing.matchAll(/`([A-Z][A-Z0-9_]*)`/gu)].map((match) => match[1] ?? "")
}

describe("the error page's reachability claims", () => {
  test("a code the plugin raises is never described as unreachable", () => {
    const raised = raisedCodes()
    expect(unreachableInDocs().filter((code) => raised.has(code))).toEqual([])
  })

  test("a code the plugin never raises is not sold as a next step", () => {
    // The page's closed list is what a plugin that writes or schedules reaches; none of those may be raised here.
    for (const code of unreachableInDocs()) expect(raisedCodes().has(code), `the plugin raises ${code}, so the page's closing paragraph is wrong`).toBe(false)
  })
})
