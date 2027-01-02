// The built plugin in an embedded OpenCode 2.6.7 host, against the loopback fake. Nothing leaves the machine: close()
// fails the test if the host tried.
import { afterAll, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { request as httpRequest } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { makeEvent } from "@we-the-rebel-alliance/plugin-contract/events"
import { createFixture, createSpecterFixtureState, SPECTER_FIXTURE_SINCE, SPECTER_REST_ORIGIN, SPECTER_SERVER_DATE, SPECTER_TEAM_KEY } from "../conformance/synthetic-fixture.js"
import { AUTHORIZATION_SERVER, FAKE_COMPANY, FAKE_SEARCHES, SPECTER_MCP_ORIGIN } from "./fake-specter.js"
import {
  agentRules,
  cleanup,
  pluginState,
  rpc,
  session,
  sessionWithRules,
  specterServer,
  startFixtureHost,
  startHost,
  status,
  until,
  type FixtureHost,
  type Host,
} from "./harness.js"

afterAll(cleanup)

/** An invented team key: never a real one. */
const TEAM_KEY = "team-key-for-the-host-test"
/** The team-key integration's id, which is not an account. */
const TEAM_INTEGRATION = "specter-team"
/** The skill directories the package ships, read from disk: the test asserts what the plugin registers. */
const REPO = fileURLToPath(new URL("../../", import.meta.url))
const DISK_SKILLS = readdirSync(join(REPO, "skills"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
const ROUTES = JSON.parse(readFileSync(join(REPO, "fixtures", "routes.json"), "utf8")) as {
  readonly positive: Readonly<Record<string, Record<string, unknown>>>
  readonly blocked?: Readonly<Record<string, string>>
  readonly negative: Readonly<Record<string, readonly { readonly input: Record<string, unknown>; readonly code: string; readonly rpcCode?: string }[]>>
}

let calls = 0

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

/**
 * Runs one of the plugin's tools through the host's own executor, as the agent's session: any permission prompt is
 * answered `decision`, and the call's output or error is returned.
 */
async function toolRunById(
  host: Host | FixtureHost,
  sessionID: string,
  toolID: string,
  action: string,
  input: Record<string, unknown>,
  decision: "once" | "always" | "reject" = "once",
  observe?: (request: Record<string, unknown>, info: { readonly settled: boolean; readonly callID?: string }) => void | Promise<void>,
) {
  const executor = await until(`${toolID} is registered`, async () => (await host.probe().tool.list()).find((item) => item.id === toolID))
  const context = { sessionID, agent: "build", messageID: "msg_host_test", id: `call_host_test_${++calls}`, signal: new AbortController().signal, progress: async () => {} }
  let settled = false
  const result = executor
    .execute(input as never, context as never)
    .then(
      (value) => ({ ok: true as const, value: value as { output?: unknown; content?: unknown } }),
      (error: unknown) => ({ ok: false as const, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }),
    )
    .finally(() => (settled = true))
  let asked: string | undefined
  let askedRequest: Record<string, unknown> | undefined
  while (!settled) {
    const pending = await host.client.permission.list({ sessionID })
    const request = pending.find((item) => item.action === action)
    if (request) {
      asked = request.action
      askedRequest = request as unknown as Record<string, unknown>
      if (observe !== undefined) await observe(askedRequest, { settled, callID: context.id })
      await host.client.permission.reply({ sessionID, requestID: request.id, decision })
      break
    }
    await waitBriefly(result, 25)
  }
  return { asked, askedRequest, ...(await result) }
}

/** Runs one of the plugin's own tools through the host's own executor, as the agent's session. */
async function toolRun(
  host: Host | FixtureHost,
  sessionID: string,
  method: string,
  input: Record<string, unknown>,
  decision: "once" | "always" | "reject" = "once",
  observe?: (request: Record<string, unknown>, info: { readonly settled: boolean; readonly callID?: string }) => void | Promise<void>,
) {
  return toolRunById(host, sessionID, `specter_${method}`, `specter.${method}`, input, decision, observe)
}

/** Connects the synthetic team key on a fixture-backed host. */
async function connectFixtureKey(host: FixtureHost, key = SPECTER_TEAM_KEY) {
  await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key, label: "team", location: host.location } as never)
}

const DYNAMIC_ACCOUNTS_STORAGE_KEY = `plugin:${[..."specter"].map((value) => value.charCodeAt(0).toString(16).padStart(4, "0")).join("")}:accounts.dynamic.v1`
const EXPECTED_MCP_URL = "https://mcp.tryspecter.com/mcp"

/** OpenCode 2.6.7 derives an MCP server's integration id from its name and URL. */
function expectedMcpIntegrationID(serverName: string): string {
  return `mcp_${createHash("sha1").update(serverName + "\0" + EXPECTED_MCP_URL).digest("hex").slice(0, 16)}`
}

function expectedServerIdentity(name: string): { readonly name: string; readonly integrationID: string } {
  return { name, integrationID: expectedMcpIntegrationID(name) }
}

function expectedAccountListing(alias: string): Record<string, unknown> {
  const server = `specter-${alias}`
  return { account: alias, server, integrationID: expectedMcpIntegrationID(server), active: false }
}

function expectedMcpSetupAttempt() {
  return {
    method: "POST",
    url: "https://mcp.tryspecter.com/mcp?codemode=false",
    path: "/mcp",
    query: { codemode: "false" },
    apiKey: false,
    status: 401,
    stateUnchanged: true,
    effectCount: 0,
  }
}

function expectMcpSetupAttempt(attempt: { readonly body?: string } | undefined): void {
  expect(attempt).toMatchObject(expectedMcpSetupAttempt())
  expect(typeof attempt?.body).toBe("string")
}

function expectOnlyMcpSetupAttempt(requests: readonly { readonly body: string }[]): void {
  expect(requests).toHaveLength(1)
  expectMcpSetupAttempt(requests[0])
}

function expectMcpSetupAppended(requests: readonly { readonly body: string }[], previousLength: number): void {
  expect(requests).toHaveLength(previousLength + 1)
  expectMcpSetupAttempt(requests[previousLength])
}

/** Reads the durable dynamic-account record from the host's SQLite plugin storage. */
function storedDynamicRecords(host: FixtureHost): Record<string, unknown>[] | undefined {
  const database = new Database(join(host.root, "opencode.db"), { readonly: true })
  try {
    const rows = database.query("SELECT key, value FROM kv WHERE key LIKE ?").all("%accounts.dynamic.v1") as { key: string; value: string }[]
    if (rows.length === 0) return undefined
    expect(rows).toHaveLength(1)
    expect(rows[0]!.key).toBe(DYNAMIC_ACCOUNTS_STORAGE_KEY)
    return JSON.parse(rows[0]!.value) as Record<string, unknown>[]
  } finally {
    database.close()
  }
}

function restFixtureUrl(path: string, params: readonly (readonly [string, string])[] = []): string {
  const url = new URL(path, SPECTER_REST_ORIGIN)
  for (const [key, value] of params) url.searchParams.append(key, value)
  return url.href
}

const SNAPSHOT_COLUMNS = [
  { key: "id", label: "Id" },
  { key: "name", label: "Name" },
  { key: "domain", label: "Domain" },
  { key: "website", label: "Website" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "industry", label: "Industry" },
  { key: "growthStage", label: "Growth stage" },
  { key: "employeeCount", label: "Employees" },
  { key: "employeeCountRange", label: "Employee range" },
  { key: "foundedYear", label: "Founded" },
  { key: "totalFundingUsd", label: "Total funding (USD)" },
  { key: "lastFundingType", label: "Last funding" },
  { key: "lastUpdated", label: "Last updated" },
  { key: "description", label: "Description" },
] as const

function companyViewOf(company: Record<string, unknown>): Record<string, unknown> {
  const website = typeof company["website"] === "object" && company["website"] !== null ? (company["website"] as Record<string, unknown>) : undefined
  const hq = typeof company["hq"] === "object" && company["hq"] !== null ? (company["hq"] as Record<string, unknown>) : undefined
  const funding = typeof company["funding"] === "object" && company["funding"] !== null ? (company["funding"] as Record<string, unknown>) : undefined
  const industry = Array.isArray(company["industry"]) ? company["industry"].join(", ") : company["industry"]
  return {
    id: company["id"],
    ...(company["organization_name"] === undefined ? {} : { name: company["organization_name"] }),
    ...(website?.["domain"] === undefined ? {} : { domain: website["domain"] }),
    ...(website?.["url"] === undefined ? {} : { website: website["url"] }),
    ...(hq?.["city"] === undefined ? {} : { city: hq["city"] }),
    ...(hq?.["country"] === undefined ? {} : { country: hq["country"] }),
    ...(industry === undefined ? {} : { industry }),
    ...(company["growth_stage"] === undefined ? {} : { growthStage: company["growth_stage"] }),
    ...(company["employee_count"] === undefined ? {} : { employeeCount: company["employee_count"] }),
    ...(company["employee_count_range"] === undefined ? {} : { employeeCountRange: company["employee_count_range"] }),
    ...(company["founded_year"] === undefined ? {} : { foundedYear: company["founded_year"] }),
    ...(funding?.["total_funding_usd"] === undefined ? {} : { totalFundingUsd: funding["total_funding_usd"] }),
    ...(funding?.["last_funding_type"] === undefined ? {} : { lastFundingType: funding["last_funding_type"] }),
    ...(company["last_updated"] === undefined ? {} : { lastUpdated: company["last_updated"] }),
    ...(company["description"] === undefined ? {} : { description: company["description"] }),
  }
}

function snapshotRowOf(company: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const view = companyViewOf(company)
  const row: Record<string, string | number | boolean | null> = {}
  for (const { key } of SNAPSHOT_COLUMNS) {
    const value = view[key]
    row[key] = typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null
  }
  return row
}

function fixtureEvents(account: string, searchId: string): Record<string, unknown>[] {
  const state = createSpecterFixtureState()
  const observedAt = new Date(SPECTER_SERVER_DATE).toISOString()
  return state.savedResults[searchId]!.map(({ company_id }) => {
    const company = state.companies[company_id]!
    return makeEvent({
      source: "saved",
      account,
      external_id: `company:${company_id}`,
      kind: "x-specter/company",
      occurred_at: observedAt,
      thread: null,
      actors: [],
      title: String(company["organization_name"]),
      text: "",
      url: null,
      labels: [],
    }) as unknown as Record<string, unknown>
  })
}

function expectSingleApprovedAttempt(host: FixtureHost, before: number, expected: { readonly method: string; readonly url: string; readonly body?: string }) {
  const sent = host.provider.requests.slice(before)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    method: expected.method,
    url: expected.url,
    path: new URL(expected.url).pathname,
    query: Object.fromEntries(new URL(expected.url).searchParams),
    apiKey: true,
    body: expected.body ?? "",
    status: 200,
    stateUnchanged: true,
    effectCount: 0,
  })
  expect(sent[0]!.errorCode).toBeUndefined()
}

function expectEmptyPendingAsks(host: FixtureHost, sessionID: string): Promise<void> {
  return host.client.permission.list({ sessionID }).then((pending) => {
    expect(pending).toEqual([])
  })
}

/** Compares the committed built entry with the entry in a fresh local pack, once per test process. */
let packedEntryCheck: Promise<void> | undefined
function checkPackedEntryMatchesDist(): Promise<void> {
  packedEntryCheck ??= (async () => {
    const scratch = mkdtempSync(join(tmpdir(), "specter-fixture-pack-"))
    try {
      const packed = Bun.spawnSync(["npm", "pack", "--ignore-scripts", "--pack-destination", scratch], {
        cwd: REPO,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 60_000,
        killSignal: "SIGKILL",
      })
      if (packed.exitCode !== 0) throw new Error(`npm pack failed: ${packed.stderr.toString()}`)
      const tarballs = readdirSync(scratch).filter((name) => name.endsWith(".tgz"))
      expect(tarballs).toHaveLength(1)
      const extracted = Bun.spawnSync(["tar", "-xOf", join(scratch, tarballs[0]!), "package/dist/index.js"], {
        cwd: REPO,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 60_000,
        killSignal: "SIGKILL",
      })
      if (extracted.exitCode !== 0) throw new Error(`tar extract failed: ${extracted.stderr.toString()}`)
      expect(Buffer.compare(Buffer.from(extracted.stdout), readFileSync(join(REPO, "dist", "index.js")))).toBe(0)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })()
  return packedEntryCheck
}

/** A GET over plain HTTP, outside the fetch router, which allows no loopback but the fake and follows no redirect. */
function get(url: string): Promise<{ status: number; location: string | null }> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest(url, { method: "GET" }, (response) => {
      response.resume()
      resolve({ status: response.statusCode ?? 0, location: response.headers.location ?? null })
    })
    sent.on("error", reject)
    sent.end()
  })
}

