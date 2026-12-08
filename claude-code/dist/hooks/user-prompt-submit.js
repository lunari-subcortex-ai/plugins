#!/usr/bin/env node
import {
  detectIntentSignals,
  formatAssertionsXml
} from "../chunk-DJ5ORLAK.js";
import {
  createClient,
  getConfig
} from "../chunk-EE3M7K5K.js";
import {
  readInput,
  writeContext
} from "../chunk-PIVIVVZ3.js";
import "../chunk-QPPPMGU4.js";
import "../chunk-6VMTM3IY.js";
import "../chunk-ZJQEHJBA.js";

// src/hooks/user-prompt-submit.ts
async function main() {
  const input = await readInput();
  const prompt = input.prompt ?? "";
  if (!prompt.trim()) {
    process.exit(0);
    return;
  }
  const config = await getConfig(input.session_id);
  if (!config) process.exit(0);
  const client = createClient(config);
  const intents = detectIntentSignals(prompt);
  const intentSubjects = intents.map((intent) => `intent:${intent}`);
  const queries = intentSubjects.map(
    (subject) => client.assertions.query(subject).catch(() => [])
  );
  const filePathMatches = prompt.match(/(?:\/|\.\.?\/)[^\s,;)]+/g) ?? [];
  const fileQueries = filePathMatches.slice(0, 3).map(
    (path) => client.assertions.query(`file:${path}`).catch(() => [])
  );
  const results = await Promise.all([...queries, ...fileQueries]);
  const allAssertions = results.flat().filter((a) => !a.isSuperseded);
  const seen = /* @__PURE__ */ new Set();
  const unique = allAssertions.filter((a) => {
    if (seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
  if (unique.length === 0) {
    process.exit(0);
    return;
  }
  const context = formatAssertionsXml(unique, `intent:${intents.join(",")}`);
  writeContext(context, "UserPromptSubmit");
}
main().catch((err) => {
  process.stderr.write(`[subcortex] UserPromptSubmit warning: ${err.message}`);
  process.exit(0);
});
//# sourceMappingURL=user-prompt-submit.js.map