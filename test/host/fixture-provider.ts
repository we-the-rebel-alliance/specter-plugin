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
      const url = new URL(request.url)
      // Host MCP metadata probes are not provider data fetches; this fixture serves only Specter's REST API.
      if (!url.pathname.startsWith("/api/")) return new Response("Not Found", { status: 404 })
      const headers = Object.fromEntries([...request.headers.entries()].map(([name, value]) => [name.toLowerCase(), value]))
      const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text()
      let json: unknown
      if (body.trim() !== "") {
        try {
          json = JSON.parse(body)
        } catch {
          json = undefined
        }
      }
      const original =
        url.pathname.startsWith("/api/") || !url.pathname.startsWith("/mcp")
          ? `${SPECTER_REST_ORIGIN}${url.pathname}${url.search}`
          : `https://mcp.tryspecter.com${url.pathname}${url.search}`
      const fixtureRequest: SyntheticFetchRequest = {
        url: original,
        method: request.method,
        headers,
        body,
        json,
      }
      const attempt: FixtureAttempt = {
        method: request.method,
        url: original,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        apiKey: request.headers.has("x-api-key"),
        body,
      }
      requests.push(attempt)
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
        return Response.json({ errorCode: "FIXTURE_ERROR", message: attempt.error }, { status: 500 })
      }
      const status = answer.status ?? 200
      attempt.status = status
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