/** Completes OpenCode's sign-in for one alias against the loopback fake and waits for its tools to be listed. */
async function signInMcp(host: Host, alias = "work") {
  const serverName = alias === "default" ? "specter" : `specter-${alias}`
  const server = await until(`${serverName} asks for a sign-in`, async () => {
    const found = await specterServer(host, serverName)
    return found?.status.status === "needs_auth" ? found : undefined
  })
  const integrationID = server.integrationID!
  const { data: integration } = await host.client.integration.get({ integrationID, location: host.location } as never)
  const oauth = (host.client.integration as unknown as { oauth: { connect: (input: object) => Promise<{ data: { attemptID: string; url: string } }> } }).oauth
  const { data: attempt } = await oauth.connect({ integrationID, methodID: (integration as unknown as { methods: { id: string }[] }).methods[0]!.id, location: host.location })
  const consent = await get(attempt.url.replace(SPECTER_MCP_ORIGIN, host.fake.origin))
  expect(consent.status).toBe(302)
  await get(consent.location!)
  return await until(
    `${serverName} connects and OpenCode lists its tools`,
    async () => {
      const answer = await status(host)
      const accounts = answer.ok ? (answer.output["accounts"] as { alias?: string; state?: string }[] | undefined) : undefined
      return accounts?.some((account) => account.alias === alias && account.state === "ready") && (await host.probe().tool.list()).some((tool) => tool.id.startsWith(`specter-${alias}_`))
        ? answer
        : undefined
    },
    60_000,
  )
}

