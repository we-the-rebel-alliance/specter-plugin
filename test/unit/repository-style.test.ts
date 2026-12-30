// The repository style, held in the repository itself: the README's sections, the MkDocs site with its docs job, and
// no legacy word in the prose a reader meets (principles' how-we-work/repository-style.md). The organisation's
// repository checker applies the same rules over the GitHub API; this test catches a regression before a push.
//
// Code is skipped, as the standard says: a published package or a cloud resource may keep an old name as an
// identifier, in code formatting.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { parse as parseYaml } from "yaml"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")

/** The README's sections, in the standard's order. */
const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Capabilities", "Errors", "Development", "Release", "Licence"] as const

/** The contract's five lines, in the standard's order. */
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"] as const

/** The legacy words assembled from fragments, so the brand guard never reads them as a product name in this file. */
const HEY = ["he", "y"].join("")
const OLD_APP = ["jel", "ly"].join("")
const OLD_TITLE = ["Jel", "ly"].join("")
const OLD_TOOL = ["to", "qan"].join("")
const OLD_SHORT = ["ru", "ne"].join("")
const OLD_PATH = HEY + OLD_APP

/** The standard's legacy words, and what each one is. */
const LEGACY: readonly (readonly [RegExp, string])[] = [
  [
    new RegExp(
      `(?<![@\\w-])joe-broadhead/(?:opencode-[a-z0-9-]+|messaging|${OLD_PATH}-deploy|[a-z0-9-]+-plugin)\\b`,
      "u",
    ),
    "an old repository path",
  ],
  [/(?<![\w/@])opencode-mem(?:ory)?\b/u, "opencode-mem"],
  [/@joe-broadhead\/[a-z0-9-]+/u, "a package name outside code"],
  [new RegExp(`\\b${HEY}[- ]?${OLD_APP}\\b`, "iu"), OLD_PATH],
  [new RegExp(`\\b${OLD_TITLE}\\b`, "u"), `${OLD_TITLE}, capitalised`],
  [/\bParley\b/u, "Parley"],
  [/\bMneme\b/u, "Mneme"],
  [new RegExp(`\\b${OLD_TOOL} artifacts\\b`, "iu"), `${OLD_TOOL} artifacts`],
  [/\b(?:split from|formerly|moved from|renamed from)\b/iu, "history"],
]

