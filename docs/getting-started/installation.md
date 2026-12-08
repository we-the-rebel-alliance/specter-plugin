# Installation

## What you need

- **OpenCode 2.4.5.** The plugin accepts `>=2.4.1 <2.5.0` and refuses another release with `HOST_UNTESTED`, unless
  `allowUntestedHost` is `true`.
- **A Specter seat** for Specter's own MCP server. The sign-in is per person, and the plugin never sees it.
- **API access for the team**, for the plugin's own tools and the feed. The team's one key is in Specter's
  [API Console](https://app.tryspecter.com/settings/api-console); API use is metered in credits.
- **Node 24, and Bun 1.4 only to work on the plugin.** A consumer installs the committed `dist/index.js`, so no build
  step runs in OpenCode.

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/specter-plugin#v0.0.4
```

`v0.0.4` is the current release on release line 2. Restart OpenCode so the plugin's setup runs.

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
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.4",
      "options": { "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

See [Accounts](../accounts.md) for the server names and how a call names an alias.

## Check the install

Ask the agent for `tools.specter.status`. It names the plugin's version, the host range, each alias's MCP server state
and one next step, and makes no upstream call.

## Uninstall

1. Sign out of each Specter server in `/mcps` (`specter`, or `specter-<alias>` for each alias).
2. Remove the team key in `/connect` → **Specter team API key**.
3. Remove the plugin entry from `opencode.json`, then reload OpenCode.
4. The plugin keeps no data of its own.

## Next

- [Quick start](quickstart.md): the first question and the feed.
- [Configuration](../configuration.md): every option and an example.
- [Troubleshooting](../guides/troubleshooting.md): when a sign-in or a call does not work.
