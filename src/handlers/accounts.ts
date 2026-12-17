// `accounts_list`: every configured Specter account alias, in the options' order, without mutating active credentials.
import { accountName, accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusal, RegisterError, type MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { AccountListEntry } from "../accounts.js"
import { EMPTY } from "./schemas.js"
import type { HandlerDeps } from "./types.js"

const ACCOUNTS_LIST_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          server: { type: "string", minLength: 1 },
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "server", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
}

export function createAccountsListHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "List every configured Specter account alias with its MCP server, non-secret connection details and whether its sign-in is active.",
    input: EMPTY,
    output: ACCOUNTS_LIST_SCHEMA,
    async run(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new RegisterError(refusal("INPUT_INVALID", "accounts_list input must be an object", "Pass {} with no extra fields."))
      }
      const extra = Object.keys(input)
      if (extra.length > 0) {
        throw new RegisterError(refusal("INPUT_INVALID", `accounts_list takes no input fields; remove ${extra.join(", ")}`, "Pass {} with no extra fields."))
      }
      const plan = accountsOf(deps.manifest, deps.options)
      const aliases = plan.ok ? plan.value.accounts.map((profile) => profile.alias).filter((alias) => alias !== "team") : []
      const details = deps.accountDetails
      if (details !== undefined) {
        const accounts = await Promise.all(aliases.map((alias) => details(alias)))
        return { accounts, trust: TRUST }
      }
      const servers = await deps.servers().catch(() => [])
      const accounts: AccountListEntry[] = aliases.map((alias) => {
        const server = accountName(deps.manifest.plugin.name, alias)
        const match = servers.find((candidate) => candidate.name === server)
        return {
          account: alias,
          server,
          active: match?.state === "connected",
        }
      })
      return { accounts, trust: TRUST }
    },
  }
}
