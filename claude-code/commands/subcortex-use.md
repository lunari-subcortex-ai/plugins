---
name: subcortex-use
description: Choose the SubCortex brain this session carries — its memory, rules and messages
argument-hint: <brain name>
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js use:*)"]
---

# Carry a brain in this session

The person wants this session to carry a particular brain. Other sessions are unaffected, and the
choice holds when this session is resumed.

## What To Do

Run this exact form, with the brain name from `$ARGUMENTS` in single quotes:

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" use 'BRAIN NAME'
```

If no name was given, ask which brain they want rather than running it.

## What To Say Afterwards

- **Bound:** say which brain this session now carries, and that its memory, rules and messages
  apply here from the next prompt.
- **No such brain:** show the brains the command listed and ask which they meant.
- **Several match:** show the candidates and their refs, and ask which one.
- **Not connected:** offer `/subcortex:subcortex-connect`.
