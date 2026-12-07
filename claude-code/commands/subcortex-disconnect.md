---
name: subcortex-disconnect
description: Sign this computer out of SubCortex
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js disconnect:*)"]
---

# Sign this computer out

## What To Do

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" disconnect
```

## What To Say Afterwards

Say what it did: the credentials held on this computer are gone, so no session here has a brain
until they connect again. Say also what it did not do: the authorization this computer was given
still exists on their SubCortex account until it is revoked there, and revoking it is what ends it
everywhere.
