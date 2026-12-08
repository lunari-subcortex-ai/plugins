---
name: subcortex-connect
description: Sign this computer in to SubCortex in the browser and choose the brain this session carries
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js connect:*)"]
---

# Connect Claude Code to SubCortex

The person wants to sign this computer in to SubCortex. They do it once per computer.

## What To Do

Run this exact command **in the background**, so you can reply while it waits for the person:

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" connect
```

It opens the person's browser at the SubCortex sign-in and prints the sign-in link, then waits up
to ten minutes while they sign in, choose the brain Claude Code carries, and approve.

**As soon as the link is printed, put it in your reply as a clickable link.** The person reads your
reply, not the command's output. If the command said it opened the browser, say so and give the link
in case no window appeared; if it said it could not open a browser, the link is how they sign in.
Then wait for the command to finish before saying anything about the result.

## What To Say Afterwards

- **Connected:** say which brain this session now carries, that memory, rules and messages work in
  this session from now on, and that any other session chooses its brain with
  `/subcortex:subcortex-use <brain>`.
- **No brains to choose:** if the browser said there were no brains to offer, tell them to create a
  project and a brain at https://subcortex.app/dashboard/projects, then run this again.
- **It failed:** report what the command printed, plainly.

There is no key to copy and no command that prints a credential: it is held on this computer and
used by the plugin.
