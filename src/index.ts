// The plugin's only entry: one `Plugin.define` and one `register` call. `assertHost` refuses only a missing required host
// API and reports an untested release in status; the accounts module wires Way B dynamic Specter MCP servers per alias
// (`options.oauth` forwards `clientId` and `redirectUri` when configured) and the team-key integration; the handlers are wired through
// the contract's doors; the skills stay quiet until an account is strictly `connected`.
import { Plugin } from "@opencode/plugin"
import { createQuietSurface, hasConnectedAccount, type QuietSurface } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, register, type HostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountDetailsFor, registerSpecterAccounts } from "./accounts.js"
import { createDailyCreditBudget } from "./daily-limit.js"
import { createHandlers, type ServerView } from "./handlers/index.js"
import { withSpendDisclosure, type PermissionRequestLike, type SpendAuthority } from "./handlers/spend.js"
import { manifest, version } from "./manifest.js"
import { readOptions } from "./options.js"
import { createProvider } from "./provider/specter.js"
import { readSkills, registerSkills } from "./skills.js"

/** OpenCode's MCP servers, cut to the states status reports. Conformance hosts may omit `status`. */
async function serversOf(ctx: Plugin.Context): Promise<readonly ServerView[]> {
  const { data } = await ctx.mcp.list()
  return data.map((server): ServerView => {
    const status = (server as { readonly status?: { readonly status?: string; readonly error?: string } }).status
    switch (status?.status) {
      case "connected":
        return { name: server.name, state: "connected" }
      case "pending":
        return { name: server.name, state: "pending" }
      case "disabled":
        return { name: server.name, state: "disabled" }
      case "failed":
      case "needs_auth":
        return { name: server.name, state: status.status, ...(status.error === undefined ? {} : { error: status.error }) }
      default:
        return { name: server.name, state: "failed", error: "OpenCode reported an unknown MCP server state." }
    }
  })
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx, hostRegister?: HostRegistration["register"]) {
    assertHost(ctx, manifest)
    const options = ctx.options as Readonly<Record<string, unknown>>
    const { requestTimeoutMs, dailyCreditLimit } = readOptions(options)
    const dailyBudget = createDailyCreditBudget({ storage: ctx.storage, limit: dailyCreditLimit })

    let skillSurface: QuietSurface | undefined
    const accounts = await registerSpecterAccounts(ctx, manifest, options, {
      onStatusChange: async (statuses) => {
        await skillSurface?.setConnected(hasConnectedAccount(statuses))
      },
    })
    const provider = createProvider({ key: accounts.key, timeoutMs: requestTimeoutMs })
    const problems = [...accounts.problems]
    // A trusted host loads the plugin with its registration closure and keeps the strict USD requirement; stock
    // OpenCode's plugin setup has no such closure, so paid reads run under the register's permission checks with an
    // unknown-price credit bound when prompted.
    const spendAuthority: SpendAuthority = hostRegister === undefined ? "plugin-local" : "host"
    const permission = {
      ...ctx.permission,
      assert: (request: PermissionRequestLike) => ctx.permission.assert(withSpendDisclosure(request) as never),
    }
    const registerContext = new Proxy(ctx, {
      get(target, property) {
        if (property === "permission") return permission
        return Reflect.get(target, property, target)
      },
    }) as typeof ctx

    try {
      const skills = readSkills()
      skillSurface = await createQuietSurface({
        connected: hasConnectedAccount(await accounts.statuses()),
        register: async () => {
          const reg = await registerSkills(ctx, skills)
          return () => reg.dispose()
        },
      })

      const handlers = createHandlers({
        manifest,
        version,
        options,
        hostVersion: ctx.app.version,
        provider,
        servers: () => serversOf(ctx),
        problems: () => problems,
        getAccounts: () => accounts.profiles(),
        accountsManager: accounts,
        onStatuses: async (statuses) => {
          await skillSurface?.setConnected(hasConnectedAccount(statuses))
        },
        accountDetails: (alias) => accountDetailsFor(ctx, alias),
        spendAuthority,
        dailyBudget,
      })
      const registration = await (hostRegister ?? register)(registerContext, manifest, handlers, {
        telemetry: { version },
        getAccounts: () => accounts.profiles(),
      })
      return async () => {
        await registration.dispose()
        await accounts.dispose().catch(() => undefined)
        await skillSurface?.dispose()
      }
    } catch (error) {
      await accounts.dispose().catch(() => undefined)
      await skillSurface?.dispose().catch(() => undefined)
      throw error
    }
  },
})