describe("the plugin in a host", () => {
  test("registers one Specter server per alias, the team-key integration, and answers status", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {}, personal: {} } } })
    try {
      expect(await pluginState(host)).toEqual({ status: "active" })
      await until("the work server is listed", () => specterServer(host, "specter-work"))
      await until("the personal server is listed", () => specterServer(host, "specter-personal"))
      await until("both servers ask for a sign-in", async () => {
        const work = await specterServer(host, "specter-work")
        const personal = await specterServer(host, "specter-personal")
        return work?.status.status === "needs_auth" && personal?.status.status === "needs_auth"
      })
      const { data } = await host.client.integration.get({ integrationID: TEAM_INTEGRATION, location: host.location } as never)
      expect((data as { name: string }).name).toBe("Specter team API key")
      expect(((data as { methods: { type: string }[] }).methods ?? []).map((method) => method.type)).toEqual(["key"])

      const answer = await status(host)
      expect(answer.ok).toBe(true)
      if (!answer.ok) return
      expect(answer.output).toMatchObject({
        name: "specter",
        host: { version: "2.6.7", range: "2.6.7", tested: [] },
        state: "needs_sign_in",
        accounts: [
          { alias: "work", state: "needs_sign_in" },
          { alias: "personal", state: "needs_sign_in" },
        ],
        unguardedAgents: [],
        nextStep: "Open /mcps, choose specter-work and sign in, or run: opencode mcp auth specter-work",
      })
      // Permissions are allow-by-default under access all: every generated own-method rule is an allow the base allow
      // already covers, so no extra rule is inserted and there is no wildcard rule over an alias's MCP server.
      const rules = (await agentRules(host)).get("build") ?? []
      expect(rules.some((rule) => rule.action === "specter-work_*" || rule.action === "specter-personal_*")).toBe(false)
      expect(rules.some((rule) => rule.action.startsWith("specter."))).toBe(false)
      expect(rules.filter((rule) => rule.action === "*" || rule.action === "specter.list_saved_searches").at(-1)?.effect).toBe("allow")
      // Status makes no upstream call.
      expect(host.fake.requests.filter((request) => request.path.startsWith("/api/"))).toEqual([])
      expect(JSON.stringify(answer.output)).not.toContain(TEAM_KEY)
    } finally {
      await host.close()
    }
  }, 240_000)

  test("registers the default account as the specter MCP server", async () => {
    const host = await startHost()
    try {
      await until("the default specter server is listed", () => specterServer(host, "specter"))
      const { data } = await host.client.mcp.list({ location: host.location })
      // No accounts option means one default account, whose server is the bare plugin name, never `specter-default`.
      expect(data.map((server) => server.name).filter((name) => name === "specter" || name.startsWith("specter-"))).toEqual(["specter"])
    } finally {
      await host.close()
    }
  }, 240_000)

  test("parity: every own method is a host tool", async () => {
    const host = await startHost()
    try {
      const tools = await host.probe().tool.list()
      const own = tools.map((tool) => tool.id).filter((id) => id.startsWith("specter_")).sort()
      expect(own).toEqual([
        "specter_accounts_add",
        "specter_accounts_list",
        "specter_accounts_remove",
        "specter_companies_snapshot",
        "specter_events_list",
        "specter_get_company",
        "specter_list_saved_searches",
        "specter_probe",
        "specter_saved_search_results",
        "specter_saved_searches_snapshot",
        "specter_search_companies",
        "specter_status",
      ])
      const listed = await rpc(host, "accounts_list", {})
      expect(listed.ok).toBe(true)
      if (listed.ok) {
        expect(listed.output).toMatchObject({
          accounts: [{ account: "default", server: "specter", active: false }],
          trust: "untrusted",
        })
      }
    } finally {
      await host.close()
    }
  }, 120_000)

  test("keeps skills quiet while no account is connected in the real host", async () => {
    const host = await startHost()
    try {
      const { data } = await host.client.skill.list({ location: host.location })
      const ours = data.filter((skill) => DISK_SKILLS.includes(String(skill.id)))
      expect(ours).toEqual([])
    } finally {
      await host.close()
    }
  }, 120_000)

  test("its own tools read Specter with the team key, block paid reads, and never leak the key", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {}, personal: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const sessionID = await session(host)

      // Free reads run without asking.
      const listed = await toolRun(host, sessionID, "list_saved_searches", {})
      expect(listed.asked).toBeUndefined()
      expect(listed.ok && (listed.value.output as { options: unknown[] }).options).toEqual([{ id: "5432", label: `${FAKE_SEARCHES[0]!.name} (companies, 1 new, 2 total)` }])
      const resolved = await toolRun(host, sessionID, "search_companies", { domains: [FAKE_COMPANY.website.domain] })
      expect(resolved.ok && (resolved.value.output as { resolved: { matches: { id: string }[] }[] }).resolved[0]!.matches[0]!.id).toBe(FAKE_COMPANY.id)

      // Paid reads are allowed by default under access all, run under OpenCode's rules with no USD claim, and report
      // measured credits; a user ask rule prompts with the unknown-price credit bound (proved in its own test below).
      const charged = await toolRun(host, sessionID, "get_company", { id: FAKE_COMPANY.id })
      expect(charged.asked).toBeUndefined()
      expect(charged.ok).toBe(true)
      expect(charged.ok && (charged.value.output as { company: { id: string }; cost: { credits: number } })).toMatchObject({
        company: { id: FAKE_COMPANY.id },
        cost: { credits: 1 },
      })
      const results = await toolRun(host, sessionID, "saved_search_results", { searchId: "5432" })
      expect(results.asked).toBeUndefined()
      expect(results.ok).toBe(true)
      expect(results.ok && (results.value.output as { cost: { credits: number }; companies: { id: string }[] })).toMatchObject({
        cost: { credits: 1 },
        companies: [{ id: FAKE_COMPANY.id }],
      })

      // A billable page returns the provider's measured cost.
      const billable = await toolRun(host, sessionID, "events_list", { account: "work", scope: { search: "5432" }, since: "2026-12-01T00:00:00.000Z", limit: 100 })
      expect(billable.asked).toBeUndefined()
      expect(billable.ok).toBe(true)
      expect(billable.ok && (billable.value.output as { cost: { units: { per: string; count: number }[] } }).cost).toEqual({ units: [{ per: "company", count: 1 }] })

      // An expired cursor answers its uncharged gap page without a provider request; its probe names the unverified key owner.
      const since = "2020-01-01T00:00:00.000Z"
      const page = await toolRun(host, sessionID, "events_list", { account: "work", scope: { search: "5432" }, since })
      expect(page.asked).toBeUndefined()
      const output = page.ok
        ? (page.value.output as {
            account: string
            events: { external_id: string }[]
            cursor: string
            plugin: string
            scope: Record<string, string>
            gap: { reason: string; since: string }
            cost: { units: { per: string; count: number }[] }
          })
        : undefined
      expect(output?.account).toBe("work")
      expect(output?.events).toEqual([])
      expect(output?.gap).toEqual({ reason: "expired", since: "2020-01-01T00:00:00.000Z" })
      expect(output?.cost).toEqual({ units: [{ per: "company", count: 0 }] })
      expect(output?.cursor).toEqual(expect.any(String))
      expect(output?.plugin).toBe("@we-the-rebel-alliance/specter-plugin")
      expect(output?.scope).toEqual({ search: "5432" })
      const probe = await rpc(host, "probe", { account: "work" }, sessionID)
      expect(probe.ok && (probe.output as { owner: unknown }).owner).toEqual({ id: "unverified:specter-team-key", label: "Specter team API key", verified: false })
      expect(probe.ok && (probe.output as { account: string }).account).toBe("work")

      // The same uncharged gap page over the RPC door. Its output schema carries pattern keywords, which the host refuses
      // when the schema is untrusted; plugin-contract marks it trusted, so the answer encodes.
      const rpcSessionID = await sessionWithRules(host, [{ action: "specter.events_list", resource: "*", effect: "allow" }])
      const overRpc = await rpc(host, "events_list", { account: "work", scope: { search: "5432" }, since }, rpcSessionID)
      expect(overRpc.ok, overRpc.ok ? "" : `${overRpc.code}: ${overRpc.message}`).toBe(true)
      if (overRpc.ok) {
        const rpcPage = overRpc.output as {
          readonly account: string
          readonly events: readonly { readonly external_id: string }[]
          readonly cursor: string
          readonly plugin: string
          readonly scope: Record<string, string>
          readonly trust: string
          readonly gap: { readonly reason: string; readonly since: string }
        }
        expect(rpcPage.account).toBe("work")
        expect(rpcPage.events).toEqual([])
        expect(rpcPage.gap).toEqual({ reason: "expired", since: "2020-01-01T00:00:00.000Z" })
        expect(rpcPage.cursor).toEqual(expect.any(String))
        expect(rpcPage.plugin).toBe("@we-the-rebel-alliance/specter-plugin")
        expect(rpcPage.scope).toEqual({ search: "5432" })
        expect(rpcPage.trust).toBe("untrusted")
      }

      // Every REST call carried the key in X-API-Key and nothing else, and only documented paths were asked.
      const rest = host.fake.requests.filter((request) => request.path.startsWith("/api/"))
      expect(rest.every((request) => request.apiKey && !request.bearer)).toBe(true)
      expect(rest.map((request) => `${request.method} ${request.path}`)).toContain("GET /api/v1/searches")
      expect(rest.map((request) => `${request.method} ${request.path}`)).toContain("GET /api/v1/searches/companies/5432/results")
      expect(rest.map((request) => `${request.method} ${request.path}`)).toContain(`GET /api/v1/companies/${FAKE_COMPANY.id}`)
      expect(JSON.stringify([listed, resolved, charged, results, billable, page, probe, overRpc])).not.toContain(TEAM_KEY)
      // A cursor from work is refused under personal, before any provider request.
      const resultsBefore = rest.filter((request) => request.path === "/api/v1/searches/companies/5432/results").length
      const crossed = await toolRun(host, sessionID, "events_list", { account: "personal", scope: { search: "5432" }, cursor: output!.cursor })
      expect(crossed.ok).toBe(false)
      expect(!crossed.ok && crossed.error).toMatch(/CURSOR_INVALID/)
      expect(host.fake.requests.filter((request) => request.path === "/api/v1/searches/companies/5432/results").length).toBe(resultsBefore)
    } finally {
      await host.close()
    }
  }, 300_000)

  // Specter advertises both registration routes; OpenCode prefers a client ID metadata document, and registers dynamically
  // when the server does not offer one.
  test.each(["cimd", "dcr"] as const)("completes OpenCode's sign-in against Specter's published OAuth metadata (%s), then lists the server's tools", async (route) => {
    const host = await startHost({ options: { access: "all", accounts: { work: {} } }, fake: { cimd: route === "cimd" } })
    try {
      const server = await until("the specter-work server asks for a sign-in", async () => {
        const found = await specterServer(host, "specter-work")
        return found?.status.status === "needs_auth" ? found : undefined
      })
      const integrationID = server.integrationID!
      const { data: integration } = await host.client.integration.get({ integrationID, location: host.location } as never)
      const oauth = (host.client.integration as unknown as { oauth: { connect: (input: object) => Promise<{ data: { attemptID: string; url: string } }> } }).oauth
      const { data: attempt } = await oauth.connect({ integrationID, methodID: (integration as unknown as { methods: { id: string }[] }).methods[0]!.id, location: host.location })
      // The browser's part: Specter's authorization endpoint (here the fake, at Specter's address) consents and redirects
      // to OpenCode's loopback callback.
      expect(attempt.url.startsWith(AUTHORIZATION_SERVER.authorization_endpoint)).toBe(true)
      const consent = await get(attempt.url.replace(SPECTER_MCP_ORIGIN, host.fake.origin))
      expect(consent.status).toBe(302)
      expect(consent.location).toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\//)
      expect(new URL(consent.location!).searchParams.get("iss")).toBe(AUTHORIZATION_SERVER.issuer)
      await get(consent.location!)
      const signedIn = await until(
        "the server connects and OpenCode lists its tools",
        async () => {
          const answer = await status(host)
          const accounts = answer.ok ? (answer.output["accounts"] as { state?: string }[] | undefined) : undefined
          return accounts?.[0]?.state === "ready" && (await host.probe().tool.list()).some((tool) => tool.id.startsWith("specter-work_fake_")) ? answer : undefined
        },
        60_000,
      )
      expect(signedIn.ok).toBe(true)
      const vendorTools = (await host.probe().tool.list())
        .map((tool) => tool.id)
        .filter((id) => id.startsWith("specter-work_"))
        .sort()
      expect(vendorTools).toEqual(["specter-work_fake_other_tool", "specter-work_fake_read_tool", "specter-work_unknown_read_tool", "specter-work_unknown_write_tool"])
      // OpenCode 2.6.7 probes `server/discover` first when the server declares no protocol, and the 401 is the challenge
      // that starts the sign-in. The host may send one legacy `initialize` fallback after that 401; standard §8 item 4
      // says no `initialize` follows. That is a host/standard discrepancy, not a plugin behaviour. The 401-final rule
      // itself is proved against the contract's own harness in test/unit/mcp-probe.test.ts, so this host test asserts
      // what the host must do: discover first, no unauthenticated `tools/list`, and a listing only with the bearer.
      const requests = host.fake.requests.filter((request) => request.rpc !== undefined)
      const unauthenticated = requests.filter((request) => !request.bearer).map((request) => request.rpc)
      expect(unauthenticated[0]).toBe("server/discover")
      // The host's known legacy initialize fallback after 401 is not a contract behaviour; the 401-final rule is proved
      // against the contract's own harness in test/unit/mcp-probe.test.ts.
      expect(unauthenticated).toContain("initialize")
      expect(requests.filter((request) => request.rpc === "tools/list" && !request.bearer)).toEqual([])
      expect(requests.filter((request) => request.rpc === "tools/list").every((request) => request.bearer)).toBe(true)
      // The two invented tools are passed through under the server's name, with no plugin wildcard rule over them.
      const rules = (await agentRules(host)).get("build") ?? []
      expect(rules.some((rule) => rule.action === "specter-work_*")).toBe(false)
      const sessionID = await session(host)
      expect(sessionID.length).toBeGreaterThan(0)
      // The sign-in never touches the REST API or the team key.
      expect(host.fake.requests.filter((request) => request.path.startsWith("/api/") || request.apiKey)).toEqual([])
    } finally {
      await host.close()
    }
  }, 240_000)

  test("route fixture: every own method answers a positive case and refuses a negative case over RPC and the agent tool", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {}, personal: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const rpcSessionID = await sessionWithRules(host, [{ action: "specter.*", resource: "*", effect: "allow" }])
      const toolSessionID = await session(host)

      for (const [method, input] of Object.entries(ROUTES.positive)) {
        const blocked = ROUTES.blocked?.[method]
        const overRpc = await rpc(host, method, input, rpcSessionID)
        if (blocked !== undefined) {
          expect(overRpc.ok, `${method} over RPC`).toBe(false)
          if (!overRpc.ok) expect(overRpc.code, `${method} over RPC`).toBe(blocked)
        } else {
          expect(overRpc.ok, `${method} over RPC`).toBe(true)
        }
      }
      for (const [method, input] of Object.entries(ROUTES.positive)) {
        const blocked = ROUTES.blocked?.[method]
        const overTool = await toolRun(host, toolSessionID, method, input)
        if (blocked !== undefined) {
          expect(overTool.ok, `${method} over the agent tool`).toBe(false)
          if (!overTool.ok) expect(overTool.error, `${method} over the agent tool`).toContain(blocked)
        } else {
          expect(overTool.ok, `${method} over the agent tool`).toBe(true)
        }
      }
      for (const [method, cases] of Object.entries(ROUTES.negative)) {
        for (const item of cases) {
          const overRpc = await rpc(host, method, item.input, rpcSessionID)
          expect(overRpc.ok, `${method} ${item.code} over RPC`).toBe(false)
          if (!overRpc.ok) expect(overRpc.code, `${method} ${item.code} over RPC`).toBe(item.rpcCode ?? item.code)
          const overTool = await toolRun(host, toolSessionID, method, item.input)
          expect(overTool.ok, `${method} ${item.code} over the agent tool`).toBe(false)
          if (!overTool.ok) expect(overTool.error, `${method} ${item.code} over the agent tool`).toContain(item.code)
        }
      }
    } finally {
      await host.close()
    }
  }, 240_000)

  test("account boundaries: two aliases require an account, refuse an unknown one, and keep team tools account-free", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {}, personal: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const sessionID = await sessionWithRules(host, [{ action: "specter.*", resource: "*", effect: "allow" }])

      const missing = await rpc(host, "probe", {}, sessionID)
      expect(missing.ok).toBe(false)
      expect(!missing.ok && missing.code).toBe("ACCOUNT_REQUIRED")
      const unknown = await rpc(host, "probe", { account: "nobodyhere" }, sessionID)
      expect(unknown.ok).toBe(false)
      expect(!unknown.ok && unknown.code).toBe("ACCOUNT_UNKNOWN")
      const known = await rpc(host, "probe", { account: "work" }, sessionID)
      expect(known.ok).toBe(true)

      const missingFeed = await rpc(host, "events_list", { source: "saved", scope: { search: "5432" } }, sessionID)
      expect(missingFeed.ok).toBe(false)
      expect(!missingFeed.ok && missingFeed.code).toBe("ACCOUNT_REQUIRED")
      const unknownFeed = await rpc(host, "events_list", { account: "nobodyhere", source: "saved", scope: { search: "5432" } }, sessionID)
      expect(unknownFeed.ok).toBe(false)
      expect(!unknownFeed.ok && unknownFeed.code).toBe("ACCOUNT_UNKNOWN")

      // The team key serves the own REST tools without an account; paid reads run under allow-by-default access all.
      const listed = await rpc(host, "list_saved_searches", {}, sessionID)
      expect(listed.ok).toBe(true)
      const paidSession = await session(host)
      const listedFree = await toolRun(host, paidSession, "list_saved_searches", {})
      expect(listedFree.ok).toBe(true)
      const paid = await toolRun(host, paidSession, "saved_search_results", { searchId: "5432" })
      expect(paid.asked).toBeUndefined()
      expect(paid.ok).toBe(true)
      expect(paid.ok && (paid.value.output as { cost: { credits: number } }).cost).toEqual({ credits: 1 })

      // The plugin declares no write route of its own, and an unknown method is refused with no provider effect.
      const beforeUnknown = host.fake.requests.length
      const unknownMethod = await rpc(host, "create_company", {}, sessionID)
      expect(unknownMethod.ok).toBe(false)
      expect(host.fake.requests.length, "an unknown method made no provider calls").toBe(beforeUnknown)
    } finally {
      await host.close()
    }
  }, 240_000)

  test("register's one gate asserts each declared operation: a deny on default:companies.get refuses get_company", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      // `accounts: none` methods run as the register's internal `default` account, so that is the resource its gate names.
      const sessionID = await sessionWithRules(host, [{ action: "specter.get_company", resource: "default:companies.get", effect: "deny" }])
      const denied = await toolRun(host, sessionID, "get_company", { id: FAKE_COMPANY.id })
      expect(denied.ok).toBe(false)
      expect(!denied.ok && denied.error).toMatch(/PERMISSION_DENIED/)
      expect(host.fake.requests.filter((request) => request.path === `/api/v1/companies/${FAKE_COMPANY.id}`)).toEqual([])
    } finally {
      await host.close()
    }
  }, 240_000)

  test("a user ask rule prompts each paid read with its credit bound; a rejection makes zero provider calls and an approval reads the synthetic fixture", async () => {
    const host = await startHost({ options: { access: "all", accounts: { work: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const since = new Date(Date.now() - 86_400_000).toISOString()
      const cases = [
        {
          method: "get_company",
          input: { id: FAKE_COMPANY.id },
          account: "default",
          cost: "price unknown: unit credits, limit 1",
          path: `/api/v1/companies/${FAKE_COMPANY.id}`,
          verify: (output: Record<string, unknown>) =>
            expect(output).toMatchObject({ company: { id: FAKE_COMPANY.id, name: FAKE_COMPANY.organization_name }, cost: { credits: 1 } }),
        },
        {
          method: "saved_search_results",
          input: { searchId: "5432" },
          account: "default",
          cost: "price unknown: unit credits, limit 25",
          path: "/api/v1/searches/companies/5432/results",
          verify: (output: Record<string, unknown>) =>
            expect(output).toMatchObject({
              searchId: "5432",
              page: 0,
              limit: 25,
              truncated: false,
              companies: [{ id: FAKE_COMPANY.id, name: FAKE_COMPANY.organization_name }],
              cost: { credits: 1 },
            }),
        },
        {
          method: "companies_snapshot",
          input: { account: "work", source: "companies", searchId: "5432", limit: 25 },
          account: "work",
          cost: "price unknown: unit credits, limit 25",
          path: "/api/v1/searches/companies/5432/results",
          verify: (output: Record<string, unknown>) =>
            expect(output).toMatchObject({
              account: "work",
              data: { rows: [{ id: FAKE_COMPANY.id, name: FAKE_COMPANY.organization_name }], rowCount: 1, truncated: false },
              cost: { units: [{ per: "company", count: 1 }] },
            }),
        },
        {
          method: "events_list",
          input: { account: "work", source: "saved", scope: { search: "5432" }, since, limit: 100 },
          account: "work",
          cost: "price unknown: unit credits, limit 25",
          path: "/api/v1/searches/companies/5432/results",
          verify: (output: Record<string, unknown>) =>
            expect(output).toMatchObject({
              account: "work",
              source: "saved",
              scope: { search: "5432" },
              events: [{ external_id: `company:${FAKE_COMPANY.id}`, title: FAKE_COMPANY.organization_name }],
              cost: { units: [{ per: "company", count: 1 }] },
            }),
        },
      ] as const
      const askSession = await sessionWithRules(
        host,
        cases.map((item) => ({ action: `specter.${item.method}`, resource: "*", effect: "ask" as const })),
      )
      for (const item of cases) {
        const before = host.fake.requests.length
        const denied = await toolRun(host, askSession, item.method, item.input, "reject")
        expect(denied.asked, item.method).toBe(`specter.${item.method}`)
        expect(denied.askedRequest, item.method).toMatchObject({
          save: [`${item.account}:*`],
          metadata: { required: true, input: { cost: item.cost } },
        })
        expect(denied.askedRequest, item.method).not.toHaveProperty("metadata.input.usd")
        expect(denied.ok, item.method).toBe(false)
        if (!denied.ok) expect(denied.error, item.method).toMatch(/PERMISSION_DENIED|rejected/i)
        expect(host.fake.requests.length, `${item.method} rejection made zero provider calls`).toBe(before)
      }
      for (const item of cases) {
        const before = host.fake.requests.length
        const approved = await toolRun(host, askSession, item.method, item.input, "once")
        expect(approved.asked, item.method).toBe(`specter.${item.method}`)
        expect(approved.ok, item.method).toBe(true)
        if (!approved.ok) continue
        item.verify(approved.value.output as Record<string, unknown>)
        const sent = host.fake.requests.slice(before)
        expect(
          sent.map((request) => `${request.method} ${request.path}`),
          item.method,
        ).toEqual([`GET ${item.path}`])
      }
      const freeSession = await session(host)
      const free = await toolRun(host, freeSession, "list_saved_searches", {})
      expect(free.asked).toBeUndefined()
      expect(free.ok).toBe(true)
    } finally {
      await host.close()
    }
  }, 300_000)

  test("undeclared MCP read and write tools are discovered but refused under read-only and declined ask-changes without dispatch", async () => {
    const expectedTools = ["specter-work_fake_other_tool", "specter-work_fake_read_tool", "specter-work_unknown_read_tool", "specter-work_unknown_write_tool"]
    const unknownTools = ["specter-work_unknown_read_tool", "specter-work_unknown_write_tool"]
    const readOnly = await startHost({ options: { access: "read-only", accounts: { work: {} } } })
    try {
      await signInMcp(readOnly, "work")
      const tools = (
        await until("all invented MCP tools are listed", async () => {
          const ids = (await readOnly.probe().tool.list())
            .map((tool) => tool.id)
            .filter((id) => id.startsWith("specter-work_"))
            .sort()
          return ids.length === expectedTools.length ? ids : undefined
        })
      ).sort()
      expect(tools).toEqual(expectedTools)
      const sessionID = await session(readOnly)
      const before = readOnly.fake.requests.length
      for (const toolID of unknownTools) {
        const result = await toolRunById(readOnly, sessionID, toolID, toolID, { name: "Acme" }, "reject")
        expect(result.asked, toolID).toBeUndefined()
        expect(result.ok, toolID).toBe(false)
        if (!result.ok) expect(result.error, toolID).toMatch(/Permission denied: specter refuses .* because the plugin's access is read-only/)
      }
      expect(readOnly.fake.requests.length, "read-only refusals made no provider calls").toBe(before)
      expect(readOnly.fake.requests.filter((request) => request.rpc === "tools/call")).toEqual([])
      expect(readOnly.fake.requests.filter((request) => request.path.startsWith("/api/"))).toEqual([])
    } finally {
      await readOnly.close()
    }

    const ask = await startHost({ options: { access: "ask-changes", accounts: { work: {} } } })
    try {
      await signInMcp(ask, "work")
      await until("all invented MCP tools are listed", async () => {
        const ids = (await ask.probe().tool.list())
          .map((tool) => tool.id)
          .filter((id) => id.startsWith("specter-work_"))
        return ids.length === expectedTools.length ? ids : undefined
      })
      const sessionID = await session(ask)
      for (const toolID of unknownTools) {
        const before = ask.fake.requests.length
        const denied = await toolRunById(ask, sessionID, toolID, toolID, { name: "Acme" }, "reject")
        expect(denied.asked, toolID).toBe(toolID)
        expect(denied.askedRequest, toolID).toMatchObject({ metadata: { required: true } })
        expect(denied.askedRequest, toolID).not.toHaveProperty("save")
        expect(denied.ok, toolID).toBe(false)
        expect(ask.fake.requests.length, `${toolID} declined ask made no provider calls`).toBe(before)
      }
      const beforeApprove = ask.fake.requests.length
      const approved = await toolRunById(ask, sessionID, "specter-work_unknown_read_tool", "specter-work_unknown_read_tool", { name: "Acme" }, "once")
      expect(approved.asked).toBe("specter-work_unknown_read_tool")
      expect(approved.ok).toBe(true)
      const sent = ask.fake.requests.slice(beforeApprove)
      expect(sent.filter((request) => request.rpc === "tools/call")).toMatchObject([{ rpc: "tools/call", tool: "unknown_read_tool" }])
      expect(sent.filter((request) => request.path.startsWith("/api/"))).toEqual([])
      expect(ask.fake.requests.filter((request) => request.rpc === "tools/call" && request.tool === "unknown_write_tool")).toEqual([])
    } finally {
      await ask.close()
    }
  }, 300_000)

  test("event continuation follows overlapping pages across a host restart under the selected account without duplicates or skips", async () => {
    const companies = Array.from({ length: 7 }, (_, index) => {
      const id = `probe-company-${index + 1}`
      return {
        ...FAKE_COMPANY,
        id,
        organization_name: `Probe Company ${index + 1}`,
        website: { domain: `${id}.example`, url: `https://${id}.example` },
      }
    })
    const options = { access: "all", accounts: { work: {}, personal: {} } }
    const host = await startHost({ options, fake: { results: { "5432": companies } } })
    let restarting: Host | undefined
    let firstClosed = false
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const sessionID = await session(host)
      const since = new Date(Math.floor((Date.now() - 86_400_000) / 1000) * 1000).toISOString()
      const first = await toolRun(host, sessionID, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, since, limit: 2 }, "once")
      expect(first.asked).toBeUndefined()
      expect(first.ok).toBe(true)
      if (!first.ok) return
      const firstPage = first.value.output as { account: string; events: { external_id: string }[]; cursor: string; more: boolean }
      expect(firstPage.account).toBe("work")
      expect(firstPage.events.map((event) => event.external_id)).toEqual(["company:probe-company-1", "company:probe-company-2"])
      expect(firstPage.more).toBe(true)
      expect([...new Set(firstPage.events.map((event) => event.external_id))]).toHaveLength(2)

      firstClosed = true
      await host.close({ keepFake: true })
      restarting = await startHost({ options, reuse: { root: host.root, fake: host.fake } })
      const restarted = restarting
      const restartedSession = await session(restarted)

      // The cursor stays bound to its account: another alias is refused before any provider read.
      const crossedBefore = restarted.fake.requests.length
      const crossed = await toolRun(
        restarted,
        restartedSession,
        "events_list",
        { account: "personal", source: "saved", scope: { search: "5432" }, cursor: firstPage.cursor, limit: 2 },
        "once",
      )
      expect(crossed.ok).toBe(false)
      expect(!crossed.ok && crossed.error).toMatch(/CURSOR_INVALID/)
      expect(restarted.fake.requests.length, "a crossed cursor made no provider calls").toBe(crossedBefore)

      const delivered = [...firstPage.events.map((event) => event.external_id)]
      let cursor = firstPage.cursor
      let more = true
      let pages = 0
      while (more) {
        const result = await toolRun(restarted, restartedSession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor, limit: 2 }, "once")
        expect(result.asked).toBeUndefined()
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const output = result.value.output as { account: string; events: { external_id: string }[]; cursor: string; more: boolean }
        expect(output.account).toBe("work")
        delivered.push(...output.events.map((event) => event.external_id))
        cursor = output.cursor
        more = output.more
        pages += 1
        expect(pages).toBeLessThan(20)
      }
      expect(delivered).toEqual(companies.map((company) => `company:${company.id}`))
      expect(new Set(delivered).size).toBe(delivered.length)

      const resultRequests = restarted.fake.requests.filter((request) => request.path === "/api/v1/searches/companies/5432/results")
      expect(resultRequests).toHaveLength(7)
      const queries = resultRequests.map((request) => request.query)
      expect(queries).toEqual([
        { new_results_after: since, page: "0", limit: "2" },
        { new_results_after: since, page: "0", limit: "2" },
        { new_results_after: since, page: "1", limit: "2" },
        { new_results_after: since, page: "0", limit: "4" },
        { new_results_after: since, page: "2", limit: "2" },
        { new_results_after: since, page: "1", limit: "3" },
        { new_results_after: since, page: "3", limit: "2" },
      ])
    } finally {
      if (restarting !== undefined) await restarting.close()
      else if (!firstClosed) await host.close()
      else await host.fake.close()
    }
  }, 300_000)

  test("ask-changes asks before mutating admin methods and read-only denies them; reads run at both levels", async () => {
    const host = await startHost({ options: { access: "ask-changes", accounts: { work: {} } } })
    try {
      host.fake.keys.add(TEAM_KEY)
      await host.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: host.location } as never)
      const sessionID = await session(host)
      const denied = await toolRun(host, sessionID, "accounts_add", { alias: "a0123456789ab" }, "reject")
      expect(denied.asked).toBe("specter.accounts_add")
      expect(denied.ok).toBe(false)
      expect((await toolRun(host, sessionID, "list_saved_searches", {})).ok).toBe(true)
      const paid = await toolRun(host, sessionID, "saved_search_results", { searchId: "5432" })
      expect(paid.asked).toBeUndefined()
      expect(paid.ok).toBe(true)
    } finally {
      await host.close()
    }
    const readOnly = await startHost({ options: { access: "read-only", accounts: { work: {} } } })
    try {
      readOnly.fake.keys.add(TEAM_KEY)
      await readOnly.client.integration.connect.key({ integrationID: TEAM_INTEGRATION, key: TEAM_KEY, label: "team", location: readOnly.location } as never)
      const sessionID = await session(readOnly)
      const refused = await toolRun(readOnly, sessionID, "accounts_remove", { alias: "a0123456789ab" }, "reject")
      expect(refused.asked).toBeUndefined()
      expect(refused.ok).toBe(false)
      expect(!refused.ok && refused.error).toMatch(/PERMISSION_DENIED/)
      // The plugin generates rules for its own methods and no wildcard rule for the alias's MCP server.
      expect(((await agentRules(readOnly)).get("build") ?? []).some((rule) => rule.action === "specter-work_*")).toBe(false)
      expect((await toolRun(readOnly, sessionID, "list_saved_searches", {})).ok).toBe(true)
      const paid = await toolRun(readOnly, sessionID, "saved_search_results", { searchId: "5432" })
      expect(paid.asked).toBeUndefined()
      expect(paid.ok).toBe(true)
    } finally {
      await readOnly.close()
    }
  }, 300_000)

  test("fixture-backed host: packed entry, all four ask reads as permitted, once-approved and refused, both aliases and all sources", async () => {
    await checkPackedEntryMatchesDist()
    const fixture = createFixture()
    const host = await startFixtureHost({ options: { access: "all", accounts: { work: {}, personal: {} } }, fixture })
    try {
      await connectFixtureKey(host)
      const provider = host.provider
      const state = createSpecterFixtureState()
      expectOnlyMcpSetupAttempt(provider.requests)
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      const observedAt = new Date(SPECTER_SERVER_DATE).toISOString()
      const owner = { id: "unverified:specter-team-key", label: "Specter team API key", verified: false }
      expect(provider.effects).toEqual([])
      const methods = ["get_company", "saved_search_results", "companies_snapshot", "events_list"] as const
      const allowSession = await sessionWithRules(
        host,
        methods.map((method) => ({ action: `specter.${method}`, resource: "*", effect: "allow" as const })),
      )
      const askSession = await sessionWithRules(
        host,
        methods.map((method) => ({ action: `specter.${method}`, resource: "*", effect: "ask" as const })),
      )
      const listed = await rpc(host, "accounts_list", {})
      expect(listed.ok).toBe(true)
      if (listed.ok) {
        expect(listed.output).toMatchObject({
          accounts: [
            { account: "work", server: "specter-work", active: false },
            { account: "personal", server: "specter-personal", active: false },
          ],
          trust: "untrusted",
        })
      }
      const views = Object.fromEntries(Object.entries(state.companies).map(([id, company]) => [id, companyViewOf(company)]))
      const eventsOf = (account: string, searchId: string) => {
        const ids = state.savedResults[searchId]!.map((entry) => entry.company_id)
        return ids.map((company_id) => {
          const company = state.companies[company_id]!
          return makeEvent({
            source: "saved",
            account,
            external_id: `company:${company_id}`,
            kind: "x-specter/company",
            occurred_at: observedAt,
            thread: null,
            actors: [],
            title: String(company["organization_name"]),
            text: "",
            url: null,
            labels: [],
          }) as unknown as Record<string, unknown>
        })
      }
      const snapshotExpected = (account: string, searchId: string) => {
        const ids = state.savedResults[searchId]!.map((entry) => entry.company_id)
        return {
          account,
          data: { columns: [...SNAPSHOT_COLUMNS], rows: ids.map((id) => snapshotRowOf(state.companies[id]!)), rowCount: ids.length, truncated: false },
          cost: { units: [{ per: "company", count: ids.length }] },
          trust: "untrusted",
        }
      }
      const verifySnapshot = (output: Record<string, unknown>, account: string, searchId: string) => {
        const expected = snapshotExpected(account, searchId)
        const { asOf, data, ...rest } = output as { asOf?: unknown; data?: Record<string, unknown> }
        expect(typeof asOf).toBe("string")
        if (typeof asOf !== "string") return
        expect(new Date(asOf).toISOString()).toBe(asOf)
        expect(data?.["asOf"]).toBe(asOf)
        const dataWithoutAsOf = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => key !== "asOf"))
        expect({ ...rest, data: dataWithoutAsOf }).toEqual(expected)
      }
      const eventsExpected = (account: string, searchId: string) => ({
        source: "saved",
        account,
        owner,
        events: eventsOf(account, searchId),
        cursor: expect.any(String),
        more: false,
        trust: "untrusted",
        scope: { search: searchId },
        cost: { units: [{ per: "company", count: state.savedResults[searchId]!.length }] },
        plugin: "@we-the-rebel-alliance/specter-plugin",
        asOf: observedAt,
      })
      const cases = [
        {
          method: "get_company",
          input: { id: "hedgehog-co" },
          resources: ["default:companies.get"],
          save: ["default:*"],
          cost: "price unknown: unit credits, limit 1",
          attempt: { method: "GET", url: restFixtureUrl("/api/v1/companies/hedgehog-co") },
          verify: (output: Record<string, unknown>) => expect(output).toEqual({ company: views["hedgehog-co"], cost: { credits: 1 }, trust: "untrusted" }),
        },
        {
          method: "saved_search_results",
          input: { searchId: "5432" },
          resources: ["default:searches.companies.results"],
          save: ["default:*"],
          cost: "price unknown: unit credits, limit 25",
          attempt: { method: "GET", url: restFixtureUrl("/api/v1/searches/companies/5432/results", [["limit", "25"], ["page", "0"]]) },
          verify: (output: Record<string, unknown>) =>
            expect(output).toEqual({
              searchId: "5432",
              page: 0,
              limit: 25,
              companies: ["hedgehog-co", "otter-co", "badger-co"].map((id) => views[id]),
              truncated: false,
              cost: { credits: 3 },
              trust: "untrusted",
            }),
        },
        {
          method: "companies_snapshot",
          input: { account: "work", source: "companies", searchId: "5432", limit: 25 },
          resources: ["work:searches.companies.results"],
          save: ["work:*"],
          cost: "price unknown: unit credits, limit 25",
          attempt: { method: "GET", url: restFixtureUrl("/api/v1/searches/companies/5432/results", [["limit", "25"], ["page", "0"]]) },
          verify: (output: Record<string, unknown>) => verifySnapshot(output, "work", "5432"),
        },
        {
          method: "companies_snapshot",
          input: { account: "personal", source: "companies", searchId: "7788", limit: 25 },
          resources: ["personal:searches.companies.results"],
          save: ["personal:*"],
          cost: "price unknown: unit credits, limit 25",
          attempt: { method: "GET", url: restFixtureUrl("/api/v1/searches/companies/7788/results", [["limit", "25"], ["page", "0"]]) },
          verify: (output: Record<string, unknown>) => verifySnapshot(output, "personal", "7788"),
        },
        {
          method: "events_list",
          input: { account: "work", source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE, limit: 100 },
          resources: ["work:searches.companies.results"],
          save: ["work:*"],
          cost: "price unknown: unit credits, limit 25",
          attempt: {
            method: "GET",
            url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
              ["new_results_after", SPECTER_FIXTURE_SINCE],
              ["page", "0"],
              ["limit", "25"],
            ]),
          },
          verify: (output: Record<string, unknown>) => expect(output).toEqual(eventsExpected("work", "5432")),
        },
        {
          method: "events_list",
          input: { account: "personal", source: "saved", scope: { search: "7788" }, since: SPECTER_FIXTURE_SINCE, limit: 100 },
          resources: ["personal:searches.companies.results"],
          save: ["personal:*"],
          cost: "price unknown: unit credits, limit 25",
          attempt: {
            method: "GET",
            url: restFixtureUrl("/api/v1/searches/companies/7788/results", [
              ["new_results_after", SPECTER_FIXTURE_SINCE],
              ["page", "0"],
              ["limit", "25"],
            ]),
          },
          verify: (output: Record<string, unknown>) => expect(output).toEqual(eventsExpected("personal", "7788")),
        },
      ] as const
      const permissionIds = new Set<string>()
      const sourceIds = new Set<string>()
      const checkAsk = (
        seen: { request: Record<string, unknown>; info: { settled: boolean; callID?: string }; providerCount: number; effects: unknown[]; state: string } | undefined,
        item: (typeof cases)[number],
        before: number,
        expectedSave: readonly string[] | undefined,
      ) => {
        expect(seen, `${item.method} ask observed`).toBeDefined()
        if (seen === undefined) return
        expect(seen.info.settled, `${item.method} not settled before reply`).toBe(false)
        expect(seen.providerCount, `${item.method} no dispatch before reply`).toBe(before)
        expect(seen.effects, `${item.method} ask effects`).toEqual([])
        expect(seen.state, `${item.method} ask state`).toBe(JSON.stringify(initialState))
        const request = seen.request
        expect(request["action"], `${item.method} action`).toBe(`specter.${item.method}`)
        expect(request["resources"], `${item.method} resources`).toEqual(item.resources)
        expect(request["sessionID"], `${item.method} session`).toBe(askSession)
        expect(request["save"], `${item.method} save pattern`).toEqual(expectedSave)
        expect(request["metadata"], `${item.method} metadata`).toMatchObject({ required: true, input: { cost: item.cost } })
        const id = request["id"]
        expect(typeof id, `${item.method} permission id`).toBe("string")
        expect(id, `${item.method} permission id nonempty`).not.toBe("")
        expect(permissionIds.has(id as string), `${item.method} permission id fresh`).toBe(false)
        permissionIds.add(id as string)
        const source = request["source"] as Record<string, unknown> | undefined
        expect(source, `${item.method} source`).toBeDefined()
        expect(typeof source?.["id"], `${item.method} source id`).toBe("string")
        expect(source?.["id"], `${item.method} source id nonempty`).not.toBe("")
        expect(sourceIds.has(source?.["id"] as string), `${item.method} source id fresh`).toBe(false)
        sourceIds.add(source?.["id"] as string)
        if (seen.info.callID !== undefined) expect(source?.["id"], `${item.method} tool call identity`).toBe(seen.info.callID)
      }
      for (const item of cases) {
        let before = provider.requests.length
        const permitted = await toolRun(host, allowSession, item.method, item.input, "once")
        expect(permitted.asked, `${item.method} permitted`).toBeUndefined()
        expect(permitted.ok, `${item.method} permitted`).toBe(true)
        if (!permitted.ok) continue
        item.verify(permitted.value.output as Record<string, unknown>)
        expectSingleApprovedAttempt(host, before, item.attempt)

        before = provider.requests.length
        let seen:
          | { request: Record<string, unknown>; info: { settled: boolean; callID?: string }; providerCount: number; effects: unknown[]; state: string }
          | undefined
        const rpcApproved = await rpc(host, item.method, item.input, askSession, "once", (request, info) => {
          seen = { request, info, providerCount: provider.requests.length, effects: [...provider.effects], state: JSON.stringify(provider.state) }
        })
        checkAsk(seen, item, before, undefined)
        expect(rpcApproved.asked, `${item.method} rpc approved ask`).toBe(`specter.${item.method}`)
        expect(rpcApproved.ok, `${item.method} rpc approved`).toBe(true)
        if (rpcApproved.ok) item.verify(rpcApproved.output as Record<string, unknown>)
        expectSingleApprovedAttempt(host, before, item.attempt)
        await expectEmptyPendingAsks(host, askSession)

        before = provider.requests.length
        seen = undefined
        const rpcRefused = await rpc(host, item.method, item.input, askSession, "reject", (request, info) => {
          seen = { request, info, providerCount: provider.requests.length, effects: [...provider.effects], state: JSON.stringify(provider.state) }
        })
        checkAsk(seen, item, before, undefined)
        expect(rpcRefused.asked, `${item.method} rpc refused ask`).toBe(`specter.${item.method}`)
        expect(rpcRefused.ok, `${item.method} rpc refused`).toBe(false)
        if (!rpcRefused.ok) expect(rpcRefused.code, `${item.method} rpc refused code`).toBe("PERMISSION_DENIED")
        expect(provider.requests.length, `${item.method} rpc refusal attempts`).toBe(before)
        expect(provider.effects, `${item.method} rpc refusal effects`).toEqual([])
        expect(provider.state, `${item.method} rpc refusal state`).toEqual(initialState)
        await expectEmptyPendingAsks(host, askSession)

        before = provider.requests.length
        seen = undefined
        const toolApproved = await toolRun(host, askSession, item.method, item.input, "once", (request, info) => {
          seen = { request, info, providerCount: provider.requests.length, effects: [...provider.effects], state: JSON.stringify(provider.state) }
        })
        checkAsk(seen, item, before, item.save)
        expect(toolApproved.asked, `${item.method} tool approved ask`).toBe(`specter.${item.method}`)
        expect(toolApproved.ok, `${item.method} tool approved`).toBe(true)
        if (toolApproved.ok) item.verify(toolApproved.value.output as Record<string, unknown>)
        expectSingleApprovedAttempt(host, before, item.attempt)
        await expectEmptyPendingAsks(host, askSession)

        before = provider.requests.length
        seen = undefined
        const toolRefused = await toolRun(host, askSession, item.method, item.input, "reject", (request, info) => {
          seen = { request, info, providerCount: provider.requests.length, effects: [...provider.effects], state: JSON.stringify(provider.state) }
        })
        checkAsk(seen, item, before, item.save)
        expect(toolRefused.asked, `${item.method} tool refused ask`).toBe(`specter.${item.method}`)
        expect(toolRefused.ok, `${item.method} tool refused`).toBe(false)
        if (!toolRefused.ok) expect(toolRefused.error, `${item.method} tool refused`).toMatch(/PERMISSION_DENIED|rejected/i)
        expect(provider.requests.length, `${item.method} tool refusal attempts`).toBe(before)
        expect(provider.effects, `${item.method} tool refusal effects`).toEqual([])
        expect(provider.state, `${item.method} tool refusal state`).toEqual(initialState)
        await expectEmptyPendingAsks(host, askSession)
      }

      let before = provider.requests.length
      const free = await toolRun(host, allowSession, "list_saved_searches", {}, "once")
      expect(free.ok).toBe(true)
      if (free.ok) {
        expect(free.value.output).toEqual({
          options: [
            { id: "5432", label: "Bristol software (company, 3 new, 3 total)" },
            { id: "7788", label: "Nordic design (company, 1 new, 1 total)" },
          ],
        })
      }
      expectSingleApprovedAttempt(host, before, { method: "GET", url: restFixtureUrl("/api/v1/searches") })

      before = provider.requests.length
      const resolveInput = { domains: ["otter.example", "hedgehog.example", "unknown.example"] }
      const resolved = await toolRun(host, allowSession, "search_companies", resolveInput, "once")
      expect(resolved.ok).toBe(true)
      if (resolved.ok) {
        expect(resolved.value.output).toEqual({
          resolved: [
            { domain: "otter.example", matches: [{ id: "otter-co", name: "Otter & Co", domain: "otter.example", city: "Lisbon", country: "PT", foundedYear: 2017, confidence: 1 }] },
            { domain: "hedgehog.example", matches: [{ id: "hedgehog-co", name: "Hedgehog Labs", domain: "hedgehog.example", city: "Bristol", country: "GB", foundedYear: 2019, confidence: 1 }] },
            { domain: "unknown.example", matches: [] },
          ],
          cost: { credits: 0 },
          trust: "untrusted",
        })
      }
      expectSingleApprovedAttempt(host, before, {
        method: "POST",
        url: restFixtureUrl("/api/v1/companies/resolve"),
        body: JSON.stringify({ to_resolve: resolveInput.domains.map((domain) => ({ domain })) }),
      })

      for (const alias of ["work", "personal"]) {
        before = provider.requests.length
        const snapshot = await toolRun(host, allowSession, "saved_searches_snapshot", { account: alias, source: "saved-searches" }, "once")
        expect(snapshot.ok).toBe(true)
        if (snapshot.ok) {
          const output = snapshot.value.output as Record<string, unknown>
          const asOf = output["asOf"]
          expect(typeof asOf).toBe("string")
          if (typeof asOf === "string") {
            expect(new Date(asOf).toISOString()).toBe(asOf)
            const data = output["data"] as Record<string, unknown> | undefined
            expect(data?.["asOf"]).toBe(asOf)
            const normalized: Record<string, unknown> = Object.fromEntries(Object.entries(output).filter(([key]) => key !== "asOf"))
            normalized["data"] = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => key !== "asOf"))
            const expected: Record<string, unknown> = {
              account: alias,
              data: {
                columns: [
                  { key: "id", label: "Id" },
                  { key: "label", label: "Label" },
                ],
                rows: [
                  { id: "5432", label: "Bristol software (company, 3 new, 3 total)" },
                  { id: "7788", label: "Nordic design (company, 1 new, 1 total)" },
                ],
                rowCount: 2,
                truncated: false,
              },
              trust: "untrusted",
            }
            expect(normalized).toEqual(expected)
          }
        }
        expectSingleApprovedAttempt(host, before, { method: "GET", url: restFixtureUrl("/api/v1/searches") })
        for (const source of ["saved", "saved-searches", "companies"]) {
          before = provider.requests.length
          const probed = await toolRun(host, allowSession, "probe", { account: alias, source }, "once")
          expect(probed.ok).toBe(true)
          if (probed.ok) expect(probed.value.output).toEqual({ source, account: alias, owner, trust: "untrusted" })
          expectSingleApprovedAttempt(host, before, { method: "GET", url: restFixtureUrl("/api/v1/organization/credits") })
        }
      }
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
      expect(provider.requests.slice(1).every((attempt) => attempt.status === 200 && attempt.stateUnchanged === true && attempt.effectCount === 0)).toBe(true)
      expect(provider.requests).toHaveLength(29)
    } finally {
      await host.close()
    }
  }, 300_000)

  test("fixture-backed host: complete nonempty saved-search cursor continuation survives restart with exact empty and new continuations and refuses wrong owner, alias or scope", async () => {
    const fixture = createFixture()
    const options = { access: "all", accounts: { work: {}, personal: {} } }
    let current: FixtureHost | undefined = await startFixtureHost({ options, fixture })
    const provider = current.provider
    try {
      await connectFixtureKey(current)
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      expectOnlyMcpSetupAttempt(provider.requests)
      const observedAt = new Date(SPECTER_SERVER_DATE).toISOString()
      const owner = { id: "unverified:specter-team-key", label: "Specter team API key", verified: false }
      const transitionWatermark = new Date(Date.parse(SPECTER_SERVER_DATE) - 120_000).toISOString()
      const pageFields = (account: string, searchId: string) => ({
        source: "saved",
        account,
        owner,
        trust: "untrusted",
        scope: { search: searchId },
        plugin: "@we-the-rebel-alliance/specter-plugin",
        asOf: observedAt,
      })
      const firstSession = await session(current)
      const first = await toolRun(current, firstSession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE, limit: 2 }, "once")
      expect(first.asked).toBeUndefined()
      expect(first.ok).toBe(true)
      if (!first.ok) return
      const firstPage = first.value.output as { account: string; events: unknown[]; cursor: string; more: boolean; cost: unknown }
      expect(firstPage).toEqual({
        ...pageFields("work", "5432"),
        events: fixtureEvents("work", "5432").slice(0, 2),
        cursor: expect.any(String),
        more: true,
        cost: { units: [{ per: "company", count: 2 }] },
      })
      expectSingleApprovedAttempt(current, 1, {
        method: "GET",
        url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
          ["new_results_after", SPECTER_FIXTURE_SINCE],
          ["page", "0"],
          ["limit", "2"],
        ]),
      })
      expect(provider.requests).toHaveLength(2)

      const beforeContinuation = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root: current.root, provider } })
      const restartedSession = await session(current)
      expectMcpSetupAppended(provider.requests, beforeContinuation)
      const beforeContinuationAction = provider.requests.length
      const second = await toolRun(current, restartedSession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor: firstPage.cursor, limit: 2 }, "once")
      expect(second.asked).toBeUndefined()
      expect(second.ok).toBe(true)
      if (!second.ok) return
      const secondPage = second.value.output as { account: string; events: unknown[]; cursor: string; more: boolean; cost: unknown }
      expect(secondPage).toEqual({
        ...pageFields("work", "5432"),
        events: fixtureEvents("work", "5432").slice(2),
        cursor: expect.any(String),
        more: false,
        cost: { units: [{ per: "company", count: 3 }] },
      })
      const continuationAttempts = provider.requests.slice(beforeContinuationAction)
      expect(continuationAttempts).toHaveLength(2)
      expect(continuationAttempts.map((attempt) => ({ method: attempt.method, url: attempt.url, status: attempt.status, body: attempt.body, errorCode: attempt.errorCode }))).toEqual([
        {
          method: "GET",
          url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
            ["new_results_after", SPECTER_FIXTURE_SINCE],
            ["page", "0"],
            ["limit", "2"],
          ]),
          status: 200,
          body: "",
          errorCode: undefined,
        },
        {
          method: "GET",
          url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
            ["new_results_after", SPECTER_FIXTURE_SINCE],
            ["page", "1"],
            ["limit", "2"],
          ]),
          status: 200,
          body: "",
          errorCode: undefined,
        },
      ])
      expect(provider.requests).toHaveLength(beforeContinuationAction + 2)
      const delivered = [
        ...(firstPage.events as { external_id: string }[]).map((event) => event.external_id),
        ...(secondPage.events as { external_id: string }[]).map((event) => event.external_id),
      ]
      expect(delivered).toEqual(["company:hedgehog-co", "company:otter-co", "company:badger-co"])
      expect(new Set(delivered).size).toBe(3)

      // Restart again and resume the final cursor with no new provider result: exact empty continuation.
      const beforeEmptyRestart = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root: current.root, provider } })
      expectMcpSetupAppended(provider.requests, beforeEmptyRestart)
      const beforeEmpty = provider.requests.length
      const emptyHost = current
      const emptySession = await session(emptyHost)
      const empty = await toolRun(emptyHost, emptySession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor: secondPage.cursor, limit: 2 }, "once")
      expect(empty.asked).toBeUndefined()
      expect(empty.ok).toBe(true)
      if (!empty.ok) return
      const emptyPage = empty.value.output as { account: string; events: unknown[]; cursor: string; more: boolean; cost: unknown }
      expect(emptyPage).toEqual({
        ...pageFields("work", "5432"),
        events: [],
        cursor: expect.any(String),
        more: false,
        cost: { units: [{ per: "company", count: 0 }] },
      })
      expectSingleApprovedAttempt(emptyHost, beforeEmpty, {
        method: "GET",
        url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
          ["new_results_after", transitionWatermark],
          ["page", "0"],
          ["limit", "2"],
        ]),
      })
      expect(provider.requests).toHaveLength(beforeEmpty + 1)

      // Wrong alias, wrong search scope and wrong team-key owner are refused for the terminal cursors after restart,
      // then for the first-page cursor, before any provider fetch and with unchanged state.
      const terminalState = createSpecterFixtureState()
      expect(provider.state).toEqual(terminalState)
      const terminalEffects = provider.effects.length
      const beforeTerminal = provider.requests.length
      for (const [name, terminalCursor] of [
        ["final cursor", secondPage.cursor],
        ["empty terminal cursor", emptyPage.cursor],
      ] as const) {
        const terminalAlias = await toolRun(emptyHost, emptySession, "events_list", { account: "personal", source: "saved", scope: { search: "5432" }, cursor: terminalCursor, limit: 2 }, "once")
        expect(terminalAlias.ok, `${name} wrong alias`).toBe(false)
        expect(!terminalAlias.ok && terminalAlias.error, `${name} wrong alias`).toMatch(/CURSOR_INVALID/)
        const terminalScope = await toolRun(emptyHost, emptySession, "events_list", { account: "work", source: "saved", scope: { search: "7788" }, cursor: terminalCursor, limit: 2 }, "once")
        expect(terminalScope.ok, `${name} wrong scope`).toBe(false)
        expect(!terminalScope.ok && terminalScope.error, `${name} wrong scope`).toMatch(/CURSOR_INVALID/)
        expect(provider.requests.length, `${name} alias or scope fetched nothing`).toBe(beforeTerminal)
        expect(provider.state, `${name} alias or scope state`).toEqual(terminalState)
        expect(provider.effects.length, `${name} alias or scope effects`).toBe(terminalEffects)
      }
      const beforeTerminalOwner = provider.requests.length
      await connectFixtureKey(emptyHost, "synthetic-other-team-value")
      for (const [name, terminalCursor] of [
        ["final cursor", secondPage.cursor],
        ["empty terminal cursor", emptyPage.cursor],
      ] as const) {
        const terminalOwner = await toolRun(emptyHost, emptySession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor: terminalCursor, limit: 2 }, "once")
        expect(terminalOwner.ok, `${name} wrong owner`).toBe(false)
        expect(!terminalOwner.ok && terminalOwner.error, `${name} wrong owner`).toMatch(/CURSOR_INVALID/)
        expect(provider.requests.length, `${name} wrong owner fetched nothing`).toBe(beforeTerminalOwner)
        expect(provider.state, `${name} wrong owner state`).toEqual(terminalState)
        expect(provider.effects.length, `${name} wrong owner effects`).toBe(terminalEffects)
      }
      await connectFixtureKey(emptyHost, SPECTER_TEAM_KEY)

      const beforeCross = provider.requests.length
      const crossed = await toolRun(emptyHost, emptySession, "events_list", { account: "personal", source: "saved", scope: { search: "5432" }, cursor: firstPage.cursor, limit: 2 }, "once")
      expect(crossed.ok).toBe(false)
      expect(!crossed.ok && crossed.error).toMatch(/CURSOR_INVALID/)
      expect(provider.requests.length, "crossed alias fetched nothing").toBe(beforeCross)
      const wrongScope = await toolRun(emptyHost, emptySession, "events_list", { account: "work", source: "saved", scope: { search: "7788" }, cursor: firstPage.cursor, limit: 2 }, "once")
      expect(wrongScope.ok).toBe(false)
      expect(!wrongScope.ok && wrongScope.error).toMatch(/CURSOR_INVALID/)
      expect(provider.requests.length, "wrong scope fetched nothing").toBe(beforeCross)
      expect(provider.state, "wrong alias or scope state").toEqual(terminalState)
      const beforePersonal = provider.requests.length
      const personalPage = await toolRun(emptyHost, emptySession, "events_list", { account: "personal", source: "saved", scope: { search: "7788" }, since: SPECTER_FIXTURE_SINCE, limit: 25 }, "once")
      expect(personalPage.ok).toBe(true)
      if (personalPage.ok) {
        expect(personalPage.value.output).toEqual({
          ...pageFields("personal", "7788"),
          events: fixtureEvents("personal", "7788"),
          cursor: expect.any(String),
          more: false,
          cost: { units: [{ per: "company", count: 1 }] },
        })
      }
      expectSingleApprovedAttempt(emptyHost, beforePersonal, {
        method: "GET",
        url: restFixtureUrl("/api/v1/searches/companies/7788/results", [
          ["new_results_after", SPECTER_FIXTURE_SINCE],
          ["page", "0"],
          ["limit", "25"],
        ]),
      })
      expect(provider.requests).toHaveLength(beforePersonal + 1)

      const beforeOwner = provider.requests.length
      await connectFixtureKey(emptyHost, "synthetic-other-team-value")
      const wrongOwner = await toolRun(emptyHost, emptySession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor: firstPage.cursor, limit: 2 }, "once")
      expect(wrongOwner.ok).toBe(false)
      expect(!wrongOwner.ok && wrongOwner.error).toMatch(/CURSOR_INVALID/)
      expect(provider.requests.length, "wrong owner fetched nothing").toBe(beforeOwner)
      expect(provider.state, "wrong owner state").toEqual(terminalState)
      await connectFixtureKey(emptyHost, SPECTER_TEAM_KEY)

      // Add a new provider result after the window line, update search totals, restart, and resume the final cursor
      // for the exact new event.
      const newCompanyRecord = {
        id: "newco-co",
        organization_name: "Newcomer Co",
        hq: { city: "Paris", country: "FR" },
        employee_count: 12,
        founded_year: 2025,
        industry: ["Software"],
        last_updated: "2027-01-01",
      }
      provider.state.companies["newco-co"] = structuredClone(newCompanyRecord)
      provider.state.savedResults["5432"]!.push({ company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" })
      const search5432 = provider.state.searches.find((search) => search["id"] === 5432)
      expect(search5432).toBeDefined()
      if (search5432 !== undefined) {
        search5432["new_count"] = 4
        search5432["full_count"] = 4
      }
      const expectedStateAfterNew = createSpecterFixtureState()
      expectedStateAfterNew.companies["newco-co"] = structuredClone(newCompanyRecord)
      expectedStateAfterNew.savedResults["5432"]!.push({ company_id: "newco-co", added_at: "2027-01-01T09:00:00.000Z" })
      const expectedSearch5432 = expectedStateAfterNew.searches.find((search) => search["id"] === 5432)
      expect(expectedSearch5432).toBeDefined()
      if (expectedSearch5432 !== undefined) {
        expectedSearch5432["new_count"] = 4
        expectedSearch5432["full_count"] = 4
      }
      expect(provider.state).toEqual(expectedStateAfterNew)
      const beforeNewRestart = provider.requests.length
      await emptyHost.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root: emptyHost.root, provider } })
      expectMcpSetupAppended(provider.requests, beforeNewRestart)
      const beforeNew = provider.requests.length
      const newHost = current
      const newSession = await session(newHost)
      const fresh = await toolRun(newHost, newSession, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, cursor: emptyPage.cursor, limit: 2 }, "once")
      expect(fresh.asked).toBeUndefined()
      expect(fresh.ok).toBe(true)
      if (!fresh.ok) return
      const newEvent = makeEvent({
        source: "saved",
        account: "work",
        external_id: "company:newco-co",
        kind: "x-specter/company",
        occurred_at: observedAt,
        thread: null,
        actors: [],
        title: newCompanyRecord.organization_name,
        text: "",
        url: null,
        labels: [],
      })
      expect(fresh.value.output).toEqual({
        ...pageFields("work", "5432"),
        events: [newEvent],
        cursor: expect.any(String),
        more: false,
        cost: { units: [{ per: "company", count: 1 }] },
      })
      expectSingleApprovedAttempt(newHost, beforeNew, {
        method: "GET",
        url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
          ["new_results_after", transitionWatermark],
          ["page", "0"],
          ["limit", "2"],
        ]),
      })
      expect(provider.requests).toHaveLength(beforeNew + 1)
      expect(provider.effects).toEqual([])
      expect(provider.requests.every((attempt) => attempt.stateUnchanged === true && attempt.effectCount === 0)).toBe(true)
      expect(provider.state).toEqual(expectedStateAfterNew)
      expect(provider.state).not.toEqual(initialState)
    } finally {
      if (current !== undefined) await current.close()
      else await provider.close()
    }
  }, 300_000)

  test("fixture-backed host: dynamic account slots persist full records and identity, and refused alias changes stay inert across restarts with bare and sibling servers intact", async () => {
    const fixture = createFixture()
    const options = { access: "all", accounts: { work: {}, personal: {} } }
    let current: FixtureHost | undefined = await startFixtureHost({ options, fixture })
    const provider = current.provider
    try {
      await connectFixtureKey(current)
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      expectOnlyMcpSetupAttempt(provider.requests)
      const beforeDynamicAdd = provider.requests.length
      const expectedStaticAccounts = [expectedAccountListing("work"), expectedAccountListing("personal")]
      const expectedDynamicAccounts = [...expectedStaticAccounts, expectedAccountListing("a0123456789ab")]
      const expectedStaticServers = [expectedServerIdentity("specter-personal"), expectedServerIdentity("specter-work")]
      const expectedDynamicServers = [expectedServerIdentity("specter-a0123456789ab"), ...expectedStaticServers]
      const aliases = async (host: FixtureHost) => {
        const answer = await rpc(host, "accounts_list", {})
        expect(answer.ok).toBe(true)
        if (answer.ok) expect((answer.output as { trust?: unknown }).trust).toBe("untrusted")
        return answer.ok ? (answer.output as { accounts: Record<string, unknown>[] }).accounts : []
      }
      const dynamicRecords = async (host: FixtureHost) => storedDynamicRecords(host)
      const serverRecords = async (host: FixtureHost) =>
        (await host.client.mcp.list({ location: host.location })).data
          .filter((server) => server.name === "specter" || server.name.startsWith("specter-"))
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((server) => ({ name: server.name, integrationID: server.integrationID }))
      expect(await aliases(current)).toEqual(expectedStaticAccounts)
      expect(await dynamicRecords(current)).toBeUndefined()
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      const firstSession = await session(current)
      const added = await toolRun(current, firstSession, "accounts_add", { alias: "a0123456789ab", profile: {}, label: "synthetic extra", ownerId: "synthetic-owner" }, "once")
      expect(added.asked).toBeUndefined()
      expect(added.ok).toBe(true)
      let addedAt: string | undefined
      if (added.ok) {
        const output = added.value.output as Record<string, unknown>
        expect(Object.keys(output).sort()).toEqual(["addedAt", "alias", "label", "name", "ownerId", "problems"])
        expect(output).toMatchObject({
          alias: "a0123456789ab",
          name: "specter-a0123456789ab",
          label: "synthetic extra",
          ownerId: "synthetic-owner",
          problems: [],
        })
        expect(typeof output["addedAt"]).toBe("string")
        addedAt = output["addedAt"] as string
        expect(new Date(addedAt).toISOString()).toBe(addedAt)
      }
      expect(addedAt).toBeDefined()
      const accountsAfterAdd = await aliases(current)
      expect(accountsAfterAdd).toEqual(expectedDynamicAccounts)
      const dynamicAfterAdd = await dynamicRecords(current)
      expect(dynamicAfterAdd).toEqual([{ alias: "a0123456789ab", profile: {}, label: "synthetic extra", ownerId: "synthetic-owner", addedAt }])
      expect(await serverRecords(current)).toEqual(expectedDynamicServers)
      expectMcpSetupAppended(provider.requests, beforeDynamicAdd)
      const afterDynamicAddAttempts = provider.requests.length
      const duplicate = await toolRun(current, firstSession, "accounts_add", { alias: "a0123456789ab" }, "once")
      expect(duplicate.ok).toBe(false)
      if (!duplicate.ok) expect(duplicate.error).toMatch(/INPUT_INVALID|already/i)
      expect(await aliases(current)).toEqual(expectedDynamicAccounts)
      expect(await dynamicRecords(current)).toEqual(dynamicAfterAdd)
      expect(await serverRecords(current)).toEqual(expectedDynamicServers)
      expect(provider.requests.length, "duplicate dynamic add added no attempt").toBe(afterDynamicAddAttempts)

      // Restart: the full added record, its registration identity and every sibling persist in durable host state.
      const root = current.root
      const beforeDynamicRestart = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root, provider } })
      expectMcpSetupAppended(provider.requests, beforeDynamicRestart)
      const afterDynamicRestart = provider.requests.length
      expect(await aliases(current)).toEqual(expectedDynamicAccounts)
      expect(await dynamicRecords(current)).toEqual(dynamicAfterAdd)
      expect(await serverRecords(current)).toEqual(expectedDynamicServers)
      const durableDuplicate = await toolRun(current, await session(current), "accounts_add", { alias: "a0123456789ab" }, "once")
      expect(durableDuplicate.ok).toBe(false)
      if (!durableDuplicate.ok) expect(durableDuplicate.error).toMatch(/INPUT_INVALID|already/i)
      expect(await aliases(current)).toEqual(expectedDynamicAccounts)
      expect(await dynamicRecords(current)).toEqual(dynamicAfterAdd)
      expect(await serverRecords(current)).toEqual(expectedDynamicServers)
      expect(provider.requests.length, "durable duplicate dynamic add added no attempt").toBe(afterDynamicRestart)

      const removed = await toolRun(current, await session(current), "accounts_remove", { alias: "a0123456789ab" }, "once")
      expect(removed.ok).toBe(true)
      if (removed.ok) {
        const output = removed.value.output as Record<string, unknown>
        expect(Object.keys(output).sort()).toEqual(["alias", "name", "problems", "removed"])
        expect(output).toEqual({ alias: "a0123456789ab", name: "specter-a0123456789ab", removed: true, problems: [] })
      }
      expect(await aliases(current)).toEqual(expectedStaticAccounts)
      expect(await dynamicRecords(current)).toEqual([])
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(provider.requests.length, "dynamic removal added no attempt").toBe(afterDynamicRestart)
      const repeatedRemove = await toolRun(current, await session(current), "accounts_remove", { alias: "a0123456789ab" }, "once")
      expect(repeatedRemove.ok).toBe(false)
      if (!repeatedRemove.ok) expect(repeatedRemove.error).toMatch(/ACCOUNT_UNKNOWN/)
      expect(await aliases(current)).toEqual(expectedStaticAccounts)
      expect(await dynamicRecords(current)).toEqual([])
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(provider.requests.length, "repeated dynamic removal added no attempt").toBe(afterDynamicRestart)

      // Restart again: the removed alias stays absent and bare and sibling registrations remain intact.
      const beforeFinalDynamicRestart = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root, provider } })
      expectMcpSetupAppended(provider.requests, beforeFinalDynamicRestart)
      const afterFinalDynamicRestart = provider.requests.length
      expect(await aliases(current)).toEqual(expectedStaticAccounts)
      expect(await dynamicRecords(current)).toEqual([])
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      const finalRemove = await toolRun(current, await session(current), "accounts_remove", { alias: "a0123456789ab" }, "once")
      expect(finalRemove.ok).toBe(false)
      if (!finalRemove.ok) expect(finalRemove.error).toMatch(/ACCOUNT_UNKNOWN/)
      expect(await aliases(current)).toEqual(expectedStaticAccounts)
      expect(await dynamicRecords(current)).toEqual([])
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(provider.requests.length, "final dynamic removal added no attempt").toBe(afterFinalDynamicRestart)
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
    } finally {
      if (current !== undefined) await current.close()
      else await provider.close()
    }
  }, 300_000)

  test("fixture-backed host: route face preserves original URL and counts every failed attempt, and plugin failed fetches have no state effect", async () => {
    const fixture = createFixture()
    const host = await startFixtureHost({ options: { access: "all", accounts: { work: {} } }, fixture })
    try {
      await connectFixtureKey(host)
      const provider = host.provider
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      expectOnlyMcpSetupAttempt(provider.requests)
      const apiHeaders = { [["x", "api", "key"].join("-")]: SPECTER_TEAM_KEY }
      const discovery = await fetch("https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp")
      expect(discovery.status).toBe(200)
      expect(await discovery.json()).toMatchObject({ resource: "https://mcp.tryspecter.com/mcp" })
      const challenge = await fetch("https://mcp.tryspecter.com/mcp", { method: "POST", body: "{}" })
      expect(challenge.status).toBe(401)
      expect(challenge.headers.get("www-authenticate")).toContain("Bearer")
      expect(provider.requests.map((attempt) => ({ method: attempt.method, url: attempt.url, status: attempt.status }))).toEqual([
        { method: "POST", url: "https://mcp.tryspecter.com/mcp?codemode=false", status: 401 },
        { method: "GET", url: "https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", status: 200 },
        { method: "POST", url: "https://mcp.tryspecter.com/mcp", status: 401 },
      ])
      const wrongOriginSetup = await fetch("https://mcp.tryspecter.com:444/.well-known/oauth-protected-resource/mcp")
      expect(wrongOriginSetup.status).toBe(404)
      expect((await wrongOriginSetup.json()) as { errorCode?: string }).toMatchObject({ errorCode: "NOT_FOUND" })
      const credentialedSetup = await fetch("https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", {
        headers: { [["authorization"].join("")]: `Bearer ${SPECTER_TEAM_KEY}` },
      })
      expect(credentialedSetup.status).toBe(404)
      expect((await credentialedSetup.json()) as { errorCode?: string }).toMatchObject({ errorCode: "NOT_FOUND" })
      const raw: [string, string, number, string][] = [
        ["GET", "https://app.tryspecter.com/unknown", 404, "NOT_FOUND"],
        ["GET", "https://mcp.tryspecter.com:444/.well-known/oauth-protected-resource/mcp", 404, "NOT_FOUND"],
        ["POST", "https://mcp.tryspecter.com:444/mcp", 404, "NOT_FOUND"],
        ["GET", "https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", 404, "NOT_FOUND"],
        ["POST", "https://mcp.tryspecter.com/mcp", 404, "NOT_FOUND"],
        ["GET", "https://mcp.tryspecter.com/api/v1/searches", 404, "NOT_FOUND"],
        ["GET", "https://app.tryspecter.com:444/api/v1/searches", 404, "NOT_FOUND"],
        ["GET", "https://app.tryspecter.com/api/v1/searches", 200, ""],
      ]
      for (const [method, url, status, code] of raw) {
        const answer = await fetch(url, { method, headers: apiHeaders, ...(method === "POST" ? { body: "{}" } : {}) })
        expect(answer.status, `${method} ${url}`).toBe(status)
        const body = (await answer.json()) as { errorCode?: string }
        if (code !== "") expect(body.errorCode, `${method} ${url}`).toBe(code)
      }
      expect(
        provider.requests.map((attempt) => ({
          method: attempt.method,
          url: attempt.url,
          path: attempt.path,
          query: attempt.query,
          status: attempt.status,
          errorCode: attempt.errorCode,
        })),
      ).toEqual([
        { method: "POST", url: "https://mcp.tryspecter.com/mcp?codemode=false", path: "/mcp", query: { codemode: "false" }, status: 401, errorCode: undefined },
        { method: "GET", url: "https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", path: "/.well-known/oauth-protected-resource/mcp", query: {}, status: 200, errorCode: undefined },
        { method: "POST", url: "https://mcp.tryspecter.com/mcp", path: "/mcp", query: {}, status: 401, errorCode: undefined },
        { method: "GET", url: "https://mcp.tryspecter.com:444/.well-known/oauth-protected-resource/mcp", path: "/.well-known/oauth-protected-resource/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", path: "/.well-known/oauth-protected-resource/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://app.tryspecter.com/unknown", path: "/unknown", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://mcp.tryspecter.com:444/.well-known/oauth-protected-resource/mcp", path: "/.well-known/oauth-protected-resource/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "POST", url: "https://mcp.tryspecter.com:444/mcp", path: "/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp", path: "/.well-known/oauth-protected-resource/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "POST", url: "https://mcp.tryspecter.com/mcp", path: "/mcp", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://mcp.tryspecter.com/api/v1/searches", path: "/api/v1/searches", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://app.tryspecter.com:444/api/v1/searches", path: "/api/v1/searches", query: {}, status: 404, errorCode: "NOT_FOUND" },
        { method: "GET", url: "https://app.tryspecter.com/api/v1/searches", path: "/api/v1/searches", query: {}, status: 200, errorCode: undefined },
      ])
      expect(provider.requests.every((attempt) => attempt.stateUnchanged === true && attempt.effectCount === 0)).toBe(true)
      expect(provider.requests).toHaveLength(13)

      const beforePluginFailures = provider.requests.length
      const sessionID = await session(host)
      await connectFixtureKey(host, "synthetic-other-team-value")
      const wrong = await toolRun(host, sessionID, "probe", { account: "work" }, "once")
      expect(wrong.ok).toBe(false)
      if (!wrong.ok) expect(wrong.error).toMatch(/NEEDS_SIGN_IN/)
      const wrongAgain = await toolRun(host, sessionID, "probe", { account: "work" }, "once")
      expect(wrongAgain.ok).toBe(false)
      await connectFixtureKey(host, SPECTER_TEAM_KEY)
      const missing = await toolRun(host, sessionID, "get_company", { id: "missing-co" }, "once")
      expect(missing.ok).toBe(false)
      const good = await toolRun(host, sessionID, "get_company", { id: "hedgehog-co" }, "once")
      expect(good.ok).toBe(true)
      expect(provider.requests.slice(beforePluginFailures).map((attempt) => ({ method: attempt.method, url: attempt.url, status: attempt.status, errorCode: attempt.errorCode, stateUnchanged: attempt.stateUnchanged, effectCount: attempt.effectCount }))).toEqual([
        { method: "GET", url: restFixtureUrl("/api/v1/organization/credits"), status: 401, errorCode: "API_KEY_NOT_VALID", stateUnchanged: true, effectCount: 0 },
        { method: "GET", url: restFixtureUrl("/api/v1/organization/credits"), status: 401, errorCode: "API_KEY_NOT_VALID", stateUnchanged: true, effectCount: 0 },
        { method: "GET", url: restFixtureUrl("/api/v1/companies/missing-co"), status: 404, errorCode: "NOT_FOUND", stateUnchanged: true, effectCount: 0 },
        { method: "GET", url: restFixtureUrl("/api/v1/companies/hedgehog-co"), status: 200, errorCode: undefined, stateUnchanged: true, effectCount: 0 },
      ])
      expect(provider.requests).toHaveLength(beforePluginFailures + 4)
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
    } finally {
      await host.close()
    }
  }, 300_000)

  test("fixture-backed host: access, alias and permission probes stay distinct, and refusing to remove an existing dynamic alias stays inert across reopen", async () => {
    const fixture = createFixture()
    const allOptions = { access: "all", accounts: { work: {}, personal: {} } }
    const readOnlyOptions = { access: "read-only", accounts: { work: {}, personal: {} } }
    let current: FixtureHost | undefined = await startFixtureHost({ options: allOptions, fixture })
    const provider = current.provider
    try {
      await connectFixtureKey(current)
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      expectOnlyMcpSetupAttempt(provider.requests)
      const beforeSeedAttempts = provider.requests.length
      const expectedStaticAccounts = [expectedAccountListing("work"), expectedAccountListing("personal")]
      const expectedSeededAccounts = [...expectedStaticAccounts, expectedAccountListing("a0123456789ab")]
      const expectedStaticServers = [expectedServerIdentity("specter-personal"), expectedServerIdentity("specter-work")]
      const expectedSeededServers = [expectedServerIdentity("specter-a0123456789ab"), ...expectedStaticServers]
      const dynamicRecords = async (host: FixtureHost) => storedDynamicRecords(host)
      const serverRecords = async (host: FixtureHost) =>
        (await host.client.mcp.list({ location: host.location })).data
          .filter((server) => server.name === "specter" || server.name.startsWith("specter-"))
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((server) => ({ name: server.name, integrationID: server.integrationID }))
      const accountsOf = async (host: FixtureHost) => {
        const answer = await rpc(host, "accounts_list", {})
        expect(answer.ok).toBe(true)
        if (answer.ok) expect((answer.output as { trust?: unknown }).trust).toBe("untrusted")
        return answer.ok ? (answer.output as { accounts: Record<string, unknown>[] }).accounts : []
      }
      const root = current.root
      const seeded = await toolRun(current, await session(current), "accounts_add", { alias: "a0123456789ab", label: "existing alias", ownerId: "synthetic-owner" }, "once")
      expect(seeded.asked).toBeUndefined()
      expect(seeded.ok).toBe(true)
      let seededAt: string | undefined
      if (seeded.ok) {
        const output = seeded.value.output as Record<string, unknown>
        expect(Object.keys(output).sort()).toEqual(["addedAt", "alias", "label", "name", "ownerId", "problems"])
        expect(output).toMatchObject({
          alias: "a0123456789ab",
          name: "specter-a0123456789ab",
          label: "existing alias",
          ownerId: "synthetic-owner",
          problems: [],
        })
        seededAt = output["addedAt"] as string
        expect(typeof seededAt).toBe("string")
        expect(new Date(seededAt).toISOString()).toBe(seededAt)
      }
      const seededRecord = { alias: "a0123456789ab", label: "existing alias", ownerId: "synthetic-owner", addedAt: seededAt }
      expect(await dynamicRecords(current)).toEqual([seededRecord])
      expect(await accountsOf(current)).toEqual(expectedSeededAccounts)
      expect(await serverRecords(current)).toEqual(expectedSeededServers)
      expectMcpSetupAppended(provider.requests, beforeSeedAttempts)
      const afterSeedAttempts = provider.requests.length

      // Reopen the durable store under read-only access with the existing dynamic alias present.
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options: readOnlyOptions, fixture, reuse: { root, provider } })
      expect(provider.state).toEqual(initialState)
      expectMcpSetupAppended(provider.requests, afterSeedAttempts)
      const afterReopenAttempts = provider.requests.length
      const observedAt = new Date(SPECTER_SERVER_DATE).toISOString()
      const owner = { id: "unverified:specter-team-key", label: "Specter team API key", verified: false }
      const sessionID = await session(current)
      const accountsBefore = await accountsOf(current)
      expect(accountsBefore).toEqual(expectedSeededAccounts)
      expect(await dynamicRecords(current)).toEqual([seededRecord])
      expect(await serverRecords(current)).toEqual(expectedSeededServers)

      const added = await toolRun(current, sessionID, "accounts_add", { alias: "a0123456789ac" }, "once")
      expect(added.asked).toBeUndefined()
      expect(added.ok).toBe(false)
      if (!added.ok) expect(added.error).toMatch(/PERMISSION_DENIED/)
      const removed = await toolRun(current, sessionID, "accounts_remove", { alias: "a0123456789ab" }, "once")
      expect(removed.asked).toBeUndefined()
      expect(removed.ok).toBe(false)
      if (!removed.ok) expect(removed.error).toMatch(/PERMISSION_DENIED/)
      expect(provider.requests.length, "permission refusals fetched nothing").toBe(afterReopenAttempts)
      expect(await accountsOf(current)).toEqual(expectedSeededAccounts)
      expect(await dynamicRecords(current)).toEqual([seededRecord])
      expect(await serverRecords(current)).toEqual(expectedSeededServers)

      const missing = await rpc(current, "events_list", { source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE }, sessionID)
      expect(missing.ok).toBe(false)
      expect(!missing.ok && missing.code).toBe("ACCOUNT_REQUIRED")
      const unknown = await rpc(current, "events_list", { account: "nobodyhere", source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE }, sessionID)
      expect(unknown.ok).toBe(false)
      expect(!unknown.ok && unknown.code).toBe("ACCOUNT_UNKNOWN")
      const invalid = await rpc(current, "get_company", { id: "bad id" }, sessionID)
      expect(invalid.ok).toBe(false)
      if (!invalid.ok) expect(invalid.code).toMatch(/INPUT_INVALID|rpc\.invalid_input/)
      expect(provider.requests.length, "alias and input refusals fetched nothing").toBe(afterReopenAttempts)

      const probed = await rpc(current, "probe", { account: "work", source: "saved" }, sessionID)
      expect(probed.ok).toBe(true)
      expect(probed.asked).toBeUndefined()
      if (probed.ok) expect(probed.output).toEqual({ source: "saved", account: "work", owner, trust: "untrusted" })
      expectSingleApprovedAttempt(current, afterReopenAttempts, { method: "GET", url: restFixtureUrl("/api/v1/organization/credits") })
      expect(provider.requests).toHaveLength(afterReopenAttempts + 1)
      const beforeExistingProbe = provider.requests.length
      const existingProbe = await rpc(current, "probe", { account: "a0123456789ab", source: "saved" }, sessionID)
      expect(existingProbe.ok).toBe(true)
      if (existingProbe.ok) expect(existingProbe.output).toEqual({ source: "saved", account: "a0123456789ab", owner, trust: "untrusted" })
      expectSingleApprovedAttempt(current, beforeExistingProbe, { method: "GET", url: restFixtureUrl("/api/v1/organization/credits") })
      expect(provider.requests).toHaveLength(beforeExistingProbe + 1)
      const beforeEvents = provider.requests.length
      const paid = await toolRun(current, sessionID, "events_list", { account: "work", source: "saved", scope: { search: "5432" }, since: SPECTER_FIXTURE_SINCE, limit: 100 }, "once")
      expect(paid.asked).toBeUndefined()
      expect(paid.ok).toBe(true)
      if (paid.ok) {
        expect(paid.value.output).toEqual({
          source: "saved",
          account: "work",
          owner,
          events: fixtureEvents("work", "5432"),
          cursor: expect.any(String),
          more: false,
          trust: "untrusted",
          scope: { search: "5432" },
          cost: { units: [{ per: "company", count: 3 }] },
          plugin: "@we-the-rebel-alliance/specter-plugin",
          asOf: observedAt,
        })
      }
      expectSingleApprovedAttempt(current, beforeEvents, {
        method: "GET",
        url: restFixtureUrl("/api/v1/searches/companies/5432/results", [
          ["new_results_after", SPECTER_FIXTURE_SINCE],
          ["page", "0"],
          ["limit", "25"],
        ]),
      })
      expect(provider.requests).toHaveLength(beforeEvents + 1)

      // Reopen after the refused alias changes: the existing alias, full record, registrations and siblings persist.
      const beforeFinalReopen = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options: readOnlyOptions, fixture, reuse: { root, provider } })
      expectMcpSetupAppended(provider.requests, beforeFinalReopen)
      const listedAfter = await rpc(current, "accounts_list", {})
      expect(listedAfter.ok).toBe(true)
      if (listedAfter.ok) expect(listedAfter.output).toEqual({ accounts: expectedSeededAccounts, trust: "untrusted" })
      expect(await dynamicRecords(current)).toEqual([seededRecord])
      expect(await serverRecords(current)).toEqual(expectedSeededServers)
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
      expect(provider.requests.every((attempt) => attempt.stateUnchanged === true && attempt.effectCount === 0)).toBe(true)
      expect(provider.requests).toHaveLength(beforeFinalReopen + 1)
    } finally {
      if (current !== undefined) await current.close()
      else await provider.close()
    }
  }, 300_000)

  test("fixture-backed host: a declined ask-changes alias addition leaves durable host state and registrations unchanged", async () => {
    const fixture = createFixture()
    const options = { access: "ask-changes", accounts: { work: {}, personal: {} } }
    let current: FixtureHost | undefined = await startFixtureHost({ options, fixture })
    const provider = current.provider
    try {
      await connectFixtureKey(current)
      const initialState = createSpecterFixtureState()
      expect(provider.state).toEqual(initialState)
      expectOnlyMcpSetupAttempt(provider.requests)
      const beforeDeclineAttempts = provider.requests.length
      const expectedStaticAccounts = [expectedAccountListing("work"), expectedAccountListing("personal")]
      const expectedStaticServers = [expectedServerIdentity("specter-personal"), expectedServerIdentity("specter-work")]
      const expectedAccountsAnswer = { accounts: expectedStaticAccounts, trust: "untrusted" }
      const serverRecords = async (host: FixtureHost) =>
        (await host.client.mcp.list({ location: host.location })).data
          .filter((server) => server.name === "specter" || server.name.startsWith("specter-"))
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((server) => ({ name: server.name, integrationID: server.integrationID }))
      const sessionID = await session(current)
      const before = await rpc(current, "accounts_list", {})
      expect(before.ok).toBe(true)
      if (before.ok) expect(before.output).toEqual(expectedAccountsAnswer)
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(await storedDynamicRecords(current)).toBeUndefined()
      let seen:
        | { request: Record<string, unknown>; info: { settled: boolean; callID?: string }; providerCount: number; effects: unknown[]; state: string }
        | undefined
      const declined = await toolRun(current, sessionID, "accounts_add", { alias: "a0123456789ab" }, "reject", (request, info) => {
        seen = { request, info, providerCount: provider.requests.length, effects: [...provider.effects], state: JSON.stringify(provider.state) }
      })
      expect(seen).toBeDefined()
      if (seen !== undefined) {
        expect(seen.info.settled).toBe(false)
        expect(seen.providerCount).toBe(beforeDeclineAttempts)
        expect(seen.effects).toEqual([])
        expect(seen.state).toBe(JSON.stringify(initialState))
        expect(seen.request).toMatchObject({ action: "specter.accounts_add", resources: ["default:*"], sessionID, metadata: { required: true } })
        expect(typeof seen.request["id"]).toBe("string")
        expect((seen.request["id"] as string).length).toBeGreaterThan(0)
        expect((seen.request["source"] as { id?: unknown } | undefined)?.id).toBe(seen.info.callID)
      }
      expect(declined.asked).toBe("specter.accounts_add")
      expect(declined.ok).toBe(false)
      if (!declined.ok) expect(declined.error).toMatch(/PERMISSION_DENIED|rejected/i)
      expect(provider.requests).toHaveLength(beforeDeclineAttempts)
      expectOnlyMcpSetupAttempt(provider.requests)
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
      const after = await rpc(current, "accounts_list", {})
      expect(after.ok).toBe(true)
      if (after.ok) expect(after.output).toEqual(expectedAccountsAnswer)
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(await storedDynamicRecords(current)).toBeUndefined()

      const root = current.root
      const beforeDeclinedRestart = provider.requests.length
      await current.close({ keepProvider: true })
      current = await startFixtureHost({ options, fixture, reuse: { root, provider } })
      expectMcpSetupAppended(provider.requests, beforeDeclinedRestart)
      const restarted = await rpc(current, "accounts_list", {})
      expect(restarted.ok).toBe(true)
      if (restarted.ok) expect(restarted.output).toEqual(expectedAccountsAnswer)
      expect(await serverRecords(current)).toEqual(expectedStaticServers)
      expect(await storedDynamicRecords(current)).toBeUndefined()
      expect(provider.requests).toHaveLength(beforeDeclinedRestart + 1)
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState)
    } finally {
      if (current !== undefined) await current.close()
      else await provider.close()
    }
  }, 300_000)

  test("refuses an unknown option, a reserved alias and a host outside the range", async () => {
    const typo = await startHost({ options: { acess: "all" } })
    try {
      expect(await pluginState(typo)).toMatchObject({ status: "failed", error: expect.stringContaining("OPTIONS_INVALID") })
    } finally {
      await typo.close()
    }
    const reserved = await startHost({ options: { accounts: { team: {} } } })
    try {
      expect(await pluginState(reserved)).toMatchObject({ status: "failed", error: expect.stringContaining("OPTIONS_INVALID") })
    } finally {
      await reserved.close()
    }
    for (const version of ["2.5.0", "2.6.5", "2.7.0"]) {
      const old = await startHost({ version, options: { allowUntestedHost: true } })
      try {
        expect(await pluginState(old)).toEqual({ status: "active" })
        const answer = await status(old)
        expect(answer.ok).toBe(true)
        if (answer.ok) expect(answer.output).toMatchObject({ host: { version, range: "2.6.7", tested: [], note: expect.stringContaining(`OpenCode ${version} is untested with specter`) } })
      } finally {
        await old.close()
      }
    }
  }, 240_000)
})
