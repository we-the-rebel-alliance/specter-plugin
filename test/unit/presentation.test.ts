// The presentation sidecar and the host-owned connection screen: neutral and alternate-brand reviews, requested versus
// granted scopes, callback and verification states, and wrong-account or changed-alias refusals. All inputs are
// synthetic; no account, credential or provider request is involved.
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { connectionPage, connectionView, parsePresentation } from "@we-the-rebel-alliance/plugin-contract/presentation"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"

interface ScreenFixture {
  readonly target: Record<string, string>
  readonly cases: readonly {
    readonly name: string
    readonly input: Record<string, unknown>
    readonly expect: {
      readonly stage: string
      readonly title?: string
      readonly brand?: string
      readonly access?: readonly { readonly scope: string; readonly description: string }[]
    }
  }[]
}

const root = fileURLToPath(new URL("../../", import.meta.url))
const raw = JSON.parse(readFileSync(`${root}presentation.v1.json`, "utf8")) as unknown
const presentation = parsePresentation(raw, manifest)
const fixture = JSON.parse(readFileSync(`${root}fixtures/presentation.json`, "utf8")) as ScreenFixture
const icon = "data:image/png;base64," + readFileSync(`${root}assets/icon-128.png`).toString("base64")

describe("the presentation sidecar and connection screens", () => {
  test("the sidecar is v1, matches the manifest, names the requested scope and ships its icons", () => {
    expect(presentation.schemaVersion).toBe(1)
    expect(presentation.provider).toEqual({ id: manifest.plugin.name, label: manifest.plugin.title })
    expect(presentation.connection?.accountLabel).toBe("Specter account")
    expect(presentation.connection?.instructions).toContain("separate team API key")
    expect(presentation.connection?.instructions).toContain("follow OpenCode's permission rules under access all")
    expect(Object.keys(presentation.connection?.scopeDescriptions ?? {})).toEqual(["openid"])
    expect(presentation.connection?.scopeDescriptions?.["openid"]).toMatch(/Specter sign-in identity/)
  })

  test("every screen fixture resolves to its expected stage and access", () => {
    for (const item of fixture.cases) {
      const view = connectionView({ presentation, providerIcon: icon, ...(item.input as object) } as never)
      expect(view.stage, item.name).toBe(item.expect.stage)
      if (item.expect.title !== undefined) expect(view.title, item.name).toBe(item.expect.title)
      if (item.expect.access !== undefined) expect(view.access, item.name).toEqual(item.expect.access)
    }
  })

  test("the neutral page carries the provider copy and escapes unknown scope text, with no brand or active content", () => {
    const review = fixture.cases[0]!
    const html = connectionPage({ presentation, providerIcon: icon, ...(review.input as object) } as never)
    expect(html).toContain(icon)
    expect(html).toContain("Confirm your Specter sign-in identity for this account alias.")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(html).not.toContain("<script>")
    expect(html).not.toMatch(/<form\b/i)
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toContain("Field Atlas")
    expect(html).not.toContain("Orchard Desk")
  })

  test("alternate brands appear only in their own screen and escape their copy", () => {
    for (const item of fixture.cases.filter((entry) => entry.expect.brand !== undefined)) {
      const input = { ...(item.input as Record<string, unknown>) }
      const html = connectionPage({ presentation, providerIcon: icon, ...input } as never)
      expect(html, item.name).toContain(item.expect.brand!)
      for (const other of fixture.cases.filter((entry) => entry.expect.brand !== undefined && entry.expect.brand !== item.expect.brand)) {
        expect(html, `${item.name} must not show ${other.expect.brand}`).not.toContain(other.expect.brand!)
      }
    }
    const escaped = connectionPage({
      presentation,
      providerIcon: icon,
      stage: "review",
      brand: { name: "<Field & Atlas>", accent: "#3454bc" },
    })
    expect(escaped).toContain("&lt;Field &amp; Atlas&gt;")
    expect(escaped).not.toContain("<Field & Atlas>")
  })

  test("wrong-account and changed-alias evidence never render as connected", () => {
    const wrong = fixture.cases.filter((item) => item.expect.stage === "failed")
    expect(wrong.map((item) => item.name)).toEqual(["wrong account observation fails", "changed alias observation fails"])
    for (const item of wrong) {
      const view = connectionView({ presentation, providerIcon: icon, ...(item.input as object) } as never)
      expect(view.stage, item.name).toBe("failed")
      expect(view.access, item.name).toEqual([])
    }
  })
})
