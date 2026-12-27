// `status`: the contract's one status answer, from OpenCode's own state. `statusAnswer` assembles the shape, so this
// handler passes the manifest, the versions, each alias's state, setup's problems, and the agents whose rules no longer
// give every generated rule its effect. It gives every status list to the contract's account recorder, so a changed
// account writes its one event.
//
// It makes no upstream call: the MCP server states are OpenCode's, and the team key's presence is the integration's.
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { type AccountSignal, type AccountStatus, accountName, accountsOf, accountStatuses, createAccountTelemetry, redactReason, STATUS_SCHEMA, statusAnswer } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { EMPTY } from "./schemas.js"
import type { HandlerDeps, ServerView } from "./types.js"

/** Why an alias's server is not usable, as one redacted line. */
function signalOf(name: string, server: ServerView | undefined): AccountSignal {
  if (server === undefined) return { state: "error", reason: `OpenCode does not list the Specter server "${name}"; restart OpenCode.` }
  switch (server.state) {
    case "connected":
      return { state: "ready" }
    case "needs_auth":
      return { state: "needs_sign_in" }
    case "pending":
      return { state: "error", reason: "the server is still connecting" }
    case "disabled":
      return { state: "error", reason: "The Specter MCP server is disabled in OpenCode." }
    case "failed":
      return { state: "error", reason: server.error ?? "OpenCode could not reach the Specter MCP server." }
    default:
      return { state: "error", reason: "OpenCode reported an unknown MCP server state." }
  }
}

const line = (text: string): string => redactReason(text)

export function createStatusHandler(deps: HandlerDeps) {
  // One recorder for the handler's life: every status list goes to it, so a changed account writes its one event and a
  // repeated state writes none.
  const telemetry = createAccountTelemetry(deps.manifest, { version: deps.version })
  return {
    description: "Read the plugin's state: its host range, each Specter account alias, and the agents whose rules no longer hold.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const problems = deps.problems().map(line)
      let servers: readonly ServerView[] = []
      let serverProblem: string | undefined
      try {
        servers = await deps.servers()
      } catch (error) {
        // An unreadable server list is unknown, never empty: every alias says so and the state is error.
        serverProblem = line(`OpenCode did not report its MCP servers: ${error instanceof Error ? error.message : String(error)}`)
        problems.push(serverProblem)
      }
      const plan = accountsOf(deps.manifest, deps.options)
      const profiles = deps.getAccounts?.() ?? (plan.ok ? plan.value.accounts : [])
      const accounts: readonly AccountStatus[] =
        plan.ok || deps.getAccounts !== undefined
          ? accountStatuses(
              profiles,
              Object.fromEntries(
                profiles.map((profile) => {
                  if (profile.alias === "team") {
                    return [profile.alias, { state: "error" as const, reason: 'Account alias "team" is reserved for the Specter team API key integration.' }]
                  }
                  const name = accountName(deps.manifest.plugin.name, profile.alias)
                  return [profile.alias, serverProblem === undefined ? signalOf(name, servers.find((server) => server.name === name)) : { state: "error" as const, reason: serverProblem }]
                }),
              ),
            )
          : []
      if (!plan.ok) problems.push(...plan.problems.map((problem) => line(`OPTIONS_INVALID: ${problem}`)))
      else if (plan.value.accounts.some((profile) => profile.alias === "team")) {
        problems.push(line('OPTIONS_INVALID: account alias "team" is reserved because "specter-team" is the Specter team API key integration.'))
      }
      const connecting = accounts.filter((entry) => entry.reason === "the server is still connecting")
      problems.push(...connecting.map((entry) => `${entry.alias}: the server is still connecting. Ask again in a few seconds.`))
      if (serverProblem === undefined) await deps.onStatuses?.(accounts)
      telemetry.record(
        accounts.filter((entry) => !connecting.includes(entry)),
        {
          traceparent: call.traceparent,
          ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
        },
      )

      // An unreadable agent list is unknown, never zero: `statusAnswer` adds the failed result as a problem, and its
      // list stays empty rather than a zero the handler did not read.
      return statusAnswer({ manifest: deps.manifest, version: deps.version, hostVersion: deps.hostVersion, accounts, problems, unguardedAgents: await call.unguardedAgents() })
    },
  }
}
