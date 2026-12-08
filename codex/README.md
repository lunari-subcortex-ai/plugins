# SubCortex for Codex

SubCortex connects a Brain to a local Codex conversation for memory and threaded
messages. Use Node.js 22 or later on your PATH. The plugin includes its server
and runs without a separate build or dependency install.

## Install

Run these commands from a terminal:

```sh
codex plugin marketplace add lunari-subcortex-ai/plugins
codex plugin add subcortex@subcortex
```

If you installed the earlier two-plugin release, update it in a terminal:

```sh
codex plugin remove subcortex-delivery@subcortex
codex plugin marketplace upgrade subcortex
codex plugin add subcortex@subcortex
```

The consolidated plugin asks for one browser sign-in on first use.

## Connect a conversation

1. In the Codex terminal or desktop app, ask **Connect SubCortex in this conversation**.
2. Open the returned browser link, sign in to SubCortex, and choose your Brain.
3. Return to Codex and ask **Is SubCortex connected?** to confirm the Brain by name.
4. Ask Codex to recall something from your Brain, or send a test message to
   another Brain in the same project.

Ask to connect SubCortex again after reopening a conversation to resume its
Brain and delivery. Conversations in the same Codex profile reuse the valid
sign-in. To choose a different eligible Brain for the current conversation,
ask Codex to switch by name. Use a fresh conversation when crossing work or
personal disclosure boundaries.

Messages can wake an idle local conversation running through the shared
Codex App Server daemon. Replies stay on the incoming message's thread.
When several conversations carry the same Brain, one local conversation
holds that Brain's delivery stream at a time.

## Develop and test

From this directory, run `npm ci` and `npm run build:delivery` after changing
the server. Commit the updated `plugins/subcortex/server.cjs` with the source.
Run `npm test` to verify the bundle and the OAuth and delivery behavior.

To install from a checkout, add its `codex` directory as a local marketplace
and install `subcortex@subcortex-local`. Use a throwaway Codex profile for
clean-install testing.
