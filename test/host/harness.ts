// An embedded OpenCode host from the public @opencode/sdk, with no listener and no private host source. The plugin is
// loaded the way a person loads it: a config `plugins` entry that points at this package (its built dist/) with options.
// A probe plugin lends its context to the tests. Specter is the loopback fake behind the fetch router, and any other
// request fails the host's close().
//
// Host version: the SDK in devDependencies (2.6.7), the beta support target.
import { ROOT } from "./isolate.js"
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { OpenCodeClient } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import type { SyntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/conformance"
import type { SpecterFixtureState } from "../conformance/synthetic-fixture.js"
import { type FakeOptions, type FakeSpecter, startFakeSpecter } from "./fake-specter.js"
import { startFixtureProvider, type FixtureProvider } from "./fixture-provider.js"
import { routeFetch } from "./route-fetch.js"

const REPO = realpathSync(fileURLToPath(new URL("../../", import.meta.url)))
const SDK = join(REPO, "node_modules", "@opencode", "sdk")
const manifest = JSON.parse(readFileSync(join(SDK, "package.json"), "utf8")) as { version: string; exports: { ".": { import: string } } }
/** The OpenCode release under test: the version of the SDK that runs the host. */
const SDK_VERSION = manifest.version

if (!existsSync(join(REPO, "dist", "index.js"))) throw new Error("dist/ is missing. Run npm run bundle first.")

type Rule = { action: string; resource: string; effect: "allow" | "ask" | "deny" }

/** The SDK's client surface; its own declarations import packages that ship no types. */
type Client = Omit<OpenCodeClient, "plugin"> & {
  readonly sessions: OpenCodeClient["session"]
  readonly plugin: OpenCodeClient["plugin"]
  readonly close: () => Promise<void>
}

const router = routeFetch()
const activeCleanups = new Set<() => Promise<void>>()
const activeFakes = new Set<FakeSpecter>()
const activeProviders = new Set<FixtureProvider>()

/** Removes the temp root and restores fetch; call once after every host in the file has closed. */
export async function cleanup() {
  const closers = [...activeCleanups]
  activeCleanups.clear()
  for (const close of closers) await close().catch(() => undefined)
  const fakes = [...activeFakes]
  activeFakes.clear()
  for (const fake of fakes) await fake.close().catch(() => undefined)
  const providers = [...activeProviders]
  activeProviders.clear()
  for (const provider of providers) await provider.close().catch(() => undefined)
  probes.clear()
  if (router.stale.length > 0) console.warn(`requests from closed hosts, blocked: ${[...new Set(router.stale)].join(", ")}`)
  router.restore()
  rmSync(ROOT, { recursive: true, force: true })
}

const probes = new Map<string, Plugin.Context>()
const probe = Plugin.define({
  id: "specter.host-test.probe",
  setup: (ctx) => void probes.set(ctx.location.directory, ctx),
})

interface HostInput {
  /** Plugin options, as a person writes them in opencode.json. */
  readonly options?: Record<string, unknown>
  /** Extra user config, such as permissions, agents or mcp. Receives the fake's origin. */
  readonly config?: (origin: string) => Record<string, unknown>
  /** The version the host reports to plugins; defaults to the SDK's. */
  readonly version?: string
  /** How the fake Specter behaves. */
  readonly fake?: FakeOptions
  /** Reuse a stopped host's data root and fake to simulate a host restart against the same provider and database. */
  readonly reuse?: { readonly root: string; readonly fake: FakeSpecter }
}

let hosts = 0

export async function startHost(input: HostInput = {}) {
  const base = input.reuse?.root ?? join(ROOT, `host-${++hosts}`)
  const work = join(base, "work")
  mkdirSync(work, { recursive: true })
  const fake = input.reuse?.fake ?? startFakeSpecter(input.fake)
  activeFakes.add(fake)
  try {
    router.target = fake.origin
    const blockedBefore = router.blocked.length
    const config = {
      // Keep the built-in local providers from probing their default ports.
      providers: { lmstudio: { settings: { baseURL: "" } }, ollama: { settings: { baseURL: "" } }, vllm: { settings: { baseURL: "" } } },
      ...input.config?.(fake.origin),
    }
    const loaded = (await import(pathToFileURL(join(REPO, "dist", "index.js")).href)) as { readonly default: Plugin.Plugin }
    const setup = loaded.default.setup as unknown as (context: Plugin.Context) => ReturnType<Plugin.Plugin["setup"]>
    const plugin = Plugin.define({
      id: loaded.default.id,
      setup: (context) => setup({ ...context, options: input.options ?? {} } as never),
    })
    const { OpenCode } = (await import(pathToFileURL(join(SDK, manifest.exports["."].import)).href)) as typeof import("@opencode/sdk")
    const client = (await OpenCode.create({
      plugins: [plugin, probe],
      // An embedded host reports "unknown" unless told, and the plugin's host check refuses that.
      app: { version: input.version ?? SDK_VERSION },
      config: { content: JSON.stringify(config), directory: join(base, "config"), project: false, claude: false },
      database: { path: join(base, "opencode.db") },
      models: { fetch: false },
      fs: { filewatcher: false },
      log: { level: "error" },
    })) as Client
    const location = { directory: work }
    let closed = false
    let closeRegistration: (() => Promise<void>) | undefined
    const host = {
      client,
      location,
      fake,
      root: base,
      probe: () => {
        const ctx = probes.get(work)
        if (!ctx) throw new Error("the probe plugin has not loaded")
        return ctx
      },
      async close(options: { readonly keepFake?: boolean } = {}) {
        if (closed) return
        closed = true
        if (closeRegistration !== undefined) activeCleanups.delete(closeRegistration)
        let failure: unknown
        try {
          await client.close()
        } catch (error) {
          failure = error
        }
        router.target = undefined
        // OpenCode probes a remote server's OAuth metadata (`/.well-known/…`) itself; any other request off the machine is
        // the failure.
        const blocked = router.blocked.slice(blockedBefore).filter((url) => !/\/\.well-known\//.test(url))
        const leaked = blocked.length > 0 ? new Error(`the host tried to leave the machine: ${[...new Set(blocked)].join(", ")}`) : undefined
        probes.delete(work)
        if (options.keepFake !== true) {
          router.retired.add(fake.origin)
          activeFakes.delete(fake)
          try {
            await fake.close()
          } catch (error) {
            if (failure === undefined) failure = error
          }
        }
        if (failure === undefined && leaked !== undefined) failure = leaked
        if (failure !== undefined) throw failure
      },
    }
    closeRegistration = () => host.close()
    activeCleanups.add(closeRegistration)
    try {
      await until("the Specter plugin has settled", async () => (await pluginState(host)) !== undefined && probes.has(work), 60_000)
    } catch (error) {
      await host.close().catch(() => undefined)
      throw error
    }
    return host
  } catch (error) {
    if (activeFakes.has(fake)) {
      activeFakes.delete(fake)
      router.target = undefined
      await fake.close().catch(() => undefined)
    }
    throw error
  }
}

export type Host = Awaited<ReturnType<typeof startHost>>

interface FixtureHostInput {
  readonly options?: Record<string, unknown>
  readonly config?: (origin: string) => Record<string, unknown>
  readonly version?: string
  readonly fixture: SyntheticProviderFixture
  readonly reuse?: { readonly root: string; readonly provider: FixtureProvider }
}

/** Starts the built plugin in the embedded host against the programmatic fixture's loopback provider. */
export async function startFixtureHost(input: FixtureHostInput) {
  const base = input.reuse?.root ?? join(ROOT, `fixture-host-${++hosts}`)
  const work = join(base, "work")
  mkdirSync(work, { recursive: true })
  const provider = input.reuse?.provider ?? startFixtureProvider(structuredClone(input.fixture.state) as unknown as SpecterFixtureState)
  activeProviders.add(provider)
  try {
    router.target = provider.origin
    const blockedBefore = router.blocked.length
    const config = {
      providers: { lmstudio: { settings: { baseURL: "" } }, ollama: { settings: { baseURL: "" } }, vllm: { settings: { baseURL: "" } } },
      ...input.config?.(provider.origin),
    }
    const loaded = (await import(pathToFileURL(join(REPO, "dist", "index.js")).href)) as { readonly default: Plugin.Plugin }
    const setup = loaded.default.setup as unknown as (context: Plugin.Context) => ReturnType<Plugin.Plugin["setup"]>
    const plugin = Plugin.define({
      id: loaded.default.id,
      setup: (context) => setup({ ...context, options: input.options ?? {} } as never),
    })
    const { OpenCode } = (await import(pathToFileURL(join(SDK, manifest.exports["."].import)).href)) as typeof import("@opencode/sdk")
    const client = (await OpenCode.create({
      plugins: [plugin, probe],
      app: { version: input.version ?? SDK_VERSION },
      config: { content: JSON.stringify(config), directory: join(base, "config"), project: false, claude: false },
      database: { path: join(base, "opencode.db") },
      models: { fetch: false },
      fs: { filewatcher: false },
      log: { level: "error" },
    })) as Client
    const location = { directory: work }
    let closed = false
    let closeRegistration: (() => Promise<void>) | undefined
    const host = {
      client,
      location,
      provider,
      root: base,
      probe: () => {
        const ctx = probes.get(work)
        if (!ctx) throw new Error("the probe plugin has not loaded")
        return ctx
      },
      async close(options: { readonly keepProvider?: boolean } = {}) {
        if (closed) return
        closed = true
        if (closeRegistration !== undefined) activeCleanups.delete(closeRegistration)
        let failure: unknown
        try {
          await client.close()
        } catch (error) {
          failure = error
        }
        router.target = undefined
        const blocked = router.blocked.slice(blockedBefore).filter((url) => !/\/\.well-known\//.test(url))
        const leaked = blocked.length > 0 ? new Error(`the host tried to leave the machine: ${[...new Set(blocked)].join(", ")}`) : undefined
        probes.delete(work)
        if (options.keepProvider !== true) {
          router.retired.add(provider.origin)
          activeProviders.delete(provider)
          try {
            await provider.close()
          } catch (error) {
            if (failure === undefined) failure = error
          }
        }
        if (failure === undefined && leaked !== undefined) failure = leaked
        if (failure !== undefined) throw failure
      },
    }
    closeRegistration = () => host.close()
    activeCleanups.add(closeRegistration)
    try {
      await until("the Specter plugin has settled", async () => (await pluginState(host)) !== undefined && probes.has(work), 60_000)
      await until(
        "the Specter fixture MCP connection attempts settle",
        async () => {
          const { data } = await client.mcp.list({ location })
          const servers = data.filter((server) => server.name === "specter" || server.name.startsWith("specter-"))
          return servers.every((server) => (server as { readonly status?: { readonly status?: string } }).status?.status !== "pending")
        },
        15_000,
      )
    } catch (error) {
      await host.close().catch(() => undefined)
      throw error
    }
    return host
  } catch (error) {
    if (activeProviders.has(provider)) {
      activeProviders.delete(provider)
      router.target = undefined
      await provider.close().catch(() => undefined)
    }
    throw error
  }
}

export type FixtureHost = Awaited<ReturnType<typeof startFixtureHost>>

type HostCore = Pick<Host, "client" | "location">
type AskObserver = (request: Record<string, unknown>, info: { readonly settled: boolean; readonly callID?: string }) => void | Promise<void>

export async function until<T>(what: string, check: () => Promise<T | false | undefined>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`)
    await Bun.sleep(50)
  }
}

export async function pluginState(host: HostCore) {
  const { data } = await host.client.plugin.list({ location: host.location })
  return data.find((plugin) => plugin.id === "specter")?.state
}

export async function specterServer(host: HostCore, name = "specter") {
  const { data } = await host.client.mcp.list({ location: host.location })
  return data.find((server) => server.name === name)
}

export const agentRules = async (host: HostCore) =>
  new Map((await host.client.agent.list({ location: host.location })).data.map((agent) => [agent.id as string, agent.permissions as Rule[]]))

/** A session in the host's project, whose agent the host's rules are asserted against. */
export const session = async (host: HostCore, agent = "build") => (await host.client.sessions.create({ agent, location: host.location })).id

/** A session whose own rules are `permissions`, applied after the agent's. */
export const sessionWithRules = async (host: HostCore, permissions: readonly Rule[], agent = "build") =>
  (await host.client.sessions.create({ agent, permissions: permissions as never, location: host.location })).id

/** Waits briefly for a result while clearing the delay timer deterministically on either outcome. */
async function waitBriefly<T>(result: Promise<T>, milliseconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const delay = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, milliseconds)
  })
  try {
    await Promise.race([result.then(() => undefined, () => undefined), delay])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** One RPC call through the host's own transport: `POST /api/rpc/specter/<method>`. */
export async function rpc(
  host: HostCore,
  method: string,
  input: unknown,
  sessionID?: string,
  decision: "once" | "always" | "reject" = "once",
  observe?: AskObserver,
) {
  const id = sessionID ?? (await session(host))
  let settled = false
  let asked: string | undefined
  let askedRequest: Record<string, unknown> | undefined
  const call = host.client.rpc.call({ rpcID: "specter", method, input: { sessionID: id, input } as never, location: host.location }).then(
    (answer) => ({ ok: true as const, asked, askedRequest, output: (answer as { output?: unknown } | undefined)?.output }),
    (error: unknown) => {
      const failure = error as { type?: string; message?: string; data?: { code?: string } }
      return { ok: false as const, asked, askedRequest, code: failure.data?.code ?? failure.type ?? "UNAVAILABLE", message: failure.message ?? String(error) }
    },
  ).finally(() => {
    settled = true
  })
  while (!settled) {
    const pending = await host.client.permission.list({ sessionID: id })
    const request = pending.find((item) => item.action === `specter.${method}`)
    if (request) {
      asked = request.action
      askedRequest = request as unknown as Record<string, unknown>
      if (observe !== undefined) await observe(askedRequest, { settled })
      await host.client.permission.reply({ sessionID: id, requestID: request.id, decision })
      break
    }
    await waitBriefly(call, 25)
  }
  return await call
}

/** The status answer, over RPC. */
export const status = (host: HostCore) => rpc(host, "status", {}) as Promise<{ ok: true; output: Record<string, unknown> } | { ok: false; code: string; message: string }>
