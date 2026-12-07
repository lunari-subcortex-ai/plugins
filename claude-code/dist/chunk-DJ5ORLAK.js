#!/usr/bin/env node

// src/lib/assertions.ts
var ENFORCEMENT_CONFIDENCE_THRESHOLD = 1;
var GUIDANCE_CONFIDENCE_THRESHOLD = 0.7;
function classifyAssertion(assertion) {
  if (assertion.confidence >= ENFORCEMENT_CONFIDENCE_THRESHOLD) {
    return "enforcement";
  }
  if (assertion.confidence >= GUIDANCE_CONFIDENCE_THRESHOLD) {
    return "guidance";
  }
  return "context";
}
function formatAssertionsXml(assertions, label) {
  if (assertions.length === 0) return "";
  const lines = assertions.map((a) => {
    const tier = classifyAssertion(a);
    const attrs = [
      `id="${a.id}"`,
      `c="${a.confidence}"`,
      `tier="${tier}"`
    ];
    if (a.predicate) attrs.push(`predicate="${a.predicate}"`);
    return `  <a ${attrs.join(" ")}>${formatValue(a.value)}</a>`;
  });
  return `<subcortex-assertions context="${label}">
${lines.join("\n")}
</subcortex-assertions>`;
}
function formatValue(value) {
  if (typeof value === "string") return value;
  if (value === null || value === void 0) return "";
  return JSON.stringify(value);
}
function extractFilePaths(toolName, toolInput) {
  switch (toolName) {
    case "Edit":
    case "Write":
    case "Read":
      return toolInput.file_path ? [String(toolInput.file_path)] : [];
    case "Bash": {
      const cmd = String(toolInput.command ?? "");
      const matches = cmd.match(/(?:^|\s)((?:\/|\.\.?\/)[^\s;|&]+)/g);
      return matches?.map((m) => m.trim()) ?? [];
    }
    default:
      return [];
  }
}
function detectIntentSignals(prompt) {
  const signals = [];
  const lower = prompt.toLowerCase();
  const intentMap = {
    "schema": ["schema", "prisma", "migration", "model", "database", "db"],
    "api": ["api", "route", "endpoint", "handler", "rest"],
    "auth": ["auth", "permission", "rbac", "role", "security", "middleware"],
    "ui": ["component", "page", "layout", "ui", "frontend", "react"],
    "test": ["test", "spec", "e2e", "playwright", "jest", "coverage"],
    "style": ["style", "css", "tailwind", "theme", "design"],
    "deploy": ["deploy", "docker", "ci", "cd", "pipeline", "build"],
    "refactor": ["refactor", "cleanup", "reorganize", "rename", "move"],
    "architecture": ["architecture", "pattern", "convention", "structure"]
  };
  for (const [signal, keywords] of Object.entries(intentMap)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      signals.push(signal);
    }
  }
  return signals.length > 0 ? signals : ["general"];
}

export {
  ENFORCEMENT_CONFIDENCE_THRESHOLD,
  GUIDANCE_CONFIDENCE_THRESHOLD,
  formatAssertionsXml,
  extractFilePaths,
  detectIntentSignals
};
//# sourceMappingURL=chunk-DJ5ORLAK.js.map