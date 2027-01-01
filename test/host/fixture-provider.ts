// A loopback HTTP face over the programmatic Specter fixture. It counts every attempted fetch, including rejected
// credential/host/method calls, and invokes the fixture adapter with the mutable independent fixture state.
import type { SyntheticFetchRequest, SyntheticFetchResponse, SyntheticProviderContext } from "@we-the-rebel-alliance/plugin-contract/conformance"
import {
  createSpecterFixtureState,
  SPECTER_ACCOUNTS,
  SPECTER_REST_ORIGIN,
  specterFixtureFetch,
  type SpecterFixtureState,
} from "../conformance/synthetic-fixture.js"
import { AUTHORIZATION_SERVER } from "./fake-specter.js"

const PROTECTED_RESOURCE = {
  resource: "https://mcp.tryspecter.com/mcp",
  authorization_servers: ["https://mcp.tryspecter.com/"],
  scopes_supported: ["openid"],
  bearer_methods_supported: ["header"],
} as const
const CHALLENGE = 'Bearer scope="openid", resource_metadata="https://mcp.tryspecter.com/.well-known/oauth-protected-resource/mcp"'

/** Host MCP OAuth discovery and challenge endpoints are transport setup, not fixture REST data attempts. */
function mcpProtocol(request: Request, url: URL): Response | undefined {
  if (url.origin !== "https://mcp.tryspecter.com") return undefined
  if (request.headers.has("x-api-key") || request.headers.has("authorization")) return undefined
  if (url.pathname.startsWith("/.well-known/")) {
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return Response.json(PROTECTED_RESOURCE)
    if (url.pathname === "/.well-known/oauth-authorization-server") return Response.json(AUTHORIZATION_SERVER)
    return new Response("Not Found", { status: 404 })
  }
  if (url.pathname === "/mcp") {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } })
    return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401, headers: { "content-type": "application/json", "www-authenticate": CHALLENGE } })
  }
  if (["/register", "/authorize", "/token", "/revoke"].includes(url.pathname)) return new Response("Not Found", { status: 404 })
  return undefined
}

interface FixtureAttempt {
  readonly method: string
  readonly url: string
  readonly path: string
  readonly query: Readonly<Record<string, string>>
  readonly apiKey: boolean
  readonly body: string
  status?: number
  errorCode?: string
  error?: string
  stateUnchanged?: boolean
  effectCount?: number
}

export interface FixtureProvider {
  readonly origin: string
  readonly requests: FixtureAttempt[]
  readonly effects: unknown[]
  readonly state: SpecterFixtureState
  close(): Promise<void>
}

export function startFixtureProvider(initial: SpecterFixtureState = createSpecterFixtureState()): FixtureProvider {
  const requests: FixtureAttempt[] = []
  const effects: unknown[] = []
  const state = structuredClone(initial)
  const credentials = Object.fromEntries(SPECTER_ACCOUNTS.map((account) => [account.alias, account.credential]))
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const originalHeader = request.headers.get("x-fixture-original-url")
      const loopback = new URL(request.url)
      const original = originalHeader ?? `${SPECTER_REST_ORIGIN}${loopback.pathname}${loopback.search}`
      let originalUrl = loopback
      try {
        originalUrl = new URL(original)
      } catch {
        // The malformed original is kept in the attempt and rejected by the fixture adapter.
      }
      const headers = Object.fromEntries([...request.headers.entries()].map(([name, value]) => [name.toLowerCase(), value]))
      delete headers["x-fixture-original-url"]
      const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text()
      let json: unknown
      if (body.trim() !== "") {
        try {
          json = JSON.parse(body)
        } catch {
          json = undefined
        }
      }
      const protocol = mcpProtocol(request, originalUrl)
      if (protocol !== undefined) return protocol
      const fixtureRequest: SyntheticFetchRequest = { url: original, method: request.method, headers, body, json }
      const attempt: FixtureAttempt = {
        method: request.method,
        url: original,
        path: originalUrl.pathname,
        query: Object.fromEntries(originalUrl.searchParams),
        apiKey: request.headers.has("x-api-key"),
        body,
      }
      requests.push(attempt)
      const stateBefore = JSON.stringify(state)
      const effectsBefore = effects.length
      let answer: SyntheticFetchResponse
      try {
        const context: SyntheticProviderContext = {
          state: state as unknown as Record<string, unknown>,
          credentials,
          recordEffect: (effect) => effects.push(effect),
        }
        answer = specterFixtureFetch(fixtureRequest, context)
      } catch (error) {
        attempt.status = 500
        attempt.error = error instanceof Error ? error.message : String(error)
        attempt.stateUnchanged = JSON.stringify(state) === stateBefore
        attempt.effectCount = effects.length - effectsBefore
        return Response.json({ errorCode: "FIXTURE_ERROR", message: attempt.error }, { status: 500 })
      }
      const status = answer.status ?? 200
      attempt.status = status
      attempt.stateUnchanged = JSON.stringify(state) === stateBefore
      attempt.effectCount = effects.length - effectsBefore
      const answerBody = typeof answer.body === "object" && answer.body !== null ? (answer.body as Record<string, unknown>) : undefined
      if (typeof answerBody?.["errorCode"] === "string") attempt.errorCode = answerBody["errorCode"] as string
      const responseBody =
        answer.body === undefined || answer.body === null ? null : typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body)
      return new Response(responseBody, { status, headers: answer.headers ?? {} })
    },
  })
  return {
    origin: `http://127.0.0.1:${server.port}`,
    requests,
    effects,
    state,
    close: () => server.stop(true),
  }
}
