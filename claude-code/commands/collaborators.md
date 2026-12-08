---
name: collaborators
description: List the brains in other accounts that the brain this session carries collaborates with
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js collaborate list)"]
---

# Collaborators

## What To Do

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" collaborate list
```

## What To Say Afterwards

List each collaborator as printed: the brain, the person and organization behind it, and its state.

- **active:** the two brains message each other. Send with `/subcortex:subcortex-send <name> <message>`,
  naming the collaborator as listed (for example "Dana's Brian").
- **waiting for you to confirm:** the person confirms or declines it in the SubCortex console.
- **waiting for the other person:** nothing to do here.
- **suspended:** an organization, project or brain setting turned collaboration off; it resumes when
  the setting is turned back on.
