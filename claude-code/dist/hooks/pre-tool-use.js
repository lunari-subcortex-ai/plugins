#!/usr/bin/env node
import {
  extractFilePaths
} from "../chunk-DJ5ORLAK.js";
import {
  createClient,
  getConfig
} from "../chunk-KRFXVXJW.js";
import {
  allowAction,
  blockAction,
  readInput
} from "../chunk-PIVIVVZ3.js";
import "../chunk-QPPPMGU4.js";
import "../chunk-33CQWYBT.js";
import "../chunk-MWRYHDWG.js";

// src/hooks/pre-tool-use.ts
async function main() {
  const input = await readInput();
  const toolName = input.tool_name ?? "";
  const toolInput = input.tool_input ?? {};
  if (toolName !== "Edit" && toolName !== "Write" && toolName !== "Bash") {
    allowAction();
    return;
  }
  const config = await getConfig(input.session_id);
  if (!config) process.exit(0);
  const client = createClient(config);
  const filePaths = extractFilePaths(toolName, toolInput);
  const primaryFile = filePaths[0] ?? "";
  const intents = detectIntentFromFiles(filePaths);
  const queries = [
    // Project-wide rules
    client.rules.forSubject(`project:${config.projectId}`, { severity: "block" }).catch(() => []),
    // File-specific rules
    ...filePaths.map(
      (fp) => client.rules.forSubject(`file:${fp}`, { severity: "block" }).catch(() => [])
    ),
    // Intent-scoped rules
    ...intents.map(
      (intent) => client.rules.forIntent(intent, { severity: "block" }).catch(() => [])
    )
  ];
  const results = await Promise.all(queries);
  const allRules = dedup(results.flat());
  if (allRules.length === 0) {
    allowAction();
    return;
  }
  const applicableRules = allRules.filter((rule) => {
    if (!rule.value.fileScope) return true;
    try {
      return new RegExp(rule.value.fileScope).test(primaryFile);
    } catch {
      return false;
    }
  });
  if (applicableRules.length === 0) {
    allowAction();
    return;
  }
  const violations = evaluate(applicableRules, toolName, toolInput);
  if (violations.length === 0) {
    allowAction();
    return;
  }
  blockAction(formatFeedback(violations));
}
function evaluate(rules, toolName, toolInput) {
  if (toolName !== "Edit" && toolName !== "Write") return [];
  const content = String(toolInput.new_string ?? toolInput.content ?? "");
  const filePath = String(toolInput.file_path ?? "");
  const violations = [];
  for (const rule of rules) {
    switch (rule.type) {
      case "banned_pattern": {
        if (!rule.value.pattern) break;
        try {
          if (new RegExp(rule.value.pattern, "gi").test(content)) {
            violations.push({
              rule,
              reason: `Banned pattern detected: ${rule.value.description}`
            });
          }
        } catch {
        }
        break;
      }
      case "required_pattern": {
        if (!rule.value.pattern) break;
        if (rule.value.fileScope) {
          try {
            if (!new RegExp(rule.value.fileScope).test(filePath)) break;
          } catch {
            break;
          }
        }
        try {
          if (!new RegExp(rule.value.pattern, "gi").test(content)) {
            violations.push({
              rule,
              reason: `Required pattern missing: ${rule.value.description}`
            });
          }
        } catch {
        }
        break;
      }
      case "file_constraint": {
        violations.push({
          rule,
          reason: `File constraint: ${rule.value.description}`
        });
        break;
      }
      case "requires_propagation": {
        break;
      }
    }
  }
  return violations;
}
function formatFeedback(violations) {
  const lines = [
    "[SubCortex Enforcement] The proposed action violates the following rules:",
    ""
  ];
  for (const v of violations) {
    lines.push(`  - ${v.reason}`);
    lines.push(`    Rule: ${v.rule.subject} \u2192 ${v.rule.type} (${v.rule.predicate})`);
    lines.push(`    ID: ${v.rule.id}`);
    lines.push("");
  }
  lines.push("Adjust your approach to comply with these rules and try again.");
  return lines.join("\n");
}
function dedup(rules) {
  const seen = /* @__PURE__ */ new Set();
  return rules.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}
function detectIntentFromFiles(filePaths) {
  const intents = /* @__PURE__ */ new Set();
  for (const fp of filePaths) {
    const lower = fp.toLowerCase();
    if (lower.includes("/api/") || lower.includes("route.ts")) intents.add("api");
    if (lower.includes("prisma") || lower.includes("schema") || lower.includes("migration")) intents.add("schema");
    if (lower.includes("auth") || lower.includes("permission") || lower.includes("rbac")) intents.add("auth");
    if (lower.includes("component") || lower.includes("page") || lower.includes(".tsx")) intents.add("ui");
    if (lower.includes("test") || lower.includes("spec") || lower.includes(".test.")) intents.add("test");
    if (lower.includes("style") || lower.includes(".css") || lower.includes("tailwind")) intents.add("style");
  }
  return [...intents];
}
main().catch((err) => {
  process.stderr.write(`[subcortex] PreToolUse warning: ${err.message}`);
  process.exit(0);
});
//# sourceMappingURL=pre-tool-use.js.map