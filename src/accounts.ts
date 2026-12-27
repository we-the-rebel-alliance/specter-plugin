// The plugin's accounts, through the contract's `accounts` module (Way B dynamic accounts + `options.oauth`), and its
// own team-key sign-in.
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
import {
  accountName,
  accountsOf,
  createDynamicAccountsManager,
  oauthClientOptions,
  openCodeOAuthConfig,
  type AccountProfile,
  type AccountStatus,
  type AccountStorage,
  type DynamicAccountsManager,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { mcpServerConfig, TEAM_INTEGRATION_ID, TEAM_KEY_LABEL } from "./provider/specter.js"

/** One server in OpenCode's own MCP list, as `ctx.mcp.list()` answers it. Conformance hosts may omit `status`. */
interface McpServerInfo {
  readonly name: string
  readonly status?: { readonly status: string; readonly error?: string | undefined } | undefined
  readonly integrationID?: string | undefined
}

/** Non-secret per-alias summary returned by `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label?: string
  readonly active: boolean
}

/** What the wiring did, and what it could not, plus Way B dynamic accounts, per-alias revoke cleanup and watcher disposal. */
export interface SpecterAccountsWiring extends Pick<DynamicAccountsManager, "add" | "remove" | "list" | "profiles" | "sync"> {
  readonly accounts: readonly { readonly alias: string; readonly name: string }[]
  /** Problems for status, each one sentence; empty when every registration succeeded. */
  readonly problems: readonly string[]
  /** The team key at call time; undefined when /connect has no key. Never throws. */
  readonly key: () => Promise<string | undefined>
  /** Live per-alias connection states derived strictly from `status === "connected"`. */
  readonly statuses: () => Promise<readonly Pick<AccountStatus, "alias" | "state">[]>
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
  readonly onStatusChange?: (statuses: readonly Pick<AccountStatus, "alias" | "state">[]) => void | Promise<void>
}

type AccountsContext = {
  readonly storage: AccountStorage
  readonly mcp: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: () => Promise<unknown>
    readonly list?: () => Promise<{ readonly data: readonly McpServerInfo[] }>
  }
  readonly integration: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: () => Promise<unknown>
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
      readonly resolve?: Plugin.Context["integration"]["connection"]["resolve"]
    }
  }
  readonly event?: Pick<Plugin.Context["event"], "subscribe"> | undefined
}

const hostContextIsAccountsContext = (context: Pick<Plugin.Context, "storage" | "integration" | "mcp" | "event">): AccountsContext => context
void hostContextIsAccountsContext

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function sanitizeLabel(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const clean = raw.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200)
  return clean === "" ? undefined : clean
}

/**
 * Validate `options.oauth` and return the OpenCode MCP `oauth` config (no env vars, no client_secret, no fixed port).
 *
 * Specter uses Dynamic Client Registration (DCR), and OpenCode 2.6.7 always sends a configured `client_id` even when
 * the service does not recognise it. Always pass only `redirectUri` to `openCodeOAuthConfig` so `client_id` is omitted.
 */
export function resolveOAuthConfig(options: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const checked = oauthClientOptions(options)
  if (!checked.ok) {
    throw new Error(`OPTIONS_INVALID: ${checked.problems.join("; ")}. Next step: fix options.oauth.`)
  }
  return checked.value === undefined
    ? {}
    : (openCodeOAuthConfig({ redirectUri: checked.value.redirectUri }) as unknown as Readonly<Record<string, unknown>>)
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
    active: entry?.status?.status === "connected",
  }
}

const reservedTeamRefusal = () => ({
  ok: false as const,
  code: "ACCOUNT_INVALID" as const,
  what: `account alias "team" is reserved because "${TEAM_INTEGRATION_ID}" is the Specter team API key integration`,
  next: "Choose a different account alias or leave alias unset to generate one.",
})

/**
 * Registers one Specter MCP server per static or dynamic alias (Way B) and the team-key integration. Transforms are
 * synchronous and never throw: a failure is kept for status, as the contract's accounts module does.
 */
