---
name: subcortex-leave
description: Stop carrying a brain in this session — its memory, rules and messages stop applying here
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js leave:*)"]
---

# Stop carrying a brain here

## What To Do

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" leave
```

## What To Say Afterwards

Say that this session no longer carries that brain: its memory and rules no longer apply here and
messages for it no longer arrive here. The computer stays signed in and other sessions keep their
brains. To sign this computer out, they use `/subcortex:subcortex-disconnect`.
