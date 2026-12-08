---
name: collaborate-end
description: End a collaboration between the brain this session carries and a brain in another account
argument-hint: <collaborator>
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js collaborate end:*)"]
---

# End a collaboration

Run this only because the person asked to end it. Ending is for good: collaborating again needs a
new key and both confirmations.

## What To Do

`$ARGUMENTS` names the collaborator: the brain, the person behind it ("Dana's Brian"), or the
collaboration's id. Run:

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" collaborate end 'COLLABORATOR'
```

Put the name in single quotes. If it contains a single quote, use the collaboration's id from
`/subcortex:collaborators` instead.

## What To Say Afterwards

- **Ended:** say the two brains no longer message each other.
- **More than one answers:** show the list it printed and ask which one, by its id.
- **None:** say there is no such collaboration, and offer `/subcortex:collaborators`.
