// `accounts_list`, `accounts_add`, and `accounts_remove`: inspect configured or dynamic Specter account aliases
// without mutating active credentials, and manage Way B dynamic account slots at runtime without restarting.
import {
  accountName,
  ACCOUNTS_ADD_SCHEMA,
  ACCOUNTS_REMOVE_SCHEMA,
  accountsOf,
  type DynamicAccountAddInput,
  type DynamicAccountErrorCode,
  type DynamicAccountRemoveInput,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError, TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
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

const ACCOUNTS_ADD_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

const ACCOUNTS_REMOVE_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", const: true },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

function throwDynamicError(error: { readonly code: DynamicAccountErrorCode; readonly what: string; readonly next: string }): never {
  switch (error.code) {
    case "ACCOUNT_UNKNOWN":
      throw new SourceError({ code: "ACCOUNT_UNKNOWN", what: error.what, next: error.next })
    case "UNSUPPORTED":
      throw new SourceError({ code: "UNAVAILABLE", what: error.what, next: error.next })
    case "ACCOUNT_DUPLICATE":
    case "ACCOUNT_STATIC":
    case "ACCOUNT_INVALID":
      throw new SourceError({ code: "INPUT_INVALID", what: error.what, next: error.next })
  }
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
      const aliases =
        deps.getAccounts !== undefined
          ? deps
              .getAccounts()
              .map((profile) => profile.alias)
              .filter((alias) => alias !== "team")
          : (() => {
              const plan = accountsOf(deps.manifest, deps.options)
              return plan.ok ? plan.value.accounts.map((profile) => profile.alias).filter((alias) => alias !== "team") : []
            })()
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

export function createAccountsAddHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Add a dynamic Specter account slot at runtime without restarting the plugin.",
    input: ACCOUNTS_ADD_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
      if (deps.accountsManager === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic accounts are not wired in this runtime",
          next: "Start the plugin through OpenCode so storage-backed dynamic accounts are available.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new RegisterError(refusal("INPUT_INVALID", "accounts_add input must be an object", "Pass an object with optional alias, profile, label, or ownerId."))
      }
      const result = await deps.accountsManager.add(input as DynamicAccountAddInput)
      if (!result.ok) throwDynamicError(result)
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        addedAt: value.addedAt,
        ...(value.label === undefined ? {} : { label: value.label }),
        ...(value.ownerId === undefined ? {} : { ownerId: value.ownerId }),
        problems: [...value.problems],
      }
    },
  }
}

export function createAccountsRemoveHandler(deps: HandlerDeps): MethodHandler {
  return {
    description: "Remove one dynamic Specter account slot at runtime while leaving sibling accounts live.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: ACCOUNTS_REMOVE_OUTPUT_SCHEMA,
    async run(input) {
      if (deps.accountsManager === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic accounts are not wired in this runtime",
          next: "Start the plugin through OpenCode so storage-backed dynamic accounts are available.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new RegisterError(refusal("INPUT_INVALID", "accounts_remove input must be an object", "Pass { alias } for a dynamic account."))
      }
      const result = await deps.accountsManager.remove(input as unknown as DynamicAccountRemoveInput)
      if (!result.ok) throwDynamicError(result)
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        removed: value.removed,
        problems: [...value.problems],
      }
    },
  }
}
