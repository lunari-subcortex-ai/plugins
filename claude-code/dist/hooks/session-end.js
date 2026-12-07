#!/usr/bin/env node
import {
  createClient,
  getConfig
} from "../chunk-KRFXVXJW.js";
import {
  readInput
} from "../chunk-PIVIVVZ3.js";
import "../chunk-QPPPMGU4.js";
import "../chunk-33CQWYBT.js";
import "../chunk-MWRYHDWG.js";

// src/hooks/session-end.ts
import { readFile } from "fs/promises";
async function main() {
  const input = await readInput();
  const config = await getConfig(input.session_id);
  if (!config) process.exit(0);
  const client = createClient(config);
  const transcriptPath = input.transcript_path;
  if (!transcriptPath) {
    process.exit(0);
    return;
  }
  let transcriptRaw;
  try {
    transcriptRaw = await readFile(transcriptPath, "utf-8");
  } catch {
    process.exit(0);
    return;
  }
  const entries = transcriptRaw.split("\n").filter((line) => line.trim()).map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  }).filter((entry) => entry !== null);
  const assistantMessages = entries.filter((e) => e.role === "assistant").map((e) => {
    if (typeof e.content === "string") return e.content;
    if (Array.isArray(e.content)) {
      return e.content.filter((block) => block.type === "text" && block.text).map((block) => block.text).join("\n");
    }
    return "";
  }).filter((msg) => msg.length > 0);
  if (assistantMessages.length === 0) {
    process.exit(0);
    return;
  }
  const userMessages = entries.filter((e) => e.role === "user").map((e) => {
    if (typeof e.content === "string") return e.content;
    if (Array.isArray(e.content)) {
      return e.content.filter((block) => block.type === "text" && block.text).map((block) => block.text).join("\n");
    }
    return "";
  }).filter((msg) => msg.length > 0);
  const candidates = extractCandidates(
    userMessages,
    assistantMessages,
    input.session_id,
    config.projectId
  );
  if (candidates.length === 0) {
    process.exit(0);
    return;
  }
  await client.intake.submit({
    correlationId: `${input.session_id}-stop-${Date.now()}`,
    agentId: config.agentId,
    candidates,
    context: {
      sessionId: input.session_id,
      topic: "session-consolidation"
    }
  }).catch(() => {
  });
  process.exit(0);
}
function extractCandidates(userMessages, assistantMessages, _sessionId, projectId) {
  const candidates = [];
  const fullConversation = assistantMessages.join("\n\n");
  const timestamp = (/* @__PURE__ */ new Date()).toISOString();
  const fileRefs = /* @__PURE__ */ new Set();
  const filePattern = /(?:\/[\w\-.]+)+\.[\w]+/g;
  for (const msg of [...userMessages, ...assistantMessages]) {
    const matches = msg.match(filePattern) ?? [];
    matches.forEach((m) => fileRefs.add(m));
  }
  if (fullConversation.length > 100) {
    const topicSummary = extractTopicSummary(userMessages);
    if (topicSummary) {
      candidates.push({
        subject: `project:${projectId}`,
        predicate: "session_summary",
        value: topicSummary,
        sourceConfidence: 0.6,
        provenance: "agent",
        validFrom: timestamp
      });
    }
  }
  const decisionPatterns = [
    /(?:I'll|I will|let's|we should|we'll|going to)\s+(.{20,150})/gi,
    /(?:decided|choosing|selected|went with|opting for)\s+(.{20,150})/gi,
    /(?:instead of|rather than|rejected|ruled out)\s+(.{20,100})/gi
  ];
  for (const msg of assistantMessages) {
    for (const pattern of decisionPatterns) {
      const matches = msg.matchAll(pattern);
      for (const match of matches) {
        const decision = match[1].trim().replace(/[.!,;]+$/, "");
        if (decision.length > 20 && decision.length < 200) {
          candidates.push({
            subject: `project:${projectId}`,
            predicate: "decision",
            value: decision,
            sourceConfidence: 0.5,
            provenance: "agent",
            validFrom: timestamp
          });
        }
      }
    }
  }
  return candidates.slice(0, 10);
}
function extractTopicSummary(userMessages) {
  if (userMessages.length === 0) return null;
  const firstPrompt = userMessages[0];
  const truncated = firstPrompt.length > 200 ? firstPrompt.slice(0, 200) + "..." : firstPrompt;
  const topicCount = userMessages.length;
  return `Session with ${topicCount} prompt(s). Primary topic: ${truncated}`;
}
main().catch((err) => {
  process.stderr.write(`[subcortex] Stop warning: ${err.message}`);
  process.exit(0);
});
//# sourceMappingURL=session-end.js.map