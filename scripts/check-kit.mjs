// Runs plugin-kit's check with T1 limited to the manifest's tested hosts. This release declares tested: [], so
// T0, the fixture, generated docs, forbidden patterns, the doc file set and the bundled-kit checks run without a
// synthetic host fixture.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { loadConformance } from "@we-the-rebel-alliance/plugin-contract/kit"

const root = process.cwd()
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const tested = pkg.capabilities.plugin.host.tested
const conformance = {
  async runConformance(dir, options = {}) {
    const runner = await loadConformance()
    return runner.runConformance(dir, { ...options, hosts: tested })
  },
}
const context = {
  dir: root,
  io: { stdout: (text) => process.stdout.write(text), stderr: (text) => process.stderr.write(text) },
  conformance: async () => conformance,
  git: async () => ({ code: 1, stdout: "", stderr: "" }),
  now: () => new Date(),
  json: false,
}
const { checkPlugin } = await import("@we-the-rebel-alliance/plugin-contract/kit")
const findings = await checkPlugin(context)
for (const finding of findings) console.error(`${finding.level} ${finding.id} ${finding.path ?? ""}: ${finding.message}`)
const errors = findings.filter((finding) => finding.level === "error")
console.log(`kit: ${errors.length === 0 ? "ok" : "failed"} (${errors.length} errors, ${findings.length - errors.length} warnings)`)
process.exitCode = errors.length === 0 ? 0 : 1
