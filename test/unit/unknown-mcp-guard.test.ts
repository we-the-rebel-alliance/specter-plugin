// Undeclared vendor MCP tools pass through register's MCP guard (`permission.hook("evaluate")` and the `tool.transform`
// wrapper). Permissions are allow-by-default under `all`: they follow OpenCode's rules and run without a forced prompt.
// Under `read-only` they are refused before vendor dispatch even if an upstream rule allows them, and under
// `ask-changes` they force a fresh confirmation on every call, where declining dispatches nothing.
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import { inventedHandlers } from "../support/specter.js"

interface FakeTool {
  readonly id: string
  readonly options?: { readonly permission?: string }
  execute(input: unknown, context: Record<string, unknown>): Promise<unknown>
}

interface EvaluateEvent {
  sessionID: string
  agent: string
  action: string
  resources: string[]
  effect: "allow" | "ask" | "deny"
  metadata: Record<string, unknown>
  source?: { readonly type: string; readonly messageID: string; readonly id: string }
  message?: string
}

async function setupGuard(
  access: "all" | "ask-changes" | "read-only",
  onAssert: (request: Record<string, unknown>, evaluated: EvaluateEvent) => Promise<void> = async () => undefined,
) {
  const vendorCalls: Array<{ readonly tool: string; readonly input: unknown }> = []
  const permissionAsserts: Array<{ readonly request: Record<string, unknown>; readonly evaluated: EvaluateEvent }> = []
  const evaluateHooks: Array<(event: EvaluateEvent) => void> = []
  const tools = new Map<string, FakeTool>()

  for (const name of ["fake_read_tool", "fake_write_tool"]) {
    const id = `specter-work_${name}`
    tools.set(id, {
      id,
      execute: async (input) => {
        vendorCalls.push({ tool: id, input })
        return { ok: true, tool: id }
      },
    })
  }

  const agents = [{ id: "build", permissions: [] as { action: string; resource: string; effect: "allow" | "deny" | "ask" }[] }]
  const runEvaluate = (event: EvaluateEvent): EvaluateEvent => {
    for (const hook of evaluateHooks) hook(event)
    return event
  }

  const context = {
    options: { access, accounts: { work: {} } },
    agent: {
      async transform(callback: (editor: { list(): typeof agents; update(id: string, update: (agent: { permissions: unknown[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update: (id, update) => {
            const agent = agents.find((entry) => entry.id === id)
            if (agent !== undefined) update(agent as unknown as { permissions: unknown[] })
          },
        })
        return { dispose: async () => undefined }
      },
      list: async () => ({ data: agents }),
      get: async () => ({ data: { permissions: [] } }),
    },
    session: { get: async () => ({ agent: "build", permissions: [] }) },
    permission: {
      hook: async (name: string, callback: (event: EvaluateEvent) => void) => {
        if (name === "evaluate") evaluateHooks.push(callback)
        return { dispose: async () => undefined }
      },
      assert: async (request: Record<string, unknown>) => {
        const evaluated = runEvaluate({
          sessionID: String(request["sessionID"] ?? "ses_1"),
          agent: String(request["agent"] ?? "build"),
          action: String(request["action"] ?? ""),
          resources: Array.isArray(request["resources"]) ? (request["resources"] as string[]) : ["*"],
          effect: "allow",
          metadata: typeof request["metadata"] === "object" && request["metadata"] !== null ? { ...(request["metadata"] as Record<string, unknown>) } : {},
          ...(request["source"] === undefined ? {} : { source: request["source"] as EvaluateEvent["source"] }),
        })
        permissionAsserts.push({ request, evaluated })
        await onAssert(request, evaluated)
      },
      list: async () => [],
      reply: async () => undefined,
    },
    rpc: {
      async register() {
        return { events: { emit: async () => undefined }, dispose: async () => undefined }
      },
    },
    tool: {
      async transform(
        callback: (editor: {
          namespace(entry: unknown): void
          add(tool: FakeTool): void
          list(): FakeTool[]
          update(id: string, updater: (tool: FakeTool) => void): void
        }) => void,
      ) {
        callback({
          namespace: () => undefined,
          add: (tool) => tools.set(tool.id, tool),
          list: () => [...tools.values()],
          update: (id, updater) => {
            const tool = tools.get(id)
            if (tool !== undefined) updater(tool)
          },
        })
        return { dispose: async () => undefined }
      },
    },
  } as unknown as RegisterContext

  const registration = await register(context, manifest, inventedHandlers())

  const callTool = (toolId: string, input: Record<string, unknown>, callId: string) => {
    const tool = tools.get(toolId)
    if (tool === undefined) throw new Error(`missing tool ${toolId}`)
    return tool.execute(input, { sessionID: "ses_1", agent: "build", messageID: "msg_1", id: callId })
  }

  return {
    vendorCalls,
    permissionAsserts,
    evaluate: (action: string, effect: "allow" | "ask" | "deny" = "allow"): EvaluateEvent =>
      runEvaluate({ sessionID: "ses_1", agent: "build", action, resources: ["*"], effect, metadata: {} }),
    callTool,
    close: () => registration.dispose(),
  }
}

describe("undeclared vendor MCP tool guard", () => {
  test("refuses unknown read and writing vendor MCP tools under read-only with zero vendor dispatch", async () => {
    const guard = await setupGuard("read-only")
    try {
      for (const toolId of ["specter-work_fake_read_tool", "specter-work_fake_write_tool"]) {
        const decision = guard.evaluate(toolId, "allow")
        expect(decision.effect, toolId).toBe("deny")
        expect(decision.message, toolId).toMatch(/read-only/i)

        await expect(guard.callTool(toolId, { name: "Acme" }, `call_${toolId}`)).rejects.toThrow(/Permission denied.*read-only/i)
      }
      expect(guard.vendorCalls).toEqual([])
      expect(guard.permissionAsserts).toEqual([])
    } finally {
      await guard.close()
    }
  })

  test("allows undeclared vendor MCP tools under all without a forced prompt", async () => {
    const guard = await setupGuard("all")
    try {
      for (const toolId of ["specter-work_fake_read_tool", "specter-work_fake_write_tool"]) {
        const decision = guard.evaluate(toolId, "allow")
        expect(decision.effect, toolId).toBe("allow")
      }
      await guard.callTool("specter-work_fake_write_tool", { step: 1 }, "call_allow_1")
      await guard.callTool("specter-work_fake_write_tool", { step: 2 }, "call_allow_2")
      expect(guard.permissionAsserts).toEqual([])
      expect(guard.vendorCalls).toHaveLength(2)
    } finally {
      await guard.close()
    }
  })

  test("forces a fresh confirmation under ask-changes and dispatches nothing when declined", async () => {
    const access = "ask-changes"
    const declined = await setupGuard(access, async () => {
      throw new Error("Permission rejected by user")
    })
    try {
      for (const toolId of ["specter-work_fake_read_tool", "specter-work_fake_write_tool"]) {
        const decision = declined.evaluate(toolId, "allow")
        expect(decision.effect, `${access} ${toolId}`).toBe("ask")
        expect(decision.metadata.required, `${access} ${toolId}`).toBe(true)

        await expect(declined.callTool(toolId, { name: "Acme" }, `call_reject_${toolId}`)).rejects.toThrow(/rejected/i)
      }
      expect(declined.permissionAsserts).toHaveLength(2)
      for (const entry of declined.permissionAsserts) {
        expect(entry.request).not.toHaveProperty("save")
        expect(entry.request.metadata).toMatchObject({ required: true })
        expect(entry.evaluated.effect).toBe("ask")
      }
      expect(declined.vendorCalls).toEqual([])
    } finally {
      await declined.close()
    }

    const approved = await setupGuard(access)
    try {
      await approved.callTool("specter-work_fake_write_tool", { step: 1 }, "call_approve_1")
      await approved.callTool("specter-work_fake_write_tool", { step: 2 }, "call_approve_2")
      expect(approved.permissionAsserts).toHaveLength(2)
      expect(approved.vendorCalls).toHaveLength(2)
      for (const entry of approved.permissionAsserts) {
        expect(entry.request.metadata).toMatchObject({ required: true })
        expect(entry.request).not.toHaveProperty("save")
      }
    } finally {
      await approved.close()
    }
  })
})
