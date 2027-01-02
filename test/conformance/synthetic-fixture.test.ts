import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticFetchRequest,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { appendFileSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import {
  createFixture,
  createSpecterFixtureInputs,
  createSpecterFixtureState,
  SPECTER_ACCOUNTS,
  SPECTER_FIXTURE_SINCE,
  SPECTER_REST_ORIGIN,
  SPECTER_SERVER_DATE,
  SPECTER_TEAM_KEY,
  specterFixtureFetch,
  validateSpecterFixtureState,
  type CreateFixtureControls,
  type SpecterFixtureState,
} from "./synthetic-fixture.js"

const API_KEY_NAME = ["x", "api", "key"].join("-")
const AUTHORIZATION_NAME = ["authorization"].join("")

interface Attempt {
  readonly method: string
  readonly url: string
  readonly status: number | undefined
  readonly errorCode: string | undefined
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { [API_KEY_NAME]: SPECTER_TEAM_KEY, ...extra }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value
  for (const child of Object.values(value)) deepFreeze(child)
  Object.freeze(value)
  return value
}

type ConformanceModule = typeof import("@we-the-rebel-alliance/plugin-contract/conformance")
type ObserveRealFixture = (fixture: unknown) => { readonly serialized: Record<string, unknown>; readonly adapters: Record<string, unknown> }

interface LoadedConformanceGraph {
  readonly mod: ConformanceModule
  readonly observe?: ObserveRealFixture
  readonly cleanup: () => void
}

interface PreFactoryReference {
  readonly publicFixture: Readonly<Record<string, unknown>>
  readonly serialized: Readonly<Record<string, unknown>>
  readonly adapters: Readonly<Record<string, unknown>>
}

async function loadConformanceGraph(instrument: boolean): Promise<LoadedConformanceGraph> {
  const require = createRequire(import.meta.url)
  const packageRoot = dirname(require.resolve("@we-the-rebel-alliance/plugin-contract/package.json"))
  const copy = mkdtempSync(join(tmpdir(), instrument ? "specter-observed-conformance-" : "specter-clean-conformance-"))
  let entry: string | undefined
  try {
    cpSync(join(packageRoot, "package.json"), join(copy, "package.json"))
    cpSync(join(packageRoot, "dist"), join(copy, "dist"), { recursive: true })
    if (instrument) {
      const chunks = join(copy, "dist", "chunks")
      const entries = readdirSync(chunks)
        .filter((name) => name.endsWith(".js"))
        .map((name) => join(chunks, name))
        .filter((file) => readFileSync(file, "utf8").includes("function serializeSyntheticFixture("))
      expect(entries).toHaveLength(1)
      entry = entries[0]!
      appendFileSync(entry, "\nexport { serializeSyntheticFixture as observeRealFixture }\n")
    }
    const mod = (await import(/* @vite-ignore */ pathToFileURL(join(copy, "dist", "conformance.js")).href)) as ConformanceModule
    let observe: ObserveRealFixture | undefined
    if (entry !== undefined) {
      const instrumented = (await import(/* @vite-ignore */ pathToFileURL(entry).href)) as { observeRealFixture?: ObserveRealFixture }
      observe = instrumented.observeRealFixture
      expect(typeof observe).toBe("function")
    }
    return { mod, observe, cleanup: () => rmSync(copy, { recursive: true, force: true }) }
  } catch (error) {
    rmSync(copy, { recursive: true, force: true })
    throw error
  }
}

function referenceFromSpec(spec: Record<string, unknown>): PreFactoryReference {
  const plugin = spec["plugin"]
  const accounts = structuredClone(spec["accounts"] ?? [])
  const state = structuredClone(spec["state"] ?? {})
  const inputs = structuredClone(spec["inputs"] ?? {})
  const expectedEffects = structuredClone(spec["expectedEffects"] ?? {})
  const uncertain = spec["uncertain"] === undefined ? undefined : structuredClone(spec["uncertain"])
  const mcp = spec["mcp"]
  const mcpRecord = typeof mcp === "object" && mcp !== null ? (mcp as Record<string, unknown>) : undefined
  const mcpTools = structuredClone(mcpRecord?.["tools"] ?? [])
  const fetch = spec["fetch"]
  const answerAsk = spec["answerAsk"]
  const mcpCall = mcpRecord?.["call"]
  const publicFixture = {
    kind: "synthetic-provider-fixture",
    plugin,
    accounts,
    state,
    inputs,
    expectedEffects,
    ...(uncertain === undefined ? {} : { uncertain }),
  }
  const serialized = {
    plugin,
    accounts,
    state,
    inputs,
    expectedEffects,
    ...(uncertain === undefined ? {} : { uncertain }),
    mcpTools,
    hasFetch: fetch !== undefined,
    hasAnswerAsk: answerAsk !== undefined,
    hasMcp: mcp !== undefined,
    hasMcpCall: mcpCall !== undefined,
  }
  const adapters: Record<string, unknown> = {}
  if (fetch !== undefined) adapters.fetch = fetch
  if (answerAsk !== undefined) adapters.answerAsk = answerAsk
  if (mcpCall !== undefined) adapters.mcpCall = mcpCall
  return deepFreeze({ publicFixture, serialized, adapters })
}

function assertObservedFixture(fixture: unknown, reference: PreFactoryReference, observe: ObserveRealFixture, graph: ConformanceModule): void {
  if (!graph.isTrustedSyntheticFixture(fixture)) throw new Error("the returned fixture is not trusted by its matching public verifier")
  const observed = observe(fixture)
  if (!isDeepStrictEqual(observed.serialized, reference.serialized)) throw new Error("the retained serialized fixture data was substituted")
  const expectedAdapterNames = Object.keys(reference.adapters).sort()
  const observedAdapterNames = Object.keys(observed.adapters).sort()
  if (!isDeepStrictEqual(observedAdapterNames, expectedAdapterNames)) throw new Error("the retained adapter set was substituted")
  for (const name of expectedAdapterNames) {
    if (observed.adapters[name] !== reference.adapters[name]) throw new Error(`the retained ${name} adapter was substituted`)
  }
}

function fixtureWithControls(base: SyntheticProviderFixture, options: unknown, mcpStatus: unknown, include = true): SyntheticProviderFixture {
  const copy: Record<string, unknown> = { ...base }
  if (include) {
    copy["options"] = structuredClone(options)
    copy["mcpStatus"] = structuredClone(mcpStatus)
  }
  return deepFreeze(copy) as unknown as SyntheticProviderFixture
}

function harness(state: SpecterFixtureState = createSpecterFixtureState()) {
  const attempts: Attempt[] = []
  const effects: unknown[] = []
  const context: SyntheticProviderContext = {
    state: state as unknown as Record<string, unknown>,
    credentials: {},
    recordEffect: (effect) => effects.push(effect),
  }
  const raw = (method: string, path: string, headers: Record<string, string> = {}, body = "", origin = SPECTER_REST_ORIGIN): SyntheticFetchRequest => {
    const text = body
    let json: unknown
    if (text.trim() !== "") {
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
    }
    return {
      url: path.startsWith("http") ? path : `${origin}${path}`,
      method,
      headers: { accept: "application/json", "user-agent": "specter-plugin", ...headers },
      body: text,
      json,
    }
  }
  const call = (request: SyntheticFetchRequest) => {
    const before = JSON.stringify(state)
    const answer = specterFixtureFetch(request, context)
    expect(JSON.stringify(state)).toBe(before)
    const body = typeof answer.body === "object" && answer.body !== null ? (answer.body as Record<string, unknown>) : undefined
    attempts.push({
      method: request.method,
      url: request.url,
      status: answer.status,
      errorCode: typeof body?.["errorCode"] === "string" ? body["errorCode"] : undefined,
    })
    return answer
  }
  const valid = (method: string, path: string, body = "", headers: Record<string, string> = {}) =>
    call(raw(method, path, authHeaders(headers), body))
  return { attempts, effects, state, context, raw, call, valid }
}

describe("the Specter programmatic synthetic provider fixture", () => {
  test("is trusted through the default and the public factories with immutable accounts, frozen descriptors and independent state", async () => {
    const fixture = createFixture()
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.plugin).toBe("specter")
    expect(fixture.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.accounts.map((account) => account.credential)).toEqual(["synthetic-specter-work", "synthetic-specter-personal"])
    expect(SPECTER_ACCOUNTS).toHaveLength(2)
    expect(Object.isFrozen(SPECTER_ACCOUNTS)).toBe(true)
    expect(SPECTER_ACCOUNTS.every((account) => Object.isFrozen(account))).toBe(true)
    expect(() => (SPECTER_ACCOUNTS as unknown as { push(value: unknown): void }).push({ alias: "extra" })).toThrow()
    expect(() => {
      ;(SPECTER_ACCOUNTS[0] as { alias: string }).alias = "changed"
    }).toThrow()
    const afterMutationAttempt = createFixture()
    expect(afterMutationAttempt.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(fixture.expectedEffects).toEqual({})
    expect(isTrustedSyntheticFixture({ ...fixture })).toBe(false)
    expect(Object.isFrozen(fixture.state)).toBe(true)

    const firstState = createSpecterFixtureState()
    const secondState = createSpecterFixtureState()
    firstState.savedResults["5432"]!.push({ company_id: "hedgehog-co", added_at: "2026-12-31T09:00:04.000Z" })
    firstState.credits["used"] = 20
    expect(secondState.savedResults["5432"]).toHaveLength(3)
    expect(secondState.credits["used"]).toBe(10)
    expect(createSpecterFixtureState().savedResults["5432"]).toHaveLength(3)
    expect(createSpecterFixtureInputs()).not.toBe(createSpecterFixtureInputs())

    const clean = await loadConformanceGraph(false)
    const probe = await loadConformanceGraph(true)
    try {
      expect(clean.mod.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(probe.mod.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(probe.mod.syntheticProviderFixture).not.toBe(clean.mod.syntheticProviderFixture)
      expect(probe.observe).toBeDefined()

      const cleanFixture = createFixture(clean.mod.syntheticProviderFixture as never)
      expect(clean.mod.isTrustedSyntheticFixture(cleanFixture)).toBe(true)
      expect(isTrustedSyntheticFixture(cleanFixture)).toBe(false)
      expect(probe.mod.isTrustedSyntheticFixture(cleanFixture)).toBe(false)
      expect(cleanFixture).toEqual(fixture)

      const controls: CreateFixtureControls = {
        options: { dailyCreditLimit: 7, requestTimeoutMs: 9000 },
        mcpStatus: {
          "specter-work": { status: "needs_auth", error: "synthetic sign-in required" },
          "specter-personal": { status: "connected" },
        },
      }
      const controlsSnapshot = JSON.stringify(controls)
      let factoryCalls = 0
      let factoryArity = 0
      let capturedSpec: Record<string, unknown> | undefined
      let preFactoryReference: PreFactoryReference | undefined
      const factory = function (spec: SyntheticProviderFixtureSpec) {
        factoryCalls += 1
        factoryArity = arguments.length
        capturedSpec = spec as unknown as Record<string, unknown>
        preFactoryReference = referenceFromSpec(capturedSpec)
        return probe.mod.syntheticProviderFixture(spec)
      }
      const injected = createFixture(factory as never, controls)
      const reference = preFactoryReference!
      expect(factoryCalls).toBe(1)
      expect(factoryArity).toBe(1)
      expect(probe.mod.isTrustedSyntheticFixture(injected)).toBe(true)
      expect(isTrustedSyntheticFixture(injected)).toBe(false)
      expect(clean.mod.isTrustedSyntheticFixture(injected)).toBe(false)
      expect(injected).not.toBe(fixture)
      expect(injected).toEqual(reference.publicFixture)
      expect(capturedSpec).toBeDefined()
      expect(capturedSpec).toEqual(
        expect.objectContaining({
          plugin: reference.publicFixture["plugin"],
          accounts: reference.publicFixture["accounts"],
          state: reference.publicFixture["state"],
          inputs: reference.publicFixture["inputs"],
          expectedEffects: reference.publicFixture["expectedEffects"],
          options: controls.options,
          mcpStatus: controls.mcpStatus,
          fetch: specterFixtureFetch,
        }),
      )
      expect(Object.keys(capturedSpec!).sort()).toEqual(["accounts", "expectedEffects", "fetch", "inputs", "mcpStatus", "options", "plugin", "state"])
      expect(typeof capturedSpec!["fetch"]).toBe("function")
      expect(capturedSpec!["fetch"]).toBe(specterFixtureFetch)
      expect(injected).toStrictEqual(reference.publicFixture)

      const observed = probe.observe!(injected)
      assertObservedFixture(injected, reference, probe.observe!, probe.mod)
      expect(observed.serialized).toMatchObject({
        plugin: "specter",
        mcpTools: [],
        hasFetch: true,
        hasAnswerAsk: false,
        hasMcp: false,
        hasMcpCall: false,
      })
      expect(observed.adapters).toEqual({ fetch: specterFixtureFetch })
      const retainedFetch = observed.adapters["fetch"] as typeof specterFixtureFetch
      expect(retainedFetch).toBe(specterFixtureFetch)
      const callbackState = createSpecterFixtureState()
      const callbackEffects: unknown[] = []
      const callbackContext: SyntheticProviderContext = {
        state: callbackState as unknown as Record<string, unknown>,
        credentials: {},
        recordEffect: (effect) => callbackEffects.push(effect),
      }
      const referenceState = reference.publicFixture["state"] as SpecterFixtureState
      const answer = retainedFetch({ url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: authHeaders(), body: "", json: undefined }, callbackContext)
      expect(answer.status).toBe(200)
      expect(answer.body).toEqual(referenceState.searches)
      expect(callbackState).toEqual(referenceState)
      expect(callbackEffects).toEqual([])
      const refused = retainedFetch(
        { url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: { [API_KEY_NAME]: "synthetic-wrong-team" }, body: "", json: undefined },
        callbackContext,
      )
      expect(refused.status).toBe(401)
      expect(callbackState).toEqual(referenceState)
      expect(callbackEffects).toEqual([])

      const emptyControls = createFixture(((spec: SyntheticProviderFixtureSpec) => fixtureWithControls(probe.mod.syntheticProviderFixture(spec), {}, {}, true)) as never)
      const emptyControlsFields = emptyControls as unknown as { options?: unknown; mcpStatus?: unknown }
      expect(emptyControlsFields.options).toEqual({})
      expect(emptyControlsFields.mcpStatus).toEqual({})
      expect(Object.isFrozen(emptyControlsFields.options)).toBe(true)
      expect(Object.isFrozen(emptyControlsFields.mcpStatus)).toBe(true)
      const matchingControls = createFixture(
        ((spec: SyntheticProviderFixtureSpec) => fixtureWithControls(probe.mod.syntheticProviderFixture(spec), structuredClone(controls.options), structuredClone(controls.mcpStatus), true)) as never,
        controls,
      )
      const matchingControlsFields = matchingControls as unknown as { options?: unknown; mcpStatus?: unknown }
      expect(matchingControlsFields.options).toEqual(controls.options)
      expect(matchingControlsFields.mcpStatus).toEqual(controls.mcpStatus)
      expect(() =>
        createFixture(((spec: SyntheticProviderFixtureSpec) => fixtureWithControls(probe.mod.syntheticProviderFixture(spec), { unrelated: true }, {}, true)) as never),
      ).toThrow(/SPECTER_FIXTURE_INVALID/)
      expect(() =>
        createFixture(
          ((spec: SyntheticProviderFixtureSpec) => fixtureWithControls(probe.mod.syntheticProviderFixture(spec), structuredClone(controls.options), { unrelated: true }, true)) as never,
          controls,
        ),
      ).toThrow(/SPECTER_FIXTURE_INVALID/)
      expect(() =>
        createFixture(((spec: SyntheticProviderFixtureSpec) => {
          const value = probe.mod.syntheticProviderFixture(spec)
          return deepFreeze({ ...value, options: {} }) as unknown as SyntheticProviderFixture
        }) as never),
      ).toThrow(/SPECTER_FIXTURE_INVALID/)
      expect(() =>
        createFixture(((spec: SyntheticProviderFixtureSpec) => {
          const value = probe.mod.syntheticProviderFixture(spec)
          return Object.freeze({ ...value, options: {}, mcpStatus: {} }) as unknown as SyntheticProviderFixture
        }) as never),
      ).toThrow(/SPECTER_FIXTURE_INVALID/)

      const getterCalls = { count: 0 }
      const returnedMutations: Array<[string, (value: SyntheticProviderFixture) => unknown]> = [
        ["mutable state", (value) => Object.freeze({ ...value, state: { ...value.state } })],
        [
          "accessor plugin",
          (value) => {
            const copy = { ...value }
            Object.defineProperty(copy, "plugin", {
              enumerable: true,
              configurable: false,
              get() {
                getterCalls.count += 1
                return "specter"
              },
            })
            return Object.freeze(copy)
          },
        ],
        [
          "hidden symbol",
          (value) => {
            const copy = { ...value }
            Object.defineProperty(copy, Symbol("hidden"), { value: true, enumerable: false, configurable: false, writable: false })
            return Object.freeze(copy)
          },
        ],
        [
          "hidden uncertain",
          (value) => {
            const copy = { ...value }
            Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "unexpected_probe" }), enumerable: false, configurable: false, writable: false })
            return Object.freeze(copy)
          },
        ],
        ["extra field", (value) => deepFreeze({ ...value, extra: null })],
        ["extra undefined", (value) => Object.freeze({ ...value, uncertain: undefined })],
        ["nested undefined", (value) => Object.freeze({ ...value, inputs: deepFreeze({ ...value.inputs, extra: undefined }) })],
        ["kind replacement", (value) => deepFreeze({ ...value, kind: "replacement" })],
        ["null accounts", (value) => deepFreeze({ ...value, accounts: null })],
        ["options only", (value) => deepFreeze({ ...value, options: {} })],
        ["unexpected options", (value) => deepFreeze({ ...value, options: { unrelated: true }, mcpStatus: {} })],
        ["unexpected mcpStatus", (value) => deepFreeze({ ...value, options: {}, mcpStatus: { unrelated: true } })],
      ]
      for (const [name, mutate] of returnedMutations) {
        expect(
          () =>
            createFixture(((spec: SyntheticProviderFixtureSpec) => {
              const value = probe.mod.syntheticProviderFixture(spec)
              return mutate(value) as SyntheticProviderFixture
            }) as never),
          name,
        ).toThrow(/SPECTER_FIXTURE_INVALID/)
      }
      expect(getterCalls.count).toBe(0)

      const hiddenSubstitutions: Array<[string, "caller" | "public", (spec: Record<string, unknown>) => SyntheticProviderFixture]> = [
        ["callbacks", "caller", (spec) => probe.mod.syntheticProviderFixture({ ...spec, fetch: () => ({ status: 200, body: {} }) } as never)],
        ["missing callback", "caller", (spec) => {
          const withoutFetch = { ...spec }
          delete withoutFetch["fetch"]
          return probe.mod.syntheticProviderFixture(withoutFetch as never)
        }],
        ["tools", "caller", (spec) => probe.mod.syntheticProviderFixture({ ...spec, mcp: { tools: [{ name: "unexpected_probe" }] } } as never)],
        ["clone", "caller", (spec) => Object.freeze({ ...probe.mod.syntheticProviderFixture(spec as never) }) as unknown as SyntheticProviderFixture],
        ["other module", "caller", (spec) => clean.mod.syntheticProviderFixture(spec as never)],
        ["other plugin", "public", (spec) => probe.mod.syntheticProviderFixture({ ...spec, plugin: "other-plugin" } as never)],
        [
          "changed event limit",
          "public",
          (spec) => {
            const inputs = structuredClone(spec["inputs"]) as Record<string, Record<string, unknown>>
            inputs["events_list"] = { ...inputs["events_list"]!, limit: 5 }
            return probe.mod.syntheticProviderFixture({ ...spec, inputs } as never)
          },
        ],
        ["uncertainty", "public", (spec) => probe.mod.syntheticProviderFixture({ ...spec, uncertain: { method: "unexpected_probe" } } as never)],
        [
          "ownership",
          "public",
          (spec) => {
            const accounts = [...((spec["accounts"] as readonly unknown[] | undefined) ?? []), { alias: "unrelated", profile: {} }]
            return probe.mod.syntheticProviderFixture({ ...spec, accounts } as never)
          },
        ],
      ]
      for (const [name, side, substitute] of hiddenSubstitutions) {
        let originalSpec: Record<string, unknown> | undefined
        let reference: PreFactoryReference | undefined
        const substitutedFactory = (spec: SyntheticProviderFixtureSpec) => {
          originalSpec = spec as unknown as Record<string, unknown>
          reference = referenceFromSpec(originalSpec)
          return substitute(originalSpec)
        }
        let returned: SyntheticProviderFixture | undefined
        let caught: unknown
        try {
          returned = createFixture(substitutedFactory as never)
          assertObservedFixture(returned, reference!, probe.observe!, probe.mod)
        } catch (error) {
          caught = error
        }
        expect(caught, `${name} combined process fails`).toBeDefined()
        if (side === "caller") expect(returned, `${name} public validation accepts only the hidden substitution`).toBeDefined()
        else expect(returned, `${name} public validation refuses the substituted result`).toBeUndefined()
        expect(originalSpec, `${name} original spec`).toBeDefined()
        expect(originalSpec!["fetch"]).toBe(specterFixtureFetch)
        expect(originalSpec!["plugin"]).toBe("specter")
        expect(originalSpec!["accounts"]).toEqual(reference!.publicFixture["accounts"])
        expect(originalSpec!["state"]).toEqual(reference!.publicFixture["state"])
        expect(originalSpec!["inputs"]).toEqual(reference!.publicFixture["inputs"])
        expect(originalSpec!["expectedEffects"]).toEqual(reference!.publicFixture["expectedEffects"])
      }
      expect(JSON.stringify(controls)).toBe(controlsSnapshot)
      ;(controls.options as Record<string, unknown>)["dailyCreditLimit"] = 99
      expect(capturedSpec!["options"]).toEqual({ dailyCreditLimit: 7, requestTimeoutMs: 9000 })
      expect(JSON.stringify(controls)).not.toBe(controlsSnapshot)
    } finally {
      clean.cleanup()
      probe.cleanup()
    }
  })

  test("supplies exact positive inputs for every own method without inventing provider mutations", () => {
    const fixture = createFixture()
    const ownMethods = Object.keys(manifest.methods).sort()
    expect(Object.keys(fixture.inputs).sort()).toEqual(ownMethods)
    expect(fixture.expectedEffects).toEqual({})
    expect(createSpecterFixtureInputs()).toEqual(fixture.inputs)
    expect(fixture.inputs["accounts_add"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["accounts_remove"]).toEqual({ alias: "a0123456789ab" })
    expect(fixture.inputs["events_list"]).toMatchObject({ source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE })
    expect(fixture.inputs["get_company"]).toEqual({ id: "hedgehog-co" })
    expect(fixture.inputs["saved_search_results"]).toEqual({ searchId: "5432" })
    expect(fixture.inputs["companies_snapshot"]).toMatchObject({ searchId: "5432" })
    expect(fixture.inputs["search_companies"]).toEqual({ domains: ["hedgehog.example"] })
  })

  test("serves exact independent state and honours watermarks and retention without changing state or recording effects", () => {
    const session = harness()
    const before = JSON.stringify(session.state)

    const credits = session.valid("GET", "/api/v1/organization/credits")
    expect(credits.status).toBe(200)
    expect(credits.headers).toMatchObject({ date: SPECTER_SERVER_DATE, "x-request-id": "specter-fixture" })
    expect(credits.body).toEqual(session.state.credits)

    const searches = session.valid("GET", "/api/v1/searches")
    expect(searches.status).toBe(200)
    expect(searches.body).toEqual(session.state.searches)

    const resolved = session.valid(
      "POST",
      "/api/v1/companies/resolve",
      JSON.stringify({ to_resolve: [{ domain: "otter.example" }, { domain: "hedgehog.example" }, { domain: "unknown.example" }] }),
    )
    expect(resolved.status).toBe(200)
    expect(resolved.body).toEqual([
      { query: { domain: "otter.example" }, matches: [{ id: "otter-co", name: "Otter & Co", domain: "otter.example", hq: { city: "Lisbon", country: "PT" }, founded_year: 2017, match_confidence: 1 }] },
      { query: { domain: "hedgehog.example" }, matches: [{ id: "hedgehog-co", name: "Hedgehog Labs", domain: "hedgehog.example", hq: { city: "Bristol", country: "GB" }, founded_year: 2019, match_confidence: 1 }] },
      { query: { domain: "unknown.example" }, matches: [] },
    ])

    const company = session.valid("GET", "/api/v1/companies/hedgehog-co")
    expect(company.status).toBe(200)
    expect(company.body).toEqual(session.state.companies["hedgehog-co"])
    expect(session.valid("GET", "/api/v1/companies/missing-co").status).toBe(404)

    const all = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=25")
    expect((all.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co", "badger-co"])
    const first = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2")
    expect((first.body as { id: string }[]).map((item) => item.id)).toEqual(["hedgehog-co", "otter-co"])
    const second = session.valid("GET", "/api/v1/searches/companies/5432/results?page=1&limit=2")
    expect((second.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const empty = session.valid("GET", "/api/v1/searches/companies/5432/results?page=2&limit=2")
    expect(empty.body).toEqual([])
    const other = session.valid("GET", "/api/v1/searches/companies/7788/results?page=0&limit=25")
    expect((other.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    expect(session.valid("GET", "/api/v1/searches/companies/9999/results").status).toBe(404)

    const sinceMiddle = session.valid("GET", "/api/v1/searches/companies/5432/results?page=0&limit=25&new_results_after=2026-12-31T09%3A00%3A01.000Z")
    expect((sinceMiddle.body as { id: string }[]).map((item) => item.id)).toEqual(["otter-co", "badger-co"])
    const filteredPage = session.valid("GET", "/api/v1/searches/companies/5432/results?page=1&limit=1&new_results_after=2026-12-31T09%3A00%3A01.000Z")
    expect((filteredPage.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const sinceLast = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2026-12-31T09%3A00%3A02.000Z")
    expect((sinceLast.body as { id: string }[]).map((item) => item.id)).toEqual(["badger-co"])
    const sinceAfterAll = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2026-12-31T09%3A00%3A03.000Z")
    expect(sinceAfterAll.body).toEqual([])
    const future = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2030-01-01T00%3A00%3A00.000Z")
    expect(future.status).toBe(200)
    expect(future.body).toEqual([])
    const expired = session.valid("GET", "/api/v1/searches/companies/5432/results?new_results_after=2020-01-01T00%3A00%3A00.000Z")
    expect(expired.status).toBe(422)
    expect((expired.body as { errorCode: string }).errorCode).toBe("NEW_RESULTS_AFTER_BEYOND_RETENTION")

    expect(session.attempts).toHaveLength(17)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
  })

  test("validates complete independent state and refuses malformed values, ownership, duplicates and missing siblings", () => {
    const base = createSpecterFixtureState()
    expect(() => validateSpecterFixtureState(base)).not.toThrow()
    const credits = base.credits
    const creditsWithoutUsed = Object.fromEntries(Object.entries(credits).filter(([key]) => key !== "used"))
    const searches = base.searches
    const companies = base.companies
    const broken: Record<string, unknown>[] = [
      { ...base, extra: true },
      { ...base, searches: "not-an-array" },
      { ...base, searches: searches.slice(0, 2) },
      { ...base, searches: [{ ...searches[0]!, owner_id: "owner_other" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, owner_id: "owner_personal" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, name: "Substituted search" }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, query_id: "q_company_2" }, searches[1]!, searches[2]!] },
      { ...base, searches: [searches[0]!, searches[1]!, { ...searches[2]!, new_count: 1, full_count: 5 }] },
      { ...base, searches: [searches[0]!, searches[0]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, new_count: 4 }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, full_count: 4 }, searches[1]!, searches[2]!] },
      { ...base, searches: [{ ...searches[0]!, new_count: 2 }, searches[1]!, searches[2]!] },
      { ...base, savedResults: { ...base.savedResults, "5432": base.savedResults["5432"]!.slice(0, 2) } },
      {
        ...base,
        searches: [{ ...searches[0]!, new_count: 2, full_count: 2 }, searches[1]!, searches[2]!],
        savedResults: { ...base.savedResults, "5432": base.savedResults["5432"]!.slice(0, 2) },
      },
      { ...base, savedResults: { ...base.savedResults, "7788": [{ ...base.savedResults["7788"]![0]!, company_id: "hedgehog-co" }] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [base.savedResults["5432"]![2]!] } },
      {
        ...base,
        companies: {
          ...companies,
          "newco-co": { id: "newco-co", organization_name: "Newcomer Co", hq: { city: "Paris", country: "FR" }, employee_count: 12, founded_year: 2025, industry: ["Software"], last_updated: "2027-01-01" },
        },
        savedResults: {
          ...base.savedResults,
          "5432": [...base.savedResults["5432"]!, { company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" }],
        },
      },
      {
        ...base,
        companies: {
          ...companies,
          "newco-co": { id: "newco-co", organization_name: "Newcomer Co", hq: { city: "Paris", country: "FR" }, employee_count: 12, founded_year: 2025, industry: ["Software"], last_updated: "2027-01-01" },
        },
        searches: [{ ...searches[0]!, new_count: 4 }, searches[1]!, searches[2]!],
        savedResults: {
          ...base.savedResults,
          "5432": [...base.savedResults["5432"]!, { company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" }],
        },
      },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, id: "other-co" } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, organization_name: "Replaced Labs" } } },
      {
        ...base,
        companies: {
          ...companies,
          "hedgehog-co": Object.fromEntries(Object.entries(companies["hedgehog-co"]!).filter(([key]) => key !== "website")),
        },
        resolves: { "otter.example": ["otter-co"] },
      },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: 7 } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: "hedgehog.example " } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: "hedge hog.example" } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, website: { domain: "hedgehog.example", extra: "yes" } } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, employee_count: "42" } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, founded_year: -1 } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, industry: [""] } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, unknown: true } } },
      { ...base, companies: { ...companies, "hedgehog-co": { ...companies["hedgehog-co"]!, funding: { total_funding_usd: "1" } } } },
      { ...base, companies: Object.fromEntries(Object.entries(companies).filter(([id]) => id !== "badger-co")) },
      { ...base, savedResults: { "5432": base.savedResults["5432"] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [...base.savedResults["5432"]!, base.savedResults["5432"]![0]!] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [{ company_id: "missing-co", added_at: "2026-12-31T09:00:00.000Z" }] } },
      { ...base, savedResults: { ...base.savedResults, "5432": [{ company_id: "hedgehog-co", added_at: "yesterday" }] } },
      { ...base, savedResults: { ...base.savedResults, "9012": [] } },
      { ...base, resolves: { "hedgehog.example": ["hedgehog-co"] } },
      { ...base, resolves: { ...base.resolves, "otter.example": ["hedgehog-co"] } },
      { ...base, resolves: { ...base.resolves, "otter.example": ["otter-co", "otter-co"] } },
      { ...base, resolves: { ...base.resolves, "extra.example": ["badger-co"] } },
      { ...base, credits: "not-an-object" },
      { ...base, credits: creditsWithoutUsed },
      { ...base, credits: { ...credits, remaining: 123 } },
      { ...base, credits: { ...credits, daily_used: 1 } },
      { ...base, credits: { ...credits, unlimited: "no" } },
    ]
    for (const [index, state] of broken.entries()) {
      expect(() => validateSpecterFixtureState(state), `broken state ${index}`).toThrow(/SPECTER_FIXTURE_STATE_INVALID/)
      const context: SyntheticProviderContext = {
        state,
        credentials: {},
        recordEffect: () => {
          throw new Error("state validation before effect")
        },
      }
      expect(() => specterFixtureFetch({ url: `${SPECTER_REST_ORIGIN}/api/v1/searches`, method: "GET", headers: authHeaders(), body: "", json: undefined }, context)).toThrow(
        /SPECTER_FIXTURE_STATE_INVALID/,
      )
    }

    const withNewRow = createSpecterFixtureState()
    withNewRow.companies["newco-co"] = {
      id: "newco-co",
      organization_name: "Newcomer Co",
      hq: { city: "Paris", country: "FR" },
      employee_count: 12,
      founded_year: 2025,
      industry: ["Software"],
      last_updated: "2027-01-01",
    }
    withNewRow.savedResults["5432"]!.push({ company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" })
    const search5432 = withNewRow.searches.find((search) => search["id"] === 5432)!
    search5432["new_count"] = 4
    search5432["full_count"] = 4
    expect(() => validateSpecterFixtureState(withNewRow)).not.toThrow()
  })

  test("counts attempted fetches separately from application and rejects wrong credentials, host, port or method", () => {
    const session = harness()
    const before = JSON.stringify(session.state)
    const cases: [string, SyntheticFetchRequest, number, string][] = [
      ["missing key", session.raw("GET", "/api/v1/searches"), 401, "API_KEY_MISSING"],
      ["wrong key", session.raw("GET", "/api/v1/searches", { [API_KEY_NAME]: "synthetic-wrong-team" }), 401, "API_KEY_NOT_VALID"],
      ["bearer on REST", session.raw("GET", "/api/v1/searches", authHeaders({ [AUTHORIZATION_NAME]: "Bearer synthetic-work" })), 401, "API_KEY_NOT_VALID"],
      ["foreign MCP host REST path", session.raw("GET", "https://mcp.tryspecter.com/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["wrong REST port", session.raw("GET", "https://app.tryspecter.com:444/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["wrong REST origin", session.raw("GET", "https://other.tryspecter.com/api/v1/searches", authHeaders()), 404, "NOT_FOUND"],
      ["unknown path", session.raw("GET", "/api/v1/companies", authHeaders()), 404, "NOT_FOUND"],
      ["wrong credits method", session.raw("POST", "/api/v1/organization/credits", authHeaders(), ""), 405, "METHOD_NOT_ALLOWED"],
      ["wrong searches method", session.raw("POST", "/api/v1/searches", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong resolve method", session.raw("GET", "/api/v1/companies/resolve", authHeaders()), 405, "METHOD_NOT_ALLOWED"],
      ["wrong company method", session.raw("POST", "/api/v1/companies/hedgehog-co", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
      ["wrong results method", session.raw("POST", "/api/v1/searches/companies/5432/results", authHeaders(), "{}"), 405, "METHOD_NOT_ALLOWED"],
    ]
    for (const [name, request, status, code] of cases) {
      const answer = session.call(request)
      expect(answer.status, name).toBe(status)
      expect((answer.body as { errorCode?: string }).errorCode, name).toBe(code)
    }
    expect(session.attempts).toHaveLength(cases.length)
    expect(session.attempts.every((attempt) => attempt.status !== undefined)).toBe(true)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
  })

  test("rejects unknown extra arguments, wrong payloads and malformed queries while preserving caller values", () => {
    const session = harness()
    const before = JSON.stringify(session.state)
    const cases: [string, SyntheticFetchRequest, number, string][] = [
      ["credits query", session.raw("GET", "/api/v1/organization/credits?extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["credits body", session.raw("GET", "/api/v1/organization/credits", authHeaders(), "{}"), 400, "VALIDATION_ERROR"],
      ["searches query", session.raw("GET", "/api/v1/searches?page=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["resolve query", session.raw("POST", "/api/v1/companies/resolve?extra=1", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve malformed JSON", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), "{not-json"), 400, "VALIDATION_ERROR"],
      ["resolve extra body key", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example" }], extra: true })), 400, "VALIDATION_ERROR"],
      ["resolve empty list", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [] })), 400, "VALIDATION_ERROR"],
      ["resolve extra item key", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example", extra: "yes" }] })), 400, "VALIDATION_ERROR"],
      ["resolve non-string domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: 7 }] })), 400, "VALIDATION_ERROR"],
      ["resolve whitespace domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "   " }] })), 400, "VALIDATION_ERROR"],
      ["resolve padded domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: " hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve trailing padded domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog.example " }] })), 400, "VALIDATION_ERROR"],
      ["resolve no dot domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog" }] })), 400, "VALIDATION_ERROR"],
      ["resolve embedded space domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedge hog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve double dot domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedgehog..example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve uppercase domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "Hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve bad leading hyphen domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "-hedgehog.example" }] })), 400, "VALIDATION_ERROR"],
      ["resolve underscore domain", session.raw("POST", "/api/v1/companies/resolve", authHeaders(), JSON.stringify({ to_resolve: [{ domain: "hedge_hog.example" }] })), 400, "VALIDATION_ERROR"],
      ["results extra query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&limit=2&extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results duplicate query", session.raw("GET", "/api/v1/searches/companies/5432/results?page=0&page=1", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad page", session.raw("GET", "/api/v1/searches/companies/5432/results?page=01", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad limit", session.raw("GET", "/api/v1/searches/companies/5432/results?limit=0", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results bad date", session.raw("GET", "/api/v1/searches/companies/5432/results?new_results_after=yesterday", authHeaders()), 400, "VALIDATION_ERROR"],
      ["results body", session.raw("GET", "/api/v1/searches/companies/5432/results", authHeaders(), "{}"), 400, "VALIDATION_ERROR"],
      ["company query", session.raw("GET", "/api/v1/companies/hedgehog-co?extra=1", authHeaders()), 400, "VALIDATION_ERROR"],
    ]
    for (const [name, request, status, code] of cases) {
      const answer = session.call(request)
      expect(answer.status, name).toBe(status)
      expect((answer.body as { errorCode?: string }).errorCode, name).toBe(code)
    }
    expect(session.attempts).toHaveLength(cases.length)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)

    const accepted = session.valid(
      "POST",
      "/api/v1/companies/resolve",
      JSON.stringify({ to_resolve: [{ domain: "otter.example" }, { domain: "hedgehog.example" }, { domain: "valid-domain.example.org" }] }),
    )
    expect(accepted.status).toBe(200)
    expect((accepted.body as { query: { domain: string }; matches: unknown[] }[]).map((item) => [item.query.domain, item.matches.length])).toEqual([
      ["otter.example", 1],
      ["hedgehog.example", 1],
      ["valid-domain.example.org", 0],
    ])
    expect(session.attempts).toHaveLength(cases.length + 1)
    expect(session.effects).toEqual([])
    expect(JSON.stringify(session.state)).toBe(before)
  })
})
