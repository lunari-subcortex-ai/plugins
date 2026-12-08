#!/usr/bin/env node
import {
  ENFORCEMENT_CONFIDENCE_THRESHOLD,
  GUIDANCE_CONFIDENCE_THRESHOLD,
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

// src/hooks/session-start.ts
async function main() {
  const input = await readInput();
  const config = await getConfig(input.session_id);
  if (!config) process.exit(0);
  const client = createClient(config);
  const projectSubject = `project:${config.projectId}`;
  const settledResults = await Promise.allSettled([
    client.assertions.query(projectSubject),
    client.agents.getInstructions(config.agentId),
    // Load personal brain if userId is configured — both identify() for structured
    // context AND raw assertion query for everything identify() might filter out
    config.userId ? client.users.identify({
      userId: config.userId,
      displayName: config.userName,
      agentId: config.agentId
    }) : Promise.resolve(null),
    config.userId ? client.assertions.query(`user:${config.userId}`) : Promise.resolve([])
  ]);
  const assertions = settledResults[0].status === "fulfilled" ? settledResults[0].value : [];
  const instructions = settledResults[1].status === "fulfilled" ? settledResults[1].value : null;
  const userContext = settledResults[2].status === "fulfilled" ? settledResults[2].value : null;
  const userAssertions = settledResults[3].status === "fulfilled" ? settledResults[3].value : [];
  const enforcement = assertions.filter(
    (a) => !a.isSuperseded && a.confidence >= ENFORCEMENT_CONFIDENCE_THRESHOLD
  );
  const guidance = assertions.filter(
    (a) => !a.isSuperseded && a.confidence >= GUIDANCE_CONFIDENCE_THRESHOLD && a.confidence < ENFORCEMENT_CONFIDENCE_THRESHOLD
  );
  const sections = [];
  if (instructions?.composedInstructions) {
    sections.push(
      `<subcortex-agent-identity>
${instructions.composedInstructions}
</subcortex-agent-identity>`
    );
  }
  if (userContext) {
    const userSections = [];
    if (config.userName) {
      userSections.push(`Developer: ${config.userName} (${config.userId})`);
    }
    if (userContext.isKnown === false) {
      userSections.push("First session with this user. No prior memories.");
    } else {
      if (userContext.memories && userContext.memories.length > 0) {
        const memLines = userContext.memories.map(
          (m) => `  - ${m.predicate}: ${typeof m.value === "string" ? m.value : JSON.stringify(m.value)} (c=${m.confidence})`
        );
        userSections.push(`Memories:
${memLines.join("\n")}`);
      }
      if (userContext.connectedPeople && userContext.connectedPeople.length > 0) {
        const relLines = userContext.connectedPeople.map(
          (r) => `  - ${r.name} (${r.relationship})`
        );
        userSections.push(`Relationships:
${relLines.join("\n")}`);
      }
      if (userContext.conflicts && userContext.conflicts.length > 0) {
        const conflictLines = userContext.conflicts.map(
          (c) => `  - ${c.hint}`
        );
        userSections.push(`Unresolved conflicts:
${conflictLines.join("\n")}`);
      }
      if (userContext.reminders && userContext.reminders.length > 0) {
        const reminderLines = userContext.reminders.map(
          (r) => `  - ${typeof r.value === "string" ? r.value : JSON.stringify(r.value)}`
        );
        userSections.push(`Reminders:
${reminderLines.join("\n")}`);
      }
    }
    const identifyIds = new Set(userContext?.memories?.map((m) => m.id) ?? []);
    const extraAssertions = userAssertions.filter(
      (a) => !a.isSuperseded && !identifyIds.has(a.id) && a.predicate !== "name"
    );
    if (extraAssertions.length > 0) {
      const extraLines = extraAssertions.map(
        (a) => `  - ${a.predicate}: ${typeof a.value === "string" ? a.value : JSON.stringify(a.value)} (c=${a.confidence})`
      );
      userSections.push(`Additional knowledge:
${extraLines.join("\n")}`);
    }
    if (userSections.length > 0) {
      sections.push(
        `<subcortex-user-context>
${userSections.join("\n\n")}
</subcortex-user-context>`
      );
    }
  }
  if (enforcement.length > 0) {
    sections.push(formatAssertionsXml(enforcement, "enforcement-rules"));
    sections.push(
      "<subcortex-notice>The enforcement-rules above are MANDATORY constraints validated by SubCortex. Tool calls that violate these rules will be automatically blocked. Do not attempt to bypass them.</subcortex-notice>"
    );
  }
  if (guidance.length > 0) {
    sections.push(formatAssertionsXml(guidance, "architectural-guidance"));
  }
  const isResume = input.source === "resume";
  if (isResume) {
    sections.push(
      "<subcortex-notice>This is a resumed session. SubCortex has loaded your project's cognitive state including decisions from prior sessions.</subcortex-notice>"
    );
  }
  if (sections.length === 0) {
    sections.push(
      "<subcortex-notice>SubCortex cognitive infrastructure is active. Decisions and patterns from this session will be tracked for cross-session continuity.</subcortex-notice>"
    );
  }
  const context = sections.join("\n\n");
  writeContext(context, "SessionStart");
}
main().catch((err) => {
  process.stderr.write(`[subcortex] SessionStart warning: ${err.message}`);
  process.exit(0);
});
//# sourceMappingURL=session-start.js.map