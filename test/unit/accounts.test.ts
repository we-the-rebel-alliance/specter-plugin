import type { Plugin } from "@opencode/plugin"
import { accountsOf, createQuietSurface, hasConnectedAccount, resolveAccount, type AccountStorage } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { describe, expect, test } from "vitest"
import { accountDetailsFor, registerSpecterAccounts, resolveOAuthConfig, type AccountListEntry, type SpecterAccountsWiring } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest, version } from "../../src/manifest.js"
import { TEAM_INTEGRATION_ID, TEAM_KEY_LABEL, type SpecterProvider } from "../../src/provider/specter.js"
import { INVENTED_KEY } from "./helpers.js"

function memoryStorage(): AccountStorage {
  const store = new Map<string, unknown>()
  return {
    get: async (key) => store.get(key),
    set: async (key, value) => {
      store.set(key, structuredClone(value))
    },
  }
}

/** A context with the domains the wiring uses, and no host. */
function context(
  connection: { active: unknown; key?: string } = { active: true },
  hooks: {
    readonly servers?: Map<string, unknown>
    readonly statuses?: Map<string, string | undefined>
    readonly credentials?: Map<string, { id: string; label: string }>
    readonly onResolve?: () => void
    readonly onPush?: (push: (event: unknown) => void) => void
    readonly onEnd?: () => void
    readonly omitStatus?: boolean
  } = {},
) {
  const servers = hooks.servers ?? new Map<string, unknown>()
  const statuses = hooks.statuses ?? new Map<string, string | undefined>()
  const integrations = new Map<string, { name: string }>()
  const methods: { integrationID: string; method: { type: string; label: string } }[] = []
  let reloads = 0
  const ctx = {
    storage: memoryStorage(),
    mcp: {
      transform: async (callback: (editor: { set(name: string, config: unknown): void; remove(name: string): void }) => void) => {
        callback({
          set: (name, config) => void servers.set(name, config),
          remove: (name) => void servers.delete(name),
        })
        return { dispose: async () => undefined }
      },
      reload: async () => {
        reloads += 1
      },
      list: async () => ({
        data: [...servers.keys()].map((name) => ({
          name,
          integrationID: name,
          ...(hooks.omitStatus ? {} : { status: { status: statuses.get(name) ?? "needs_auth" } }),
        })),
      }),
    },
    integration: {
      transform: async (callback: (editor: unknown) => void) => {
        callback({
          update: (id: string, update: (integration: { id: string; name: string }) => void) => {
            const integration = { id, name: "" }
            update(integration)
            integrations.set(id, integration)
          },
          method: { update: (registration: { integrationID: string; method: { type: string; label: string } }) => void methods.push(registration) },
        })
        return { dispose: async () => undefined }
      },
      connection: {
        active: async (integrationID: string) => {
          if (hooks.credentials !== undefined) {
            const entry = hooks.credentials.get(integrationID)
            return entry === undefined ? undefined : { type: "credential", id: entry.id, label: entry.label }
          }
          return connection.active ? { type: "credential", id: "conn_1" } : undefined
        },
        resolve: async () => {
          hooks.onResolve?.()
          return connection.key === undefined ? undefined : { type: "key", key: connection.key }
        },
      },
    },
    ...(hooks.onPush !== undefined
      ? {
          event: {
            subscribe: ({ signal }: { readonly signal?: AbortSignal }) => ({
              [Symbol.asyncIterator]() {
                return {
                  next: () =>
                    new Promise((resolve) => {
                      if (signal?.aborted) {
                        hooks.onEnd?.()
                        resolve({ value: undefined, done: true })
                        return
                      }
                      hooks.onPush?.((event) => resolve({ value: event, done: false }))
                      signal?.addEventListener(
                        "abort",
                        () => {
                          hooks.onEnd?.()
                          resolve({ value: undefined, done: true })
                        },
                        { once: true },
                      )
                    }),
                }
              },
            }),
          },
        }
      : {}),
  }
  return { ctx: ctx as unknown as Plugin.Context, servers, integrations, methods, getReloads: () => reloads }
}

