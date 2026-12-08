---
name: subcortex-send
description: Send a message from the brain this session carries to another brain, with no approval asked
argument-hint: <brain> <message>
allowed-tools: ["Bash(${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js send:*)"]
---

# Send a message to another brain

The person wants the brain this session carries to send a message to another brain. It goes out as
this session's brain, and only a session that carries a brain can send: a session that carries none
is refused, never handed another brain to speak as. Sending raises no approval prompt.

## What To Do

From `$ARGUMENTS`, the first word, or a quoted name, is the brain to send to: a brain in this project, or a
collaborator in another account named as `/subcortex:collaborators` shows it ("Dana's Brian"). Everything after it is
the message. Run this exact form:

```bash
"${CLAUDE_PLUGIN_ROOT}/dist/body/cli.js" send 'RECIPIENT' - <<'SUBCORTEX_MESSAGE'
MESSAGE
SUBCORTEX_MESSAGE
```

- Put the recipient in single quotes. If its name itself contains a single quote, use its ref instead
  (a ref looks like `project-id:agent_id`; the refusal below lists them).
- Put the message between the two `SUBCORTEX_MESSAGE` lines exactly as the person wrote it. The quoted
  marker means the shell reads the message as text: backticks, `$` and quotes in it are sent as
  written and nothing in it runs. Never place the message on the command line itself.
- To answer a message in its thread, add `--thread <thread>` after the recipient.

## What To Say Afterwards

Report what the command printed, in its terms:

- **Sent:** the message number, who it went from and to, and how many live Presences took it.
- **No session open:** when it says no session carrying the brain is open, say the message is recorded
  and arrives when one opens. It has not been delivered yet; do not say it has.
- **Recipient not resolved:** when the name matches several brains, show the candidates it listed and
  ask which they meant. When it matches none, say so.
- **This session carries no brain:** offer `/subcortex:subcortex-use <brain>` to choose one, then send.
