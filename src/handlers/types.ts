// What every handler gets from setup. Structural types only: a handler never imports a host package or a registration.
import type { AccountProfile, AccountStatus, DynamicAccountsManager } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { AccountListEntry } from "../accounts.js"
import type { DailyCreditBudget } from "../daily-limit.js"
import type { SpecterProvider } from "../provider/specter.js"
import type { SpendAuthority } from "./spend.js"

/** One MCP server as OpenCode reports it, cut to what status needs. */
export interface ServerView {
  readonly name: string
  readonly state: "connected" | "pending" | "disabled" | "failed" | "needs_auth"
  readonly error?: string
}

/** The plugin's dependencies, built once in setup and closed over by the handlers. */
export interface HandlerDeps {
  readonly manifest: Manifest
  /** The installed package's version, as status reports it. */
  readonly version: string
  /** The plugin's options, including `accounts`. */
  readonly options: Readonly<Record<string, unknown>>
  /** The running OpenCode release, read once in setup. */
  readonly hostVersion: string
  /** The Specter REST client. */
  readonly provider: SpecterProvider
  /** OpenCode's MCP servers, for status. */
  readonly servers: () => Promise<readonly ServerView[]>
  /** Registration problems, each one sentence; status shows them. */
  readonly problems: () => readonly string[]
  /** Live profiles from Way B dynamic accounts manager (falls back to `options.accounts`). */
  readonly getAccounts?: (() => readonly AccountProfile[]) | undefined
  /** Way B dynamic accounts manager for `accounts_add` / `accounts_remove`. */
  readonly accountsManager?: Pick<DynamicAccountsManager, "add" | "remove"> | undefined
  /** Optional status listener so quiet skills update when `status` runs. */
  readonly onStatuses?: ((statuses: readonly Pick<AccountStatus, "alias" | "state">[]) => void | Promise<void>) | undefined
  /** Optional non-secret connection details reader for `accounts_list`. */
  readonly accountDetails?: ((alias: string) => Promise<AccountListEntry>) | undefined
  /** Stock OpenCode discloses unknown credits and asks fresh; a hosted path keeps the USD requirement. */
  readonly spendAuthority?: SpendAuthority | undefined
  /** Persisted per-account UTC-day credit budget for `specter.saved`. */
  readonly dailyBudget?: DailyCreditBudget | undefined
  /** Optional clock override for tests. */
  readonly now?: (() => number) | undefined
}
