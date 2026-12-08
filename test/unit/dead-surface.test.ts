// The greenfield rule (AGENTS.md rule 8): this repository carries no dead code. A symbol exported from `src/` that no
// other module reads is either a leftover or a shape that should be local, and TypeScript's own unused checks catch the
// local half only when they are on. Both are held here, so a sweep's result cannot quietly rot back.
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

/** The names a file exports, as declarations: constants, functions, classes, interfaces, types and enums. */
function exportsOf(text: string): string[] {
  return [...text.matchAll(/^export (?:declare )?(?:const|function|class|interface|type|enum) (\w+)/gm)].map((match) => match[1] ?? "")
}

describe("the source has no dead surface", () => {
  test("every export is read from another module", () => {
    const files = [...sourceFiles("src"), ...sourceFiles("test"), ...sourceFiles("scripts")]
    const text = new Map(files.map((file) => [file, readFileSync(join(ROOT, file), "utf8")]))
    const unused: string[] = []
    for (const file of sourceFiles("src")) {
      const own = text.get(file) ?? ""
      const elsewhere = files.filter((other) => other !== file).map((other) => text.get(other) ?? "").join("\n")
      for (const name of exportsOf(own)) {
        // A declaration is its own one occurrence, so a symbol with no other reader appears nowhere else at all.
        if (!new RegExp(`\\b${name}\\b`, "u").test(elsewhere)) unused.push(`${file}: ${name}`)
      }
    }
    expect(unused).toEqual([])
  })

  test("the compiler's unused checks stay on, so a local leftover fails the typecheck", () => {
    const config = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as {
      readonly compilerOptions?: Readonly<Record<string, unknown>>
    }
    expect(config.compilerOptions?.["noUnusedLocals"]).toBe(true)
    expect(config.compilerOptions?.["noUnusedParameters"]).toBe(true)
  })
})
