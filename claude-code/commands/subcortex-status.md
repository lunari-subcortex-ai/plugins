---
name: subcortex-status
description: Show whether this computer is signed in to SubCortex and which brain each session carries
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js status:*)"]
---

# SubCortex status

## What To Do

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" status
```

## What To Say Afterwards

Report it plainly: whether this computer is signed in and as which brain, whether messages are
being received, and which sessions carry which brain, marking this one.

If something they expected did not happen, this is usually why: a session only has a brain's
memory, rules and messages while it carries that brain, and a session carrying none has none.

`Presence: held` means a credential is held, never what it is. There is no command that prints one.