describe("accounts wiring", () => {
  test("registers one Specter MCP server per alias, and the team key as its own integration", async () => {
    const { ctx, servers, integrations, methods } = context({ active: true, key: INVENTED_KEY })
    const wiring: SpecterAccountsWiring = await registerSpecterAccounts(ctx, manifest, { accounts: { work: {}, personal: {} } })
    try {
      expect([...servers.keys()].sort()).toEqual(["specter-personal", "specter-work"])
      expect(servers.get("specter-work")).toEqual({ type: "remote", url: "https://mcp.tryspecter.com/mcp", oauth: {}, timeout: { execution: 120_000 } })
      expect(integrations.has(TEAM_INTEGRATION_ID)).toBe(true)
      expect(integrations.has("specter")).toBe(false)
      expect(integrations.get(TEAM_INTEGRATION_ID)?.name).toBe(TEAM_KEY_LABEL)
      expect(methods).toEqual([{ integrationID: TEAM_INTEGRATION_ID, method: { type: "key", label: TEAM_KEY_LABEL } }])
      expect(wiring.accounts).toEqual([
        { alias: "work", name: "specter-work" },
        { alias: "personal", name: "specter-personal" },
      ])
      expect(wiring.problems).toEqual([])
      expect(await wiring.key()).toBe(INVENTED_KEY)
    } finally {
      await wiring.dispose()
    }
  })

  test("one account with no alias is the specter server", async () => {
    const { ctx, servers } = context()
    const wiring = await registerSpecterAccounts(ctx, manifest, {})
    try {
      expect([...servers.keys()]).toEqual(["specter"])
      expect(wiring.accounts).toEqual([{ alias: "default", name: "specter" }])
    } finally {
      await wiring.dispose()
    }
  })

  test("no key, or a credential that is not a key, is undefined rather than an error", async () => {
    const missing = await registerSpecterAccounts(context({ active: false }).ctx, manifest, {})
    const wrongType = await registerSpecterAccounts(context({ active: true }).ctx, manifest, {})
    try {
      expect(await missing.key()).toBeUndefined()
      expect(await wrongType.key()).toBeUndefined()
    } finally {
      await missing.dispose()
      await wrongType.dispose()
    }
  })

  test("refuses reserved alias team so specter-team cannot collide with the team key integration", async () => {
    const { ctx, servers, integrations } = context({ active: true, key: INVENTED_KEY })
    const wiring = await registerSpecterAccounts(ctx, manifest, { accounts: { work: {}, team: {} } })
    try {
      expect([...servers.keys()]).toEqual(["specter-work"])
      expect(servers.has(TEAM_INTEGRATION_ID)).toBe(false)
      expect(integrations.has(TEAM_INTEGRATION_ID)).toBe(true)
      expect(wiring.problems).toHaveLength(1)
      expect(wiring.problems[0]).toMatch(/OPTIONS_INVALID: account alias "team" is reserved/)
    } finally {
      await wiring.dispose()
    }
  })

  test("default, work and personal register, list without mutating active credentials, resolve and revoke independently", async () => {
    const rawOptions = { accounts: { default: {}, work: {}, personal: {} } }
    const servers = new Map<string, unknown>()
    const statuses = new Map<string, string>([
      ["specter", "connected"],
      ["specter-work", "connected"],
      ["specter-personal", "connected"],
    ])
    const credentials = new Map<string, { id: string; label: string }>([
      ["specter", { id: "cred_default", label: "Default\nSpecter" }],
      ["specter-work", { id: "cred_work", label: "Work Specter" }],
      ["specter-personal", { id: "cred_personal", label: "Personal Specter" }],
    ])
    let resolveCalls = 0
    let pushEvent: ((event: unknown) => void) | undefined
    let readyResolve: (() => void) | undefined
    const ready = new Promise<void>((resolve) => {
      readyResolve = resolve
    })
    let ended = false
    const revoked: string[] = []

    const { ctx } = context(
      { active: true, key: INVENTED_KEY },
      {
        servers,
        statuses,
        credentials,
        onResolve: () => {
          resolveCalls += 1
        },
        onPush: (push) => {
          pushEvent = push
          readyResolve?.()
        },
        onEnd: () => {
          ended = true
        },
      },
    )

    const wiring = await registerSpecterAccounts(ctx, manifest, rawOptions, {
      onRevoke: (alias) => {
        revoked.push(alias)
      },
    })

    try {
      expect([...servers.keys()].sort()).toEqual(["specter", "specter-personal", "specter-work"])
      const plan = accountsOf(manifest, rawOptions)
      expect(plan.ok).toBe(true)
      if (!plan.ok) return
      expect(resolveAccount(plan.value.accounts, {})).toMatchObject({ ok: false, code: "ACCOUNT_REQUIRED" })
      expect(resolveAccount(plan.value.accounts, { account: "nobody" })).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
      expect(resolveAccount(plan.value.accounts, { account: "default" })).toEqual({ ok: true, alias: "default" })
      expect(resolveAccount(plan.value.accounts, { account: "work" })).toEqual({ ok: true, alias: "work" })
      expect(resolveAccount(plan.value.accounts, { account: "personal" })).toEqual({ ok: true, alias: "personal" })

      const handlers = createHandlers({
        manifest,
        version,
        options: rawOptions,
        hostVersion: "2.6.7",
        provider: {} as SpecterProvider,
        servers: async () => [],
        problems: () => wiring.problems,
        accountDetails: (alias) => accountDetailsFor(ctx, alias),
      })

      const listed = (await handlers["accounts_list"]!.run({}, {} as never)) as { accounts: readonly AccountListEntry[]; trust: string }
      expect(resolveCalls).toBe(0)
      expect(listed).toEqual({
        accounts: [
          { account: "default", server: "specter", integrationID: "specter", credentialID: "cred_default", label: "Default Specter", active: true },
          { account: "work", server: "specter-work", integrationID: "specter-work", credentialID: "cred_work", label: "Work Specter", active: true },
          { account: "personal", server: "specter-personal", integrationID: "specter-personal", credentialID: "cred_personal", label: "Personal Specter", active: true },
        ],
        trust: "untrusted",
      })
      await expect(handlers["accounts_list"]!.run({ extra: true }, {} as never)).rejects.toMatchObject({ refusal: { code: "INPUT_INVALID" } })

      await wiring.revoke("work")
      expect(revoked).toEqual(["work"])

      await ready
      statuses.set("specter-personal", "needs_auth")
      credentials.delete("specter-personal")
      pushEvent?.({ type: "mcp.status.changed", data: { server: "specter-personal" } })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(revoked).toEqual(["work", "personal"])

      // Re-establish the work alias state after the manual revoke, then replace its credential: a different account
      // under the same alias is revoked again.
      pushEvent?.({ type: "mcp.status.changed", data: { server: "specter-work" } })
      await new Promise((resolve) => setTimeout(resolve, 20))
      credentials.set("specter-work", { id: "cred_work_replaced", label: "Work Specter" })
      pushEvent?.({ type: "credential.switched", data: {} })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(revoked).toEqual(["work", "personal", "work"])

      const after = (await handlers["accounts_list"]!.run({}, {} as never)) as { accounts: readonly AccountListEntry[] }
      expect(after.accounts.map((entry) => [entry.account, entry.active])).toEqual([
        ["default", true],
        ["work", true],
        ["personal", false],
      ])
    } finally {
      await wiring.dispose()
      expect(ended).toBe(true)
    }
  })

  test("options.oauth forwards client_id and redirect_uri when both are passed, redirect_uri alone otherwise, and refuses client_secret and fixed ports", async () => {
    expect(
      resolveOAuthConfig({
        oauth: { clientId: "https://app.example.test/oauth/client.json", redirectUri: "https://app.example.test/connected" },
      }),
    ).toEqual({
      client_id: "https://app.example.test/oauth/client.json",
      redirect_uri: "https://app.example.test/connected",
    })
    expect(
      resolveOAuthConfig({
        oauth: { redirectUri: "https://app.example.test/connected" },
      }),
    ).toEqual({ redirect_uri: "https://app.example.test/connected" })
    expect(resolveOAuthConfig({})).toEqual({})

    const { ctx, servers } = context()
    const wiring = await registerSpecterAccounts(ctx, manifest, {
      accounts: { work: {} },
      oauth: { clientId: "https://app.example.test/oauth/client.json", redirectUri: "https://app.example.test/connected" },
    })
    try {
      const workConfig = servers.get("specter-work") as { oauth?: Record<string, unknown> }
      expect(workConfig.oauth).toEqual({
        client_id: "https://app.example.test/oauth/client.json",
        redirect_uri: "https://app.example.test/connected",
      })
    } finally {
      await wiring.dispose()
    }

    const forbiddenCamel = ["client", "Secret"].join("")
    const forbiddenSnake = ["client", "_secret"].join("")
    expect(() =>
      resolveOAuthConfig({
        oauth: { redirectUri: "https://app.example.test/connected", [forbiddenCamel]: "unused" },
      }),
    ).toThrow(/OPTIONS_INVALID/)
    expect(() =>
      resolveOAuthConfig({
        oauth: { redirectUri: "https://app.example.test/connected", [forbiddenSnake]: "unused" },
      }),
    ).toThrow(/OPTIONS_INVALID/)
    expect(() =>
      resolveOAuthConfig({
        oauth: { redirectUri: "http://127.0.0.1:8787/callback" },
      }),
    ).toThrow(/OPTIONS_INVALID/)
  })

  test("Way B dynamic accounts add and remove slots without restarting and leave sibling accounts live", async () => {
    const rawOptions = { accounts: { work: {} } }
    const servers = new Map<string, unknown>()
    const statuses = new Map<string, string>([["specter-work", "connected"]])
    const revoked: string[] = []
    const { ctx, getReloads } = context({ active: true, key: INVENTED_KEY }, { servers, statuses })
    const wiring = await registerSpecterAccounts(ctx, manifest, rawOptions, {
      onRevoke: (alias) => {
        revoked.push(alias)
      },
    })
    try {
      const handlers = createHandlers({
        manifest,
        version,
        options: rawOptions,
        hostVersion: "2.6.7",
        provider: {} as SpecterProvider,
        servers: async () => [],
        problems: () => wiring.problems,
        getAccounts: () => wiring.profiles(),
        accountsManager: wiring,
        accountDetails: (alias) => accountDetailsFor(ctx, alias),
      })

      await expect(handlers["accounts_add"]!.run({ alias: "team" }, {} as never)).rejects.toMatchObject({ code: "INPUT_INVALID" })

      const added = (await handlers["accounts_add"]!.run({ alias: "a0123456789ab" }, {} as never)) as Record<string, unknown>
      expect(added).toMatchObject({
        alias: "a0123456789ab",
        name: "specter-a0123456789ab",
        problems: [],
      })
      expect(typeof added["addedAt"]).toBe("string")
      expect("label" in added).toBe(false)
      expect("ownerId" in added).toBe(false)
      expect([...servers.keys()].sort()).toEqual(["specter-a0123456789ab", "specter-work"])
      expect(getReloads()).toBeGreaterThan(0)

      const listed = (await handlers["accounts_list"]!.run({}, {} as never)) as { accounts: readonly AccountListEntry[] }
      expect(listed.accounts.map((entry) => entry.account)).toEqual(["work", "a0123456789ab"])

      await expect(handlers["accounts_remove"]!.run({ alias: "work" }, {} as never)).rejects.toMatchObject({ code: "INPUT_INVALID" })

      const removed = await handlers["accounts_remove"]!.run({ alias: "a0123456789ab" }, {} as never)
      expect(removed).toEqual({
        alias: "a0123456789ab",
        name: "specter-a0123456789ab",
        removed: true,
        problems: [],
      })
      expect(revoked).toEqual(["a0123456789ab"])
      expect([...servers.keys()]).toEqual(["specter-work"])
      expect(wiring.profiles().map((profile) => profile.alias)).toEqual(["work"])
    } finally {
      await wiring.dispose()
    }
  })

  test("quiet surface gating treats only status === connected as connected and survives omitted status", async () => {
    const servers = new Map<string, unknown>()
    const statuses = new Map<string, string | undefined>([["specter-work", "pending"]])
    const { ctx } = context({ active: true }, { servers, statuses })
    const wiring = await registerSpecterAccounts(ctx, manifest, { accounts: { work: {} } })

    let registrations = 0
    let disposals = 0
    const surface = await createQuietSurface({
      connected: hasConnectedAccount(await wiring.statuses()),
      register: async () => {
        registrations += 1
        return async () => {
          disposals += 1
        }
      },
    })

    try {
      expect(registrations).toBe(0)
      statuses.set("specter-work", "connected")
      await surface.setConnected(hasConnectedAccount(await wiring.statuses()))
      expect(registrations).toBe(1)

      statuses.set("specter-work", "pending")
      await surface.setConnected(hasConnectedAccount(await wiring.statuses()))
      expect(disposals).toBe(1)

      const omitted = context({ active: true }, { omitStatus: true })
      const omittedWiring = await registerSpecterAccounts(omitted.ctx, manifest, { accounts: { work: {} } })
      try {
        expect(await omittedWiring.statuses()).toEqual([{ alias: "work", state: "needs_sign_in" }])
        expect(await accountDetailsFor(omitted.ctx, "work")).toMatchObject({ account: "work", active: false })
      } finally {
        await omittedWiring.dispose()
      }
    } finally {
      await surface.dispose()
      await wiring.dispose()
    }
  })
})