export async function registerSpecterAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  hooks: RegisterHooks = {},
): Promise<SpecterAccountsWiring> {
  const oauth = resolveOAuthConfig(options)
  const problems: string[] = []
  const plan = accountsOf(manifest, options)

  let registeredAccounts: readonly { readonly alias: string; readonly name: string }[] = []
  let manager: DynamicAccountsManager | undefined

  if (!plan.ok) {
    problems.push(...plan.problems)
  } else {
    const hasReservedTeam = plan.value.accounts.some((account) => account.alias === "team")
    if (hasReservedTeam) {
      problems.push(`OPTIONS_INVALID: account alias "team" is reserved because "${TEAM_INTEGRATION_ID}" is the Specter team API key integration. Next step: rename the "team" alias in options.accounts.`)
    }
    const rawAccounts = options["accounts"]
    const managerOptions =
      hasReservedTeam && isRecord(rawAccounts)
        ? {
            ...options,
            accounts: Object.fromEntries(Object.entries(rawAccounts).filter(([alias]) => alias !== "team")),
          }
        : options
    const hasNonReserved =
      !hasReservedTeam ||
      (isRecord(managerOptions["accounts"]) && Object.keys(managerOptions["accounts"]).length > 0)

    if (hasNonReserved) {
      manager = createDynamicAccountsManager(context, {
        manifest,
        options: managerOptions,
        server: (_account, _name) => mcpServerConfig(oauth),
      })
      const registration = await manager.sync()
      problems.push(...registration.problems)
      registeredAccounts = registration.accounts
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
  const currentProfiles = (): readonly AccountProfile[] => manager?.profiles() ?? []
  const currentAliases = (): string[] => currentProfiles().map((account) => account.alias)
  const serverToAlias = (): Map<string, string> => new Map(currentAliases().map((alias) => [accountName(manifest.plugin.name, alias), alias]))

  const statuses = async (): Promise<readonly Pick<AccountStatus, "alias" | "state">[]> => {
    const profiles = currentProfiles()
    if (context.mcp.list === undefined) return profiles.map((profile) => ({ alias: profile.alias, state: "needs_sign_in" as const }))
    const listed = (await context.mcp.list().catch(() => ({ data: [] }))).data
    return profiles.map((profile) => {
      const server = accountName(manifest.plugin.name, profile.alias)
      const entry = listed.find((item) => item.name === server)
      return {
        alias: profile.alias,
        state: entry?.status?.status === "connected" ? ("ready" as const) : ("needs_sign_in" as const),
      }
    })
  }

  const notifyStatuses = async (): Promise<void> => {
    if (hooks.onStatusChange === undefined) return
    await hooks.onStatusChange(await statuses())
  }

  const revoke = async (alias: string): Promise<void> => {
    if (!currentAliases().includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const name = accountName(manifest.plugin.name, alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === name)
    if (entry === undefined) return
    const connected = entry.status?.status === "connected"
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
    const disconnected = previous.connected && (entry.status?.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined) {
    for (const alias of currentAliases()) {
      await checkAlias(alias).catch(() => undefined)
    }
    watchTask = (async () => {
      try {
        await forEachWatchedEvent(subscribe, stopped.signal, async (event) => {
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            const alias = serverToAlias().get(fired.data.server)
            if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
          } else {
            for (const alias of currentAliases()) {
              if (stopped.signal.aborted) break
              await checkAlias(alias).catch(() => undefined)
            }
          }
          await notifyStatuses().catch(() => undefined)
        })
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    get accounts() {
      return manager !== undefined ? manager.profiles().map((profile) => ({ alias: profile.alias, name: accountName(manifest.plugin.name, profile.alias) })) : registeredAccounts
    },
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
    add: async (input) => {
      if (input?.alias === "team") return reservedTeamRefusal()
      if (manager === undefined) {
        return {
          ok: false,
          code: "UNSUPPORTED",
          what: "dynamic accounts are unavailable while options.accounts is invalid or contains only the reserved team alias",
          next: "Fix options.accounts in opencode.json and reload OpenCode.",
        }
      }
      const result = await manager.add(input)
      if (result.ok) await notifyStatuses().catch(() => undefined)
      return result
    },
    remove: async (input) => {
      if (manager === undefined) {
        return {
          ok: false,
          code: "UNSUPPORTED",
          what: "dynamic accounts are unavailable while options.accounts is invalid or contains only the reserved team alias",
          next: "Fix options.accounts in opencode.json and reload OpenCode.",
        }
      }
      const result = await manager.remove(input)
      if (result.ok) {
        lastState.delete(result.value.alias)
        await hooks.onRevoke?.(result.value.alias)
        await notifyStatuses().catch(() => undefined)
      }
      return result
    },
    list: () => manager?.list() ?? Promise.resolve([]),
    profiles: currentProfiles,
    sync: async () => {
      if (manager === undefined) return { mechanism: "mcp", accounts: registeredAccounts, problems }
      const synced = await manager.sync()
      await notifyStatuses().catch(() => undefined)
      return synced
    },
    statuses,
    revoke,
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}