/** The README states what is true today: no decision or issue number and no plan. */
const HISTORY: readonly (readonly [RegExp, string])[] = [
  [/\bD\d{3,4}\b/u, "a decision number"],
  [/(?<![\w&])#\d+\b/u, "an issue or pull request number"],
]

/** The files the style holds, besides the README and the docs. */
const METADATA = ["mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "package.json"] as const

/** The organisation's reusable workflows, the ref the plugin CI tracks and the previous pinned plugin release. */
const REUSABLE = "we-the-rebel-alliance/.github/.github/workflows"
const RELEASE_PIN = "676c58ee37ae4d3661ffca68150f37bfe84adabc"

/** The release tag a package version names: v<version>. */
function releaseTag(version: string): string {
  return `v${version}`
}

/** The three suites the reusable plugin CI does not run, each as its own job. */
const SUITES = [
  ["conformance", "npm run conformance"],
  ["host", "npm run test:host"],
  ["pack", "npm run test:pack"],
] as const

/** The organisation's default files, which live once in `.github` and are never copied here. */
const ORG_DEFAULTS = [
  ".github/ISSUE_TEMPLATE/bug.yml",
  ".github/ISSUE_TEMPLATE/feature.yml",
  ".github/PULL_REQUEST_TEMPLATE.md",
  "SECURITY.md",
] as const

/** The text a reader meets: fenced code, HTML comments and inline code removed. */
function prose(text: string): string {
  return text
    .replace(/(```|~~~).*?\1/gsu, "")
    .replace(/<!--.*?-->/gsu, "")
    .replace(/`[^`\n]*`/gu, "")
}

/** Every Markdown file under a folder, at any depth. */
function markdownFiles(folder: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(root, folder))) {
    const path = `${folder}/${entry}`
    if (statSync(join(root, path)).isDirectory()) found.push(...markdownFiles(path))
    else if (entry.endsWith(".md")) found.push(path)
  }
  return found
}

/** The pages the style's legacy-word rule covers; a decision record keeps its words. */
function docsPages(): string[] {
  return markdownFiles("docs").filter((path) => !/^docs\/(?:decisions|adr|adrs)\//u.test(path))
}

/** A file's SHA-256, as its attribution pins it. */
function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
}

/** Every property in a JSON Schema that has no `title`, by its dotted path. */
function untitled(schema: unknown, path = ""): string[] {
  if (typeof schema !== "object" || schema === null) return []
  const node = schema as Readonly<Record<string, unknown>>
  const found: string[] = []
  const properties = node["properties"]
  if (typeof properties === "object" && properties !== null) {
    for (const [name, child] of Object.entries(properties as Readonly<Record<string, unknown>>)) {
      const at = path === "" ? name : `${path}.${name}`
      const property = typeof child === "object" && child !== null ? (child as Readonly<Record<string, unknown>>) : {}
      if (typeof property["title"] !== "string" || property["title"] === "") found.push(at)
      found.push(...untitled(property, at))
    }
  }
  if (Array.isArray(node["items"])) found.push(...node["items"].flatMap((item) => untitled(item, `${path}[]`)))
  else if (typeof node["items"] === "object" && node["items"] !== null) found.push(...untitled(node["items"], `${path}[]`))
  return found
}

type WorkflowJob = {
  readonly name?: string
  readonly uses?: string
  readonly with?: Readonly<Record<string, unknown>>
  readonly permissions?: Readonly<Record<string, string>>
  readonly "runs-on"?: string
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly steps?: readonly { readonly run?: string; readonly uses?: string }[]
}

type Workflow = { readonly jobs?: Readonly<Record<string, WorkflowJob>> }

const workflow = (path: string) => parseYaml(read(path)) as Workflow

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  return Object.values(workflow(path).jobs ?? {}).flatMap((job) =>
    (job.steps ?? []).map((step) => (typeof step.run === "string" ? step.run : "")),
  )
}

describe("the repository style", () => {
  test("the README is titled with the product's name, not a package", () => {
    const title = /^#\s+(.+)$/mu.exec(prose(read("README.md")))?.[1]?.trim()
    expect(title).toBe("Specter plugin for OpenCode")
  })

  test("the README has the standard's sections, in the standard's order", () => {
    const heads = [...prose(read("README.md")).matchAll(/^##\s+(.+)$/gmu)].map((match) => match[1]?.trim().toLowerCase() ?? "")
    const positions = SECTIONS.map((section) => {
      const at = heads.findIndex((head) => head.startsWith(section.toLowerCase()))
      expect(at, `the README has no \`## ${section}\` section`).toBeGreaterThanOrEqual(0)
      return at
    })
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  test("the README states the contract in its five lines, each saying something", () => {
    const readme = read("README.md").replace(/<!--.*?-->/gsu, "")
    const section = /^##\s+Contract\s*$(.*?)(?=^##\s|(?![\s\S]))/msu.exec(readme)?.[1] ?? ""
    for (const label of CONTRACT) {
      const line = new RegExp(`^\\s*[-*]\\s+\\*\\*${label}:\\*\\*(.*)$`, "mu").exec(section)
      expect(line, `the contract has no **${label}:** line`).not.toBeNull()
      expect(line?.[1]?.trim(), `the contract's **${label}:** line says nothing`).not.toBe("")
    }
  })

  test("the docs site states the contract in full, under Reference", () => {
    const page = read("docs/reference/contract.md")
    const heads = [...page.matchAll(/^##\s+(.+)$/gmu)].map((match) => match[1]?.trim().toLowerCase() ?? "")
    for (const label of CONTRACT) {
      expect(heads, `the contract page has no \`## ${label}\` section`).toContain(label.toLowerCase())
    }
    expect(read("mkdocs.yml")).toContain("- Contract: reference/contract.md")
  })

  test("the README says nothing that happened", () => {
    // A link's target is not prose: the managed header links `#30-second-start`, which is an anchor, not issue 30.
    const text = prose(read("README.md")).replace(/\]\([^)\s]+\)/gu, "]")
    for (const [pattern, what] of HISTORY) expect(text, `the README names ${what}`).not.toMatch(pattern)
  })

  test("the README names a release tag a consumer pins", () => {
    expect(read("README.md")).toMatch(/github:we-the-rebel-alliance\/specter-plugin#(?:beta-)?v\d+\.\d+\.\d+/u)
  })

  test("every relative link in the README and the docs resolves", () => {
    const broken: string[] = []
    for (const page of ["README.md", ...docsPages()]) {
      const text = prose(read(page))
      for (const match of text.matchAll(/\]\(([^)\s]+)\)/gu)) {
        const target = match[1] ?? ""
        if (/^[a-z][a-z0-9+.-]*:/iu.test(target) || target.startsWith("#")) continue
        const path = (target.split("#")[0] ?? "").split("?")[0] ?? ""
        if (path !== "" && !existsSync(resolve(root, dirname(page), path))) broken.push(`${page}: ${target}`)
      }
    }
    expect(broken).toEqual([])
  })

  test("no legacy word appears in the README, the metadata or the docs", () => {
    const paths = ["README.md", ...METADATA.filter((path) => existsSync(join(root, path))), ...docsPages()]
    const found: string[] = []
    for (const path of paths) {
      const lines = prose(read(path)).split("\n")
      for (const [pattern, what] of LEGACY) {
        const at = lines.findIndex((line) => pattern.test(line))
        if (at >= 0) found.push(`${path}:${at + 1}: ${what}`)
      }
    }
    expect(found).toEqual([])
  })

  test("the site is MkDocs on the Material theme, with the four sections in its nav", () => {
    const config = read("mkdocs.yml")
    expect(config).toMatch(/name: material/u)
    expect(config).toMatch(/site_url: https:\/\/we-the-rebel-alliance\.github\.io\/specter-plugin\//u)
    for (const section of ["Getting started", "Guides", "Reference", "Development"]) {
      expect(config, `mkdocs.yml has no ${section} section`).toMatch(new RegExp(`\\n  - ${section}:`, "u"))
    }
    expect(read("docs/index.md").length).toBeGreaterThan(0)
  })

  test("the site keeps its faces, pinned, and asks no font host", () => {
    expect(read("mkdocs.yml")).toMatch(/^ {2}font: false$/mu)
    const css = read("docs/stylesheets/extra.css")
    expect(css).toContain('--md-text-font: "Inter"')
    expect(css).toContain('--md-code-font: "OpenMono"')
    const families = [
      ["openmono", ["OpenMono-Regular.woff2", "OpenMono-Italic.woff2", "OpenMono-SemiBold.woff2", "OpenMono-Bold.woff2"]],
      ["inter", ["InterVariable.woff2", "InterVariable-Italic.woff2"]],
    ] as const
    for (const [family, faces] of families) {
      expect(existsSync(join(root, `docs/fonts/${family}/OFL.txt`)), `${family} ships no licence`).toBe(true)
      const attribution = read(`docs/fonts/${family}/ATTRIBUTION.md`)
      const pins = new Map(
        [...attribution.matchAll(/^\|\s*`([^`]+\.woff2)`\s*\|[^|]+\|[^|]+\|\s*`([0-9a-f]{64})`\s*\|$/gmu)].map(
          (match) => [match[1] ?? "", match[2] ?? ""],
        ),
      )
      expect(pins.size, `${family} pins no face`).toBe(faces.length)
      for (const face of faces) {
        const pin = pins.get(face)
        expect(pin, `${family}/${face} has no SHA-256 pin`).toMatch(/^[0-9a-f]{64}$/u)
        expect(sha256(`docs/fonts/${family}/${face}`), `${family}/${face} does not match its pin`).toBe(pin)
        expect(css, `extra.css has no @font-face for ${face}`).toContain(`url("../fonts/${family}/${face}")`)
      }
    }
    for (const page of ["mkdocs.yml", "README.md", ...docsPages(), "docs/stylesheets/extra.css"]) {
      expect(prose(read(page)), `${page} names a font host`).not.toMatch(
        /fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net|fontsource/u,
      )
    }
  })

  test("the nav holds every docs page and names no page that is absent", () => {
    const config = read("mkdocs.yml")
    const nav = config.slice(config.indexOf("\nnav:\n"))
    const named = [...nav.matchAll(/:\s*([\w./-]+\.md)\s*$/gmu)].map((match) => match[1] ?? "")
    expect(named.length).toBeGreaterThan(0)
    for (const path of named) expect(existsSync(join(root, "docs", path)), `mkdocs.yml's nav names docs/${path}, which is absent`).toBe(true)
    for (const path of docsPages().filter((page) => !page.startsWith("docs/fonts/"))) {
      const relative = path.slice("docs/".length)
      expect(config, `mkdocs.yml's nav does not list ${relative}`).toContain(`: ${relative}`)
    }
  })

  test("every documentation requirement is pinned", () => {
    const requirements = read("docs/requirements.txt")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
    expect(requirements.length).toBeGreaterThan(0)
    expect(requirements.filter((line) => !line.includes("=="))).toEqual([])
  })

  test("CI calls the org's reusable plugin workflow and repository check, and ci needs every job", () => {
    const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
    expect(jobs["plugin"]?.uses).toBe(`${REUSABLE}/reusable-plugin-ci.yml@master`)
    expect(jobs["plugin"]?.with).toEqual({ runner: "boxd-public", install: true, "opencode-version": "2.6.7" })
    for (const [job, command] of SUITES) {
      expect(jobs[job]?.["runs-on"], `${job} does not run on boxd-public`).toBe("boxd-public")
      expect(
        jobs[job]?.steps?.some((step) => step.run === command),
        `${job} does not run ${command}`,
      ).toBe(true)
    }
    expect(jobs["repo-check"]?.uses).toBe(`${REUSABLE}/reusable-repository-check.yml@master`)
    expect(jobs["repo-check"]?.with).toEqual({ runner: "boxd-public", kind: "plugin" })
    const ci = jobs["ci"]
    expect(ci?.name).toBe("ci")
    expect(ci?.if).toBe("always()")
    expect([ci?.needs ?? []].flat()).toEqual(["plugin", ...SUITES.map(([job]) => job), "docs", "brand", "repo-check"])
    expect(stepScripts(".github/workflows/ci.yml").some((script) => script.includes('"$result" != "success"'))).toBe(true)
  })

  test("the docs job builds the site on boxd-public and checks the faces it ships", () => {
    const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
    const docs = jobs["docs"]
    expect(docs?.["runs-on"]).toBe("boxd-public")
    const scripts = (docs?.steps ?? []).map((step) => step.run ?? "").join("\n")
    expect(scripts).toContain("mkdocs build --strict")
    expect(scripts).toContain("OpenMono-Regular.woff2")
    expect(scripts).toContain('--md-code-font: "OpenMono"')
    expect(scripts).toContain("the built site asks a font host")
  })

  test("the brand guard proves itself, catches a planted name and is a job ci needs", () => {
    const allow = existsSync(join(root, ".plugin-kit/forbidden-allow")) ? read(".plugin-kit/forbidden-allow") : ""
    const exceptions = allow
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
    expect(exceptions).toEqual([])
    const pkg = JSON.parse(read("package.json")) as { readonly scripts?: Readonly<Record<string, string>> }
    expect(pkg.scripts?.["brand:check"]).toBe("node scripts/check.mjs brand")
    const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
    expect(jobs["brand"]?.["runs-on"]).toBe("boxd-public")
    expect(jobs["brand"]?.steps?.some((step) => step.run === "npm run brand:check")).toBe(true)
    expect([jobs["ci"]?.needs ?? []].flat()).toContain("brand")

    const self = spawnSync(process.execPath, ["scripts/brand-guard.mjs", "--self-test"], { cwd: root, encoding: "utf8" })
    expect(self.status, self.stderr).toBe(0)
    // A runtime file the dead-surface scan does not read: the guard and that scan run in parallel test files, and a
    // planted TypeScript file inside src/ would race it.
    const planted = join(root, "src", "planted-brand.mjs")
    try {
      for (const name of [OLD_APP, `${OLD_APP}s`, `${OLD_APP}Host`, OLD_TOOL, `${OLD_TOOL}s`, `${OLD_TOOL}Id`, OLD_SHORT, `${OLD_SHORT}s`, `${OLD_SHORT}Id`, OLD_PATH]) {
        writeFileSync(planted, `export const planted = "${name}"\n`)
        const caught = spawnSync(process.execPath, ["scripts/brand-guard.mjs"], { cwd: root, encoding: "utf8" })
        expect(caught.status, `the guard passed the planted name ${name}`).not.toBe(0)
        expect(caught.stderr).toContain("src/planted-brand.mjs")
      }
    } finally {
      rmSync(planted, { force: true })
    }
  })

  test("every write method the plugin owns is an action, and every action input property is titled", () => {
    const pkg = JSON.parse(read("package.json")) as {
      readonly capabilities: {
        readonly methods: Readonly<Record<string, { readonly class: string }>>
        readonly actions: readonly {
          readonly id: string
          readonly preview: string
          readonly commit: string
          readonly input: Readonly<Record<string, unknown>>
        }[]
      }
    }
    const ownWrites = Object.entries(pkg.capabilities.methods).filter(
      ([name, method]) => method.class !== "read" && method.class !== "admin" && !name.startsWith("mcp:"),
    )
    for (const [name] of ownWrites) {
      expect(
        pkg.capabilities.actions.some((action) => action.preview === name || action.commit === name),
        `${name} is write-capable and has no declared action`,
      ).toBe(true)
    }
    for (const action of pkg.capabilities.actions) {
      expect(untitled(action.input), `${action.id} has an input property without a title`).toEqual([])
    }
  })

  test("actionlint knows every org runner label", () => {
    const config = read(".github/actionlint.yaml")
    for (const label of ["boxd", "boxd-public", "boxd-windows", "boxd-deploy"]) {
      expect(config, `.github/actionlint.yaml does not name ${label}`).toContain(`- ${label}`)
    }
  })

  test("CI runs on a pull request, a push to master and the merge queue, and never cancels master", () => {
    const text = read(".github/workflows/ci.yml")
    expect(text).toMatch(/^on:\n {2}pull_request:\n {2}push:\n {4}branches:\n {6}- master\n {2}merge_group:$/mu)
    expect(text).toContain("group: ci-${{ github.workflow }}-${{ github.ref }}")
    expect(text).toContain("cancel-in-progress: ${{ github.ref != 'refs/heads/master' }}")
  })

  test("the docs workflow builds on boxd-public and publishes only from master", () => {
    const jobs = workflow(".github/workflows/docs.yml").jobs ?? {}
    const build = jobs["build"]
    expect(build?.permissions).toEqual({ contents: "read", pages: "write" })
    expect(build?.["runs-on"]).toBe("boxd-public")
    const buildScripts = (build?.steps ?? []).map((step) => step.run ?? "").join("\n")
    expect(buildScripts).toContain("mkdocs build --strict")
    expect(buildScripts).toContain("the built site asks a font host")
    expect(build?.steps?.some((step) => step.uses === "actions/configure-pages@45bfe0192ca1faeb007ade9deae92b16b8254a0d")).toBe(true)
    expect(build?.steps?.some((step) => step.uses === "actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9")).toBe(true)
    const deploy = jobs["deploy"]
    expect(deploy?.needs).toEqual("build")
    expect(deploy?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
    expect(deploy?.permissions).toEqual({ pages: "write", "id-token": "write" })
    expect(deploy?.steps?.some((step) => step.uses === "actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346")).toBe(true)
  })

  test("the release workflow calls the organisation's reusable plugin release at one pinned commit", () => {
    const jobs = workflow(".github/workflows/release.yml").jobs ?? {}
    expect(jobs["release"]?.uses).toBe(`${REUSABLE}/reusable-plugin-release.yml@${RELEASE_PIN}`)
    expect(jobs["release"]?.with).toEqual({ runner: "boxd-public" })
    expect(jobs["release"]?.permissions).toEqual({ contents: "write" })
  })

  test("the package supports only the exact 2.6.7 host, with tested empty pending binary proof", () => {
    const pkg = JSON.parse(read("package.json")) as {
      readonly capabilities: {
        readonly version: number
        readonly plugin: { readonly host: { readonly opencode: string; readonly tested: readonly string[] } }
      }
      readonly devDependencies?: Readonly<Record<string, string>>
    }
    expect(pkg.capabilities.version).toBe(2)
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    for (const name of ["@opencode/client", "@opencode/plugin", "@opencode/sdk"]) {
      expect(pkg.devDependencies?.[name]).toBe("2.6.7")
    }
  })

  test("the package is private, describes itself in house style and takes the contract over HTTPS", () => {
    const pkg = JSON.parse(read("package.json")) as {
      readonly version?: string
      readonly private?: boolean
      readonly description?: string
      readonly devDependencies?: Readonly<Record<string, string>>
    }
    expect(pkg.version).toBe("0.0.9")
    expect(pkg.private).toBe(true)
    const description = pkg.description ?? ""
    expect(description.length).toBeGreaterThan(0)
    expect(description.length).toBeLessThanOrEqual(120)
    expect(description.endsWith("."), "the description ends with a full stop").toBe(false)
    expect(description).not.toContain("\u2014")
    expect(pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3",
    )
    const lock = JSON.parse(read("package-lock.json")) as {
      readonly packages?: Readonly<Record<string, { readonly resolved?: string }>>
    }
    expect(lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#cccf84a31421717b335bde9f7d06bf86e5a863ec",
    )
  })

  test("the pages that name the contract pin agree with package.json and package-lock.json", () => {
    const pkg = JSON.parse(read("package.json")) as { readonly devDependencies?: Readonly<Record<string, string>> }
    const pin = pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? ""
    const tag = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u.exec(
      pin,
    )?.[1]
    const pinCommit = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#([0-9a-f]{40})$/u.exec(pin)?.[1]
    expect(tag ?? pinCommit, "package.json does not pin the contract to a release tag or commit").toBeDefined()
    const lock = JSON.parse(read("package-lock.json")) as {
      readonly packages?: Readonly<Record<string, { readonly resolved?: string }>>
    }
    const resolved = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? ""
    const commit = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#([0-9a-f]{40})$/u.exec(resolved)?.[1]
    expect(commit, "package-lock.json does not resolve the contract over git+https at a commit").toBeDefined()
    for (const page of ["README.md", "docs/reference/contract.md", "docs/development/testing.md"]) {
      const text = read(page)
      if (tag !== undefined) expect(text, `${page} does not name v${tag}`).toContain(`v${tag}`)
      expect(text, `${page} does not name commit ${commit}`).toContain(commit)
    }
  })

  test("AGENTS.md points at the contract's reference pages", () => {
    const text = read("AGENTS.md")
    expect(text).toContain("plugin-contract/blob/master/docs/reference/plugin-standard.md")
    expect(text).toContain("plugin-contract/blob/master/docs/reference/contract.md")
  })

  test("the organisation's defaults are not copied here", () => {
    for (const path of ORG_DEFAULTS) expect(existsSync(join(root, path)), `${path} is an organisation default`).toBe(false)
  })

  test("every install pin names the package version's release tag", () => {
    const version = (JSON.parse(read("package.json")) as { readonly version: string }).version
    const tag = releaseTag(version)
    let pins = 0
    for (const page of ["README.md", ...docsPages()]) {
      for (const match of read(page).matchAll(/github:we-the-rebel-alliance\/specter-plugin#((?:beta-)?v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gu)) {
        pins += 1
        expect(match[1], `${page} pins #${match[1]}`).toBe(tag)
      }
    }
    expect(pins, "no page names the release tag a consumer pins").toBeGreaterThan(0)
  })
})
