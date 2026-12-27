// The packed tarball: what a person installs is the release tag's package, so the pack must carry the built server entry,
// the skills, the presentation sidecar and the icons, and a clean install of the tarball must import its server entry.
// Run with Bun after `npm run bundle`.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = fileURLToPath(new URL("../../", import.meta.url))
const scratch = mkdtempSync(join(realpathSync(tmpdir()), "specter-pack-"))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Runs one command and returns its output, failing the test on a non-zero exit. */
function run(command: string[], cwd = root) {
  const answer = Bun.spawnSync(command, { cwd, stdout: "pipe", stderr: "pipe" })
  if (answer.exitCode !== 0) throw new Error(`${command.join(" ")} failed: ${answer.stderr.toString()}`)
  return answer.stdout.toString()
}

describe("the packed plugin", () => {
  test("carries the server entry, skills, presentation and icons and installs cleanly from its tarball", async () => {
    const packs = join(scratch, "packs")
    mkdirSync(packs, { recursive: true })
    run(["npm", "pack", "--ignore-scripts", "--pack-destination", packs])
    const tarballs = [...new Bun.Glob("*.tgz").scanSync(packs)]
    expect(tarballs).toHaveLength(1)
    const tarball = join(packs, tarballs[0]!)
    expect(tarballs[0]).toMatch(/^we-the-rebel-alliance-specter-plugin-0\.0\.0-beta\.[12]\.tgz$/)
    const digest = createHash("sha256").update(readFileSync(tarball)).digest("hex")
    expect(digest).toMatch(/^[0-9a-f]{64}$/)

    // A clean prefix outside the checkout installs the packed bytes; only the host module comes from the dev dependency.
    const clean = join(scratch, "clean")
    mkdirSync(join(clean, "node_modules", "@opencode"), { recursive: true })
    run(["npm", "install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", "--no-package-lock", "--prefix", clean, tarball], clean)
    symlinkSync(join(root, "node_modules", "@opencode", "plugin"), join(clean, "node_modules", "@opencode", "plugin"), "dir")
    const dir = join(clean, "node_modules", "@we-the-rebel-alliance", "specter-plugin")
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string
      version: string
      exports: Record<string, string>
      dependencies?: unknown
    }
    expect(manifest.name).toBe("@we-the-rebel-alliance/specter-plugin")
    expect(manifest.version).toBe("0.0.0-beta.2")
    expect(manifest.exports["./server"]).toBe("./dist/index.js")
    expect(manifest.exports["./package.json"]).toBe("./package.json")
    expect(manifest.exports["./presentation.v1.json"]).toBe("./presentation.v1.json")
    expect(manifest.exports["./icon.svg"]).toBe("./assets/icon.svg")
    expect(manifest.dependencies).toBeUndefined()
    for (const file of [
      "dist/index.js",
      "presentation.v1.json",
      "skills/specter/SKILL.md",
      "skills/specter-write/SKILL.md",
      "assets/icon.svg",
      "assets/icon-128.png",
      "assets/icon-256.png",
      "README.md",
      "LICENSE",
      "NOTICE",
    ]) {
      expect(existsSync(join(dir, file)), file).toBe(true)
    }
    for (const absent of ["src", "test", "scripts", "fixtures", "node_modules"]) expect(existsSync(join(dir, absent)), absent).toBe(false)

    // The bundle's only imports are the host's and Node's built-ins; everything else is bundled.
    const bundle = readFileSync(join(dir, "dist/index.js"), "utf8")
    expect(bundle).not.toContain("@we-the-rebel-alliance/plugin-contract/bin")
    const bare = [...bundle.matchAll(/from\s*["']([^"']+)["']/g)].map((match) => match[1]!).filter((specifier) => !specifier.startsWith("node:") && !specifier.startsWith("."))
    expect(bare.every((specifier) => specifier === "@opencode/plugin" || specifier.startsWith("@opencode/plugin/"))).toBe(true)

    // Import the installed server entry the way OpenCode resolves `./server`; its manifest read is relative to the package.
    const loaded = (await import(pathToFileURL(join(dir, "dist/index.js")).href)) as { default?: { id?: string; setup?: unknown } }
    expect(loaded.default?.id).toBe("specter")
    expect(typeof loaded.default?.setup).toBe("function")
  }, 120_000)
})
