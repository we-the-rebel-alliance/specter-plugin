# Configuration

Unofficial plugin. Not affiliated with Specter.

The plugin works without options. Set them on its entry in `opencode.json`; an option the plugin does not know stops it
from loading with `OPTIONS_INVALID`, which names the option, so a typo cannot leave the plugin more open than you meant.

## Options

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do: everything, prompt before mutating methods, or deny mutating methods; explicit user OpenCode rules, effect: deny and the credit dailyLimit always apply. |
| `accounts` | object | none | One profile per account alias. Each alias signs in to Specter's MCP server separately, in /mcps. |
| `oauth` | object | none | Optional OAuth return address and client ID metadata document URL supplied by the host. When clientId is configured, both client_id and redirect_uri are sent to OpenCode. |
| `allowUntestedHost` | boolean | `false` | Reserved. Supports OpenCode 2.6.7; any other release starts and reports untested status. |
| `dailyCreditLimit` | integer | `150` | Maximum Specter credits per account and UTC day for specter.saved and specter.companies. |
| `requestTimeoutMs` | integer | `30000` | How long one request to Specter's REST API may take, in milliseconds. |
<!-- /generated:configuration -->

## Examples

Ask before the plugin's mutating admin methods:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.9",
      "options": { "access": "ask-changes", "requestTimeoutMs": 60000 }
    }
  ]
}
```

Permissions are allow-by-default under `all`; `ask-changes` prompts before the mutating admin methods `accounts_add` and `accounts_remove`, and `read-only` denies them. A method's `effect: "deny"`, explicit user OpenCode `ask` or `deny` rules and the credit `dailyLimit` always apply. To make a paid read ask, add an
OpenCode `ask` rule for its action; to block one, add a `deny` rule.

Two accounts, each signed in separately in `/mcps`:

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

A profile has no fields: an alias is only a separate MCP sign-in, and `{}` is a complete profile.

`allowUntestedHost` is reserved for compatibility and defaults to `false`; it cannot override the host check. The
plugin starts on any OpenCode release and reports an untested host in `status`; a missing required host API refuses with
`UNAVAILABLE` and names the API.

`dailyCreditLimit` caps each account's UTC day for the metered sources `specter.saved` and `specter.companies`.
