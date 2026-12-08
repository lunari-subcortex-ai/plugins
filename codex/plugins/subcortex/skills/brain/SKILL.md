---
name: brain
description: Set up SubCortex in Codex, check which Brain is connected, or switch to a different Brain by name.
---

Use the SubCortex MCP server for this workflow.

- If Codex reports that SubCortex needs authentication, direct the user to SubCortex's **Connect** action in the plugin UI. SubCortex opens in the browser for sign-in and Brain selection. Keep credentials in Codex's OAuth flow. Never ask for a key, token, tenant ID, or Brain ID.
- When setup returns or the user asks which Brain is connected, call `list_my_brains` and read the active Brain. Confirm **Connected to {Brain name}** using that result. If the call fails, report the failure and omit the confirmation.
- To switch, use `list_my_brains` to show names and their projects. Ask for a selection when the user has not specified a unique name. Pass only the matching ref to `switch_brain`. Skip the call when the requested Brain is already active.
- When a switch crosses a work or personal disclosure boundary, start from a fresh conversation before using the new Brain. Within the same scope, apply the instructions returned by the successful switch to subsequent work. Confirm the new Brain by name only after the switch succeeds.
