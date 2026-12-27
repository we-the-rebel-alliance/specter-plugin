// The plugin's accounts, through the contract's `accounts` module, and its own team-key sign-in.
//
// Two different things sign in to Specter, and they must not collide:
//
// - Every account alias is Specter's own MCP server, `<name>` for `default` and `<name>-<alias>` otherwise. OpenCode
//   holds that OAuth per person, and registers the vendor's MCP tools under those names, where OpenCode's own
//   permission settings govern them. Alias `team` is refused because `specter-team` belongs to the team key
//   integration.
// - The plugin's own tools and the saved-search feed use the **team's** API key. It is one key for the whole team, not a
//   person's, so it is not an account: it is a separate integration, `specter-team`, and its methods are `accounts: none`.
import type { Plugin } from "@opencode/plugin"
import { accountName, accountsOf, registerAccounts } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { mcpServerConfig, TEAM_INTEGRATION_ID, TEAM_KEY_LABEL } from "./provider/specter.js"

/** Non-secret per-alias summary returned by `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label?: string
  readonly active: boolean
}

/** What the wiring did, and what it could not, plus per-alias revoke cleanup and watcher disposal. */
export interface SpecterAccountsWiring {
  readonly accounts: readonly { readonly alias: string; readonly name: string }[]
  /** Problems for status, each one sentence; empty when every registration succeeded. */
  readonly problems: readonly string[]
  /** The team key at call time; undefined when /connect has no key. Never throws. */
  readonly key: () => Promise<string | undefined>
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
}

type AccountsContext = Parameters<typeof registerAccounts>[0] & {
  readonly mcp: Parameters<typeof registerAccounts>[0]["mcp"] & Partial<Pick<Plugin.Context["mcp"], "list">>
  readonly integration: Parameters<typeof registerAccounts>[0]["integration"] & {
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
      readonly resolve?: Plugin.Context["integration"]["connection"]["resolve"]
    }
  }
  readonly event?: Pick<Plugin.Context["event"], "subscribe"> | undefined
}

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function sanitizeLabel(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const clean = raw.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200)
  return clean === "" ? undefined : clean
}

async function forEachWatchedEvent(
  subscribe: Plugin.Context["event"]["subscribe"],
  signal: AbortSignal,
  handle: (event: unknown) => Promise<void>,
): Promise<void> {
  const iterator = subscribe({ types: [...WATCHED_EVENTS], signal })[Symbol.asyncIterator]()
  let stop = () => {}
  const aborted = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined)
  })
  signal.addEventListener("abort", stop, { once: true })
  try {
    while (!signal.aborted) {
      const result = await Promise.race([iterator.next(), aborted])
      if (!result || result.done) return
      await handle(result.value)
    }
  } finally {
    signal.removeEventListener("abort", stop)
    await iterator.return?.().catch(() => undefined)
  }
}

/** Read one alias's non-secret connection details without mutating active credentials or resolving secrets. */
export async function accountDetailsFor(ctx: Pick<AccountsContext, "mcp" | "integration">, alias: string): Promise<AccountListEntry> {
  const server = accountName("specter", alias)
  const entry = (await ctx.mcp.list?.().catch(() => ({ data: [] })))?.data.find((candidate) => candidate.name === server)
  const integrationID = typeof entry?.integrationID === "string" && entry.integrationID !== "" ? entry.integrationID : undefined
  let credentialID: string | undefined
  let label: string | undefined
  if (integrationID !== undefined && ctx.integration.connection !== undefined) {
    const activeConn = await ctx.integration.connection.active(integrationID).catch(() => undefined)
    if (activeConn?.type === "credential") {
      if (typeof activeConn.id === "string" && activeConn.id !== "") credentialID = activeConn.id
      label = sanitizeLabel(activeConn.label)
    }
  }
  return {
    account: alias,
    server,
    ...(integrationID === undefined ? {} : { integrationID }),
    ...(credentialID === undefined ? {} : { credentialID }),
    ...(label === undefined ? {} : { label }),
    active: entry?.status.status === "connected",
  }
}

/**
 * Registers one Specter MCP server per alias and the team-key integration. Transforms are synchronous and never throw: a
 * failure is kept for status, as the contract's accounts module does.
 */
export async function registerSpecterAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  hooks: RegisterHooks = {},
): Promise<SpecterAccountsWiring> {
  const problems: string[] = []
  const plan = accountsOf(manifest, options)

  let registeredAccounts: readonly { readonly alias: string; readonly name: string }[] = []
  let servedAliases: string[] = []

  if (!plan.ok) {
    problems.push(...plan.problems)
  } else {
    const hasReservedTeam = plan.value.accounts.some((account) => account.alias === "team")
    if (hasReservedTeam) {
      problems.push(`OPTIONS_INVALID: account alias "team" is reserved because "${TEAM_INTEGRATION_ID}" is the Specter team API key integration. Next step: rename the "team" alias in options.accounts.`)
    }
    const rawAccounts = options["accounts"]
    if (hasReservedTeam && isRecord(rawAccounts)) {
      const filtered = Object.fromEntries(Object.entries(rawAccounts).filter(([alias]) => alias !== "team"))
      if (Object.keys(filtered).length > 0) {
        const accounts = await registerAccounts(context, { manifest, options: { accounts: filtered }, server: () => mcpServerConfig() })
        problems.push(...accounts.problems)
        registeredAccounts = accounts.accounts
        servedAliases = accounts.accounts.map((account) => account.alias)
      }
    } else {
      const accounts = await registerAccounts(context, { manifest, options, server: () => mcpServerConfig() })
      problems.push(...accounts.problems)
      registeredAccounts = accounts.accounts
      servedAliases = accounts.accounts.map((account) => account.alias)
    }
  }

  try {
    await context.integration.transform((editor) => {
      const target = editor as {
        update(id: string, update: (integration: { id: string; name: string }) => void): void
        method: { update(input: { integrationID: string; method: { type: string; label: string } }): void }
      }
      target.update(TEAM_INTEGRATION_ID, (integration) => {
        integration.name = TEAM_KEY_LABEL
      })
      target.method.update({ integrationID: TEAM_INTEGRATION_ID, method: { type: "key", label: TEAM_KEY_LABEL } })
    })
  } catch (error) {
    problems.push(`UNAVAILABLE: The ${TEAM_KEY_LABEL} sign-in could not be added to /connect (${message(error)}). Next step: Restart OpenCode.`)
  }

  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const serverToAlias = new Map<string, string>(servedAliases.map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const revoke = async (alias: string): Promise<void> => {
    if (!servedAliases.includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const name = accountName(manifest.plugin.name, alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === name)
    if (entry === undefined) return
    const connected = entry.status.status === "connected"
    let credentialID: string | undefined
    if (entry.integrationID !== undefined && context.integration.connection !== undefined) {
      const activeConn = await context.integration.connection.active(entry.integrationID).catch(() => undefined)
      if (activeConn?.type === "credential" && typeof activeConn.id === "string" && activeConn.id !== "") {
        credentialID = activeConn.id
      }
    }
    const previous = lastState.get(alias)
    lastState.set(alias, { connected, ...(credentialID === undefined ? {} : { credentialID }) })
    if (previous === undefined) return
    const disconnected = previous.connected && (entry.status.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined && servedAliases.length > 0) {
    for (const alias of servedAliases) {
      await checkAlias(alias).catch(() => undefined)
    }
    watchTask = (async () => {
      try {
        await forEachWatchedEvent(subscribe, stopped.signal, async (event) => {
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            const alias = serverToAlias.get(fired.data.server)
            if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
            return
          }
          for (const alias of servedAliases) {
            if (stopped.signal.aborted) break
            await checkAlias(alias).catch(() => undefined)
          }
        })
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    accounts: registeredAccounts,
    problems,
    key: async () => {
      try {
        const connection = await context.integration.connection?.active(TEAM_INTEGRATION_ID)
        if (!connection) return undefined
        const value = await context.integration.connection?.resolve?.(connection as never)
        return value?.type === "key" ? value.key : undefined
      } catch {
        // An unreadable credential is the same as none for a call: the refusal names /connect.
        return undefined
      }
    },
    revoke,
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}
