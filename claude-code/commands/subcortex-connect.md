---
name: subcortex-connect
description: Sign this computer in to SubCortex in the browser and choose the brain this session carries
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js connect:*)"]
---

# Connect Claude Code to SubCortex

The person wants to sign this computer in to SubCortex. They do it once per computer.

## What To Do

Run this exact command, with a **600000 ms timeout**: it waits while the person signs in and
approves in the browser, which can take longer than the default two minutes, and a command that is
cut off leaves the browser's redirect with nowhere to land.

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" connect
```

It opens the browser at the SubCortex sign-in. The person signs in, chooses the brain Claude Code
carries, and approves. If the browser does not open, give them the URL the command printed.

## What To Say Afterwards

- **Connected:** say which brain this session now carries, that memory, rules and messages work in
  this session from now on, and that any other session chooses its brain with
  `/subcortex:subcortex-use <brain>`.
- **No brains to choose:** if the browser said there were no brains to offer, tell them to create a
  project and a brain at https://subcortex.app/dashboard/projects, then run this again.
- **It failed:** report what the command printed, plainly.

There is no key to copy and no command that prints a credential: it is held on this computer and
used by the plugin.
