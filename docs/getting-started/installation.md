# Installation

## What you need

- **OpenCode 2.6.7.** The plugin supports and recommends exactly 2.6.7 and reports an untested host in `status` when it
  runs on another release; `allowUntestedHost` is reserved and cannot override the report. The `tested` list stays
  empty until stock binary proof is recorded.
- **A Specter seat** for Specter's MCP server sign-in. The sign-in is per person, held by OpenCode, and the plugin never
  sees it. Specter's undeclared MCP tools follow OpenCode's permission rules under `access: "all"`, `ask-changes` asks
  freshly, `read-only` refuses them, and they may change data or spend team credits past the daily free allowance.
- **API access for the team**, for the plugin's own tools and the feed. The team's one key is in Specter's
  [API Console](https://app.tryspecter.com/settings/api-console); API use is metered in credits. Paid reads carry an unknown-price credit bound on any permission check when prompted; hosted paths refuse without verified USD proof. Permissions are allow-by-default under `options.access: "all"`; `ask-changes` prompts before mutating calls, `read-only` denies them, and explicit user OpenCode rules and the credit `dailyLimit` always apply.
- **Node 24, and Bun 1.4 only to work on the plugin.** A consumer installs the committed `dist/index.js`, so no build
  step runs in OpenCode.

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.9
```

`v0.0.9` is a release for OpenCode 2.6.7. Restart OpenCode so the plugin's setup runs.

## Sign in

Specter has two separate sign-ins, and the plugin needs both:

| Where | What it signs in | Whose |
| --- | --- | --- |
| `/mcps` | Specter's own MCP server, `specter` for `default` and `specter-<alias>` otherwise, with OpenCode's OAuth. | Yours alone. |
| `/connect` → **Specter team API key** | The plugin's own tools and the `specter.saved` feed, with the team's API key. | The team's: one key for everyone. |

The `specter-team` integration is the team key. It is not an account: the plugin's own tools are `accounts: none` and
always use it. The key is sent only to Specter's REST API, in the `X-API-Key` header, and never appears in a status
line, a log line or a result.

Several accounts are one empty profile per alias, each signed in separately in `/mcps`:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.9",
      "options": { "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

See [Accounts](../accounts.md) for the server names and how a call names an alias.

## Check the install

Ask the agent for `tools.specter.status`. It names the plugin's version, the exact host target, each alias's MCP server
state and one next step, and makes no upstream call. The host-owned connection screen shows the requested `openid` scope
before sign-in and the verified granted scopes after a fresh probe; a callback alone is not a connection.

## Uninstall

1. Sign out of each Specter server in `/mcps` (`specter`, or `specter-<alias>` for each alias).
2. Remove the team key in `/connect` → **Specter team API key**.
3. Remove the plugin entry from `opencode.json`, then reload OpenCode.
4. Delete `opencode/plugin-data/specter` in your data directory (`$XDG_DATA_HOME`, otherwise `~/.local/share`). It holds the
   plugin's local event log and an execution file with no preview in it, because the plugin declares no actions.

## Next

- [Quick start](quickstart.md): the first question and the feed.
- [Configuration](../configuration.md): every option and an example.
- [Troubleshooting](../guides/troubleshooting.md): when a sign-in or a call does not work.
