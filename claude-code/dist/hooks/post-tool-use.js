#!/usr/bin/env node
import {
  createClient,
  getConfig
} from "../chunk-TEZQELV4.js";
import {
  readInput
} from "../chunk-PIVIVVZ3.js";
import "../chunk-ZYL2EGLG.js";
import "../chunk-6VMTM3IY.js";
import "../chunk-ZJQEHJBA.js";

// src/hooks/post-tool-use.ts
async function main() {
  const input = await readInput();
  const toolName = input.tool_name ?? "";
  const toolInput = input.tool_input ?? {};
  const config = await getConfig(input.session_id);
  if (!config) process.exit(0);
  const client = createClient(config);
  const filePath = String(toolInput.file_path ?? "");
  if (!filePath) {
    process.exit(0);
    return;
  }
  const sessionId = input.session_id;
  const changeDescription = describeChange(toolName, toolInput);
  await client.intake.submit({
    correlationId: `${sessionId}-${Date.now()}`,
    agentId: config.agentId,
    candidates: [
      {
        subject: `file:${filePath}`,
        predicate: "modified",
        value: changeDescription,
        sourceConfidence: 0.6,
        provenance: "agent",
        validFrom: (/* @__PURE__ */ new Date()).toISOString()
      }
    ],
    context: {
      sessionId,
      topic: toolName
    }
  }).catch(() => {
  });
  process.exit(0);
}
function describeChange(toolName, toolInput) {
  const filePath = String(toolInput.file_path ?? "");
  if (toolName === "Write") {
    const content = String(toolInput.content ?? "");
    const lineCount = content.split("\n").length;
    return `Created/overwrote ${filePath} (${lineCount} lines)`;
  }
  if (toolName === "Edit") {
    const oldStr = String(toolInput.old_string ?? "");
    const newStr = String(toolInput.new_string ?? "");
    const replaceAll = toolInput.replace_all === true;
    return `Edited ${filePath}: replaced ${replaceAll ? "all occurrences of" : ""}"${truncate(oldStr, 80)}" with "${truncate(newStr, 80)}"`;
  }
  return `${toolName} on ${filePath}`;
}
function truncate(str, maxLen) {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 3) + "...";
}
main().catch((err) => {
  process.stderr.write(`[subcortex] PostToolUse warning: ${err.message}`);
  process.exit(0);
});
//# sourceMappingURL=post-tool-use.js.map