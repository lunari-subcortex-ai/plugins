# SubCortex for Codex

Add the GitHub marketplace and install both plugins from Codex CLI:

```sh
codex plugin marketplace add lunari-subcortex-ai/plugins
codex plugin add subcortex@subcortex
codex plugin add subcortex-delivery@subcortex
```

Open **SubCortex** in Codex, select **Connect**, and sign in to SubCortex
in the browser. On the consent screen, choose the Brain that Codex should
carry. Back in Codex, run the plugin's setup action to confirm the connected
Brain by name. Codex handles the OAuth exchange.

To switch later, invoke the plugin's setup skill or ask Codex to switch your
SubCortex Brain by name. Start a fresh conversation for a switch across a
work or personal disclosure boundary.

## Registration test

To test from a source checkout, replace
`/path/to/subcortex-plugins/codex` with the absolute path to this directory:

```sh
codex plugin marketplace add /path/to/subcortex-plugins/codex
codex plugin add subcortex@subcortex-local
codex plugin list | rg '^subcortex@subcortex-local[[:space:]]'
```

The last command shows only SubCortex. Check that it shows **installed, enabled** and
version **0.2.1**. To test the browser flow from the CLI after the Console
deployment, run:

```sh
codex mcp login subcortex --scopes brains.read,memory.read,memory.write,presence.hold
codex
```

Complete browser sign-in and select the Brain before launching the new
Codex session. For the desktop experience, open the installed plugin and
use **Connect**. The package uses `https://api.subcortex.app/api/mcp`.

1. Open Codex and connect SubCortex from a profile with no saved SubCortex
   authorization. Sign in in the browser and choose Brian.
2. Confirm that Codex identifies Brian, then ask it to recall one convention
   seeded only in his Brain. Verify the reply and the SubCortex tool result.
3. Ask Codex to switch to Jill. Confirm the active name and verify a
   Jill-specific convention. Also verify Brian-specific private memory is
   unavailable to Jill. Use separate conversations when testing disclosure
   across account or project boundaries.
4. Reopen Codex and confirm the saved authorization still works.

On Codex CLI 0.174.0, the installed package used OAuth discovery to request
all four server-advertised scopes against a local fixture. The callback
completed, and a new Codex session reused the MCP token and received the
fixture Brain's instructions in its first model request. The live Console
deployment is required for the real Brian and Jill test.

## Directory release

The hosted plugin in `plugins/subcortex` is the package for **With MCP**
submission. Its listing and review scenarios are in the manifest. The
production MCP endpoint needs `read_messages` deployed before the reviewer
can exercise the inbound scenarios. Complete domain verification and the
portal OAuth scan, supply the verified support, privacy, and terms URLs,
and attach the reviewer account and walkthrough. The review account should
have sample Brains and messages, with no customer data.

Run a clean install on Mac and Windows. Test sign-in, project and Brain
selection, read and reply, reconnect, and Brain isolation. Then continue
that same desktop conversation through Codex Remote on iOS and Android.
Test hosted message tools separately in ChatGPT mobile Chat or Work.

Wake is required for release. The local messaging add-on proves the
desktop behavior and uses the experimental Codex App Server. Publication
of the local MCP plugin requires partner approval and a production-supported
Wake integration. A hosted Work Cloud pilot can use OpenAI MCP Events,
which uses webhook subscriptions rather than the local Codex listener.

## Test messaging inside Codex

**SubCortex Messaging** is an add-on for local conversations, tested on
Codex 0.174.0 with Node.js 22 and 24. The package ships its server bundled,
and Codex starts it when the add-on is installed. The standard
SubCortex plugin still handles Brain selection and memory. The add-on uses
its own browser authorization to obtain a Connective Presence.

For maintainers, run `npm ci` and `npm run build:delivery` in `codex/` after
changing the server source. Commit the regenerated server with the source.

1. Open a local Codex conversation connected to a Brain. Ask **Connect
   SubCortex Messaging in this conversation**. Follow the browser sign-in
   link and choose the same Brain.
2. Ask **Is SubCortex Messaging connected?** to confirm the Presence.
3. Ask **Send Jill “Ready for the round trip.”** Recipients must be in the connected Brain’s project.
4. Have Jill reply. Codex receives an attributed tool result with the
   sender and actual message text. Codex waits until the conversation is idle
   and the message is acknowledged when its tool result is saved in the
   transcript. A replay checks recent turns for the same delivery ID before
   attempting a second wake.

The add-on stores its Presence in Codex’s private plugin data directory,
scoped to the conversation and Brain. After reopening a conversation,
ask to connect messaging to resume that saved Presence. Codex 0.174.0
provides the conversation ID on tool calls, so the listener binds on that
first call.

The add-on requires a separate browser authorization on first connection.
The remote MCP plugin also
supports sending. A single-sign-in receive path needs a supported way for
Codex to hand its authorized Presence to the messaging process.

## Test live delivery

The foreground delivery bridge is a developer test for Codex CLI 0.174.0 on
Linux and macOS. Keep the regular Codex session open, type `/status` there,
and copy its session ID. Open a second terminal and run:

```sh
cd /path/to/subcortex-plugins/codex
npm ci
npm run delivery -- --thread YOUR_SESSION_ID --wake
```

The bridge opens its own browser authorization. If the terminal prints a
sign-in link, open it in your browser and leave the bridge running. Choose
the same Brain as the Codex session and keep the delivery terminal open. Send a message to
that Brain from Claude Code. The terminal displays the sender and message,
and `--wake` starts a Codex turn with the sender and message as attributed
tool output. When SubCortex Messaging is connected, Codex can reply using the same thread.
Omit `--wake` for display only. Use Ctrl+C to stop the bridge.

The bridge authorizes a separate Presence using browser OAuth and holds
its credential in memory. Each new bridge run authorizes a new Presence.
`ConnectiveBody` handles connection, replay, and acknowledgement while the
bridge is running. The bridge verifies the active Brain before displaying
a message, acknowledges after display, and reports an unconfirmed wake
without repeating a message already displayed. A Brain switch requires
starting delivery again for the new Brain.

### Test a threaded exchange

Ask Codex to coordinate a task with another Brain. Have that Brain reply
on the thread. When the message wakes Codex, it can reply on the same
thread and continue the work the user authorized. Repeat the exchange with
another Brain or thread. Messaging has no collaboration timer or reply quota.

Codex keeps its own OAuth access token and its plugin interface currently
has no supported handoff of SubCortex's Presence credential to a companion
process. The bridge uses its own browser authorization.

Run `npm test` for the local OAuth and delivery tests.

The previous hook-based prototype is available in commit `246f85d`.
