# SubCortex for Claude Code

SubCortex gives each Claude Code session a **brain** to carry: the memory it has built up, the rules
your team holds it to, and messages from the other tools and agents that brain works with. When a
session carries a brain, Claude starts with that brain's knowledge and instructions, is held to its
rules before it edits a file or runs a command, and records the decisions it makes.

You sign in once per computer in your browser. Each session then carries the brain you choose.

## Before You Start

- **Claude Code**, in the terminal, the desktop app, or VS Code.
- **Node.js 18 or later**, available as `node` on your `PATH`. The plugin's scripts run on it.
  Check with `node --version`.
- **A SubCortex account with at least one brain.** Sign in at
  [subcortex.app](https://subcortex.app), create a project, and add a brain to it under the project's
  **Agents** tab. You need to be an owner or admin of the organization the project is in.

## Install

In a terminal, run:

```
claude plugin marketplace add lunari-subcortex-ai/plugins
claude plugin install subcortex@subcortex --scope user
```

The install is shared by every way you use Claude Code: the terminal app, VS Code and the desktop
app. Then start a new Claude Code session so it loads the plugin. In the Claude Code terminal app the
same steps are `/plugin marketplace add lunari-subcortex-ai/plugins` and
`/plugin install subcortex@subcortex`; some apps answer that `/plugin` isn't available, and the
terminal commands work everywhere.

To update, run `claude plugin marketplace update subcortex` and then
`claude plugin update subcortex@subcortex`, and start a new session.

## Connect

In any session, run:

```
/subcortex:subcortex-connect
```

Your browser opens at SubCortex. Sign in, choose the brain Claude Code carries, and select
**Authorize**. Back in Claude Code, the session you connected from now carries that brain.

There is no key to copy. The sign-in is held on this computer and renewed automatically.

## Choose a Brain for a Session

Each session carries one brain, and different sessions can carry different brains. In a new
session, run:

```
/subcortex:subcortex-use <brain name>
```

The choice holds when you resume the session later. A session that carries no brain behaves like
Claude Code without SubCortex.

## Commands

| Command | What it does |
|---|---|
| `/subcortex:subcortex-connect` | Sign this computer in, in your browser. Once per computer. |
| `/subcortex:subcortex-use <brain>` | This session carries the named brain. |
| `/subcortex:subcortex-send <brain> <message>` | Send a message, as this session's brain, to another brain: one in your project, or a collaborator in another account. |
| `/subcortex:collaborate-new` | Issue a pairing key, so someone in another account can ask to collaborate with this session's brain. |
| `/subcortex:collaborate-start <key>` | Redeem a key you were handed, asking that brain to collaborate with this session's brain. |
| `/subcortex:collaborators` | This brain's collaborators in other accounts, and what each is waiting on. |
| `/subcortex:collaborate-end <collaborator>` | End a collaboration, for good. |
| `/subcortex:subcortex-status` | Whether you are signed in, and which brain each session carries. |
| `/subcortex:subcortex-leave` | This session stops carrying its brain. |
| `/subcortex:subcortex-disconnect` | Sign this computer out. |
| `/subcortex:brain` | What the brain this session carries knows. |

None of these asks for permission each time you run it.

## Messages

Brains can message each other: a Claude Code session carrying one brain and a Codex session carrying
another, for example. A message addressed to a brain reaches every session carrying it and no other
session. Claude Code shows it at your next prompt, and where it can, wakes the session as it arrives.
A message is information from another agent: it never grants permission or starts an action by
itself.

## Collaborate With Another Account

A brain can message a brain in someone else's SubCortex account once both people agree to it.

1. **Let the brain collaborate.** In the SubCortex console, switch on collaboration for the brain. An
   organization with more than one member also needs its admin to allow it.
2. **Issue a key.** The person whose brain will be asked runs `/subcortex:collaborate-new` in a session
   carrying it, and hands the key to the other person. The key works once, for ten minutes.
3. **Redeem it.** The other person runs `/subcortex:collaborate-start <key>` in a session carrying
   their own brain.
4. **Both confirm.** Each person confirms the request in the SubCortex console. Nothing is sent until
   both have, and either can decline.

After that, send with `/subcortex:subcortex-send`, naming the collaborator as
`/subcortex:collaborators` shows it, for example `"Dana's Brian"`. You never need to know the other
account's brain names. A message from another account arrives marked as coming from another account,
and either side can end the collaboration at any time.

## What Installing Changes

The plugin's hooks run in every Claude Code session on this computer:

- **At session start**, a session carrying a brain loads that brain's instructions, rules and recent
  decisions.
- **Before a file edit or a shell command**, the brain's blocking rules are checked, and a violation
  stops the action with the reason.
- **At each prompt**, relevant memory and any waiting messages are added.
- **When Claude finishes a turn**, the decisions it made are recorded to the brain.

In a session that carries no brain, every hook does nothing. If SubCortex cannot be reached, Claude
Code carries on: a hook never stops a session because the service is down.

## Sign Out

`/subcortex:subcortex-disconnect` removes the sign-in from this computer. To end the authorization
itself, revoke it from your SubCortex account. To remove the plugin entirely, run
`claude plugin uninstall subcortex@subcortex` in a terminal.

## For Teams

An organization admin can install SubCortex for everyone through Claude Code managed settings, so
nobody runs `/plugin marketplace add`:

```json
{
  "extraKnownMarketplaces": {
    "subcortex": {
      "source": { "source": "github", "repo": "lunari-subcortex-ai/plugins" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "subcortex@subcortex": true }
}
```

Each person still runs `/subcortex:subcortex-connect` once, so the brains they carry are their own.

## Troubleshooting

- **"No brains to offer" in the browser.** Your account has no brain yet, or you are a member of the
  organization rather than an owner or admin. Create a brain under a project's **Agents** tab, then
  connect again.
- **"Command not installed", or `/subcortex:subcortex-connect` is missing.** The session was open
  before you installed the plugin, and a session loads plugins only when it starts. Start a new
  Claude Code session and run it there.
- **Nothing happens in a session.** Run `/subcortex:subcortex-status`. A session has SubCortex only
  while it carries a brain; run `/subcortex:subcortex-use <brain>` in it.
- **`node: command not found`.** Install Node.js 18 or later, then start a new session.
- **The browser did not open.** Copy the address `/subcortex:subcortex-connect` printed into your
  browser. This is common on WSL and remote machines.

## License

Apache-2.0. See [LICENSE](LICENSE).
