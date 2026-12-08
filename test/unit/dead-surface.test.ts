// The greenfield rule (AGENTS.md rule 8): this repository carries no dead code. A symbol exported from a module that no
// other module imports is either a leftover or a shape that should be local, and TypeScript's own unused checks catch
// the local half only when they are on. Both are held here, so a sweep's result cannot quietly rot back.
//
// The graph is real: it reads import and export clauses (default, named, aliased, `type`, and `export { … } from`), not
// raw names in prose. A name that only appears in a comment, a string or a private declaration is not a reader.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))

/** Every TypeScript file under a folder, at any depth, as repo-relative paths. */
function sourceFiles(folder: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${entry}`
    if (statSync(join(ROOT, path)).isDirectory()) found.push(...sourceFiles(path))
    else if (entry.endsWith(".ts")) found.push(path)
  }
  return found
}

/** The repo-relative file a specifier names from `from`, or undefined for a package or built-in. */
function resolveSpecifier(from: string, specifier: string, known: ReadonlySet<string>): string | undefined {
  if (!specifier.startsWith(".")) return undefined
  const base = resolve(ROOT, dirname(from), specifier.replace(/\.js$/u, ""))
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
    const path = relative(ROOT, candidate)
    if (known.has(path)) return path
  }
  return undefined
}

/** One name an import or re-export clause binds, and the file it comes from. */
type Binding = { readonly from: string; readonly name: string }

/** The names a file exports, split by whether the file re-exports them, and the re-export edges they carry. */
function exportsOf(file: string, text: string, known: ReadonlySet<string>): { declared: string[]; edges: (Binding & { readonly as: string })[] } {
  const declared = [...text.matchAll(/^export (?!type \{)(?:declare )?(?:const|function|class|interface|type|enum) (\w+)/gmu)].map(
    (match) => match[1] ?? "",
  )
  const edges: (Binding & { readonly as: string })[] = []
  for (const match of text.matchAll(/^export (?:type )?\{([^}]*)\}(?: from ["']([^"']+)["'])?/gmu)) {
    const from = match[2] === undefined ? file : resolveSpecifier(file, match[2], known)
    if (from === undefined) continue
    for (const part of (match[1] ?? "").split(",").map((item) => item.trim()).filter(Boolean)) {
      const [name, alias] = part.replace(/^type\s+/u, "").split(/\s+as\s+/u).map((item) => item.trim())
      edges.push({ from, name: name ?? "", as: alias ?? name ?? "" })
    }
  }
  // `export * from` re-exports all of the target's names under their own names.
  for (const match of text.matchAll(/^export \* from ["']([^"']+)["']/gmu)) {
    const from = resolveSpecifier(file, match[1] ?? "", known)
    if (from === undefined) continue
    for (const name of exportsOf(from, readFileSync(join(ROOT, from), "utf8"), known).declared) edges.push({ from, name, as: name })
  }
  return { declared, edges }
}

/** The names a file imports, and the names it re-exports from another module. */
function bindingsOf(file: string, text: string, known: ReadonlySet<string>): { readonly imports: Binding[]; readonly reexports: (Binding & { readonly via: string; readonly as: string })[] } {
  const imports: Binding[] = []
  const reexports: (Binding & { readonly via: string; readonly as: string })[] = []
  for (const match of text.matchAll(/^import\s+(?:type\s+)?(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/gmu)) {
    const from = resolveSpecifier(file, match[3] ?? "", known)
    if (from === undefined) continue
    if (match[1] !== undefined) imports.push({ from, name: "default" })
    for (const part of (match[2] ?? "").split(",").map((item) => item.trim()).filter(Boolean)) {
      const [name] = part.replace(/^type\s+/u, "").split(/\s+as\s+/u).map((item) => item.trim())
      if (name !== undefined && name !== "") imports.push({ from, name })
    }
  }
  for (const match of text.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gmu)) {
    const from = resolveSpecifier(file, match[2] ?? "", known)
    if (from === undefined) continue
    for (const part of (match[1] ?? "").split(",").map((item) => item.trim()).filter(Boolean)) {
      const [name, alias] = part.replace(/^type\s+/u, "").split(/\s+as\s+/u).map((item) => item.trim())
      reexports.push({ from, name: name ?? "", via: file, as: alias ?? name ?? "" })
    }
  }
  return { imports, reexports }
}

/** The exports no other module reads: a name whose re-exporting facade is itself unused does not count. */
function deadExports(files: readonly string[], entry: string): string[] {
  const known = new Set(files)
  const text = new Map(files.map((file) => [file, readFileSync(join(ROOT, file), "utf8")]))
  const used = new Set<string>()
  const reexportEdges: (Binding & { readonly via: string; readonly as: string })[] = []
  for (const file of files) {
    const { imports, reexports } = bindingsOf(file, text.get(file) ?? "", known)
    // The host loads the entry's default export; no source file imports it.
    for (const binding of imports) if (!(file !== entry && binding.from === entry && binding.name === "default")) used.add(`${binding.from}\0${binding.name}`)
    reexportEdges.push(...reexports)
  }
  // A re-export propagates only when the facade's own exported name is read somewhere.
  for (let changed = true; changed; ) {
    changed = false
    for (const edge of reexportEdges) {
      if (used.has(`${edge.from}\0${edge.name}`) || !used.has(`${edge.via}\0${edge.as}`)) continue
      used.add(`${edge.from}\0${edge.name}`)
      changed = true
    }
  }
  const dead: string[] = []
  for (const file of files) {
    const { declared } = exportsOf(file, text.get(file) ?? "", known)
    for (const name of declared) if (name !== "" && !used.has(`${file}\0${name}`)) dead.push(`${file}: ${name}`)
  }
  return dead
}

describe("the source has no dead surface", () => {
  test("every export is imported or re-exported by another module", () => {
    const files = [...sourceFiles("src"), ...sourceFiles("test"), ...sourceFiles("scripts")]
    expect(deadExports(files, "src/index.ts")).toEqual([])
  })

  test("the compiler's unused checks stay on, so a local leftover fails the typecheck", () => {
    const config = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as {
      readonly compilerOptions?: Readonly<Record<string, unknown>>
    }
    expect(config.compilerOptions?.["noUnusedLocals"]).toBe(true)
    expect(config.compilerOptions?.["noUnusedParameters"]).toBe(true)
  })
})
