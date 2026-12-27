# Configuration

Unofficial plugin. Not affiliated with Specter.

The plugin works without options. Set them on its entry in `opencode.json`; an option the plugin does not know stops it
from loading with `OPTIONS_INVALID`, which names the option, so a typo cannot leave the plugin more open than you meant.

## Options

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do: everything, ask before a change or a credit spend, or uncharged reads only. |
| `accounts` | object | none | One profile per account alias. Each alias signs in to Specter's MCP server separately, in /mcps. |
| `allowUntestedHost` | boolean | `false` | Reserved. The beta supports OpenCode 2.6.7; any other release starts and reports untested status. |
| `requestTimeoutMs` | integer | `30000` | How long one request to Specter's REST API may take, in milliseconds. |
<!-- /generated:configuration -->

## Examples

Ask before a change or a credit spend. Paid reads still refuse before dispatch without host spend proof:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.0-beta",
      "options": { "access": "ask-changes", "requestTimeoutMs": 60000 }
    }
  ]
}
```

Two accounts, each signed in separately in `/mcps`:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/specter-plugin#v0.0.0-beta",
      "options": { "accounts": { "work": {}, "personal": {} } }
    }
  ]
}
```

A profile has no fields: an alias is only a separate MCP sign-in, and `{}` is a complete profile.

`allowUntestedHost` is reserved for compatibility and defaults to `false`; it cannot override the beta host check. The
plugin starts on any OpenCode release and reports an untested host in `status`; a missing required host API refuses with
`UNAVAILABLE` and names the API.
