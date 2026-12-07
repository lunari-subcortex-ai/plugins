/**
 * SessionStart Hook — The brain wakes up.
 *
 * Fires when a Claude Code session begins or resumes.
 * Loads the project's cognitive state from SubCortex and injects it as context
 * so Claude starts every session with full architectural awareness.
 *
 * What it loads:
 *   - Agent instructions (personality, domain rules, memory guidance)
 *   - Enforcement assertions (hard constraints, confidence 1.0)
 *   - Active guidance assertions (architectural decisions, conventions)
 *   - Unresolved decisions (flagged for developer awareness)
 *   - Recent decision trail (last 7 days of significant decisions)
 */

import { createClient, getConfig } from '../lib/client.js'
import { readInput, writeContext } from '../lib/hook-io.js'
import {
  formatAssertionsXml,
  ENFORCEMENT_CONFIDENCE_THRESHOLD,
  GUIDANCE_CONFIDENCE_THRESHOLD,
} from '../lib/assertions.js'
import type { Assertion } from '@subcortex-ai/sdk'

async function main() {
  const input = await readInput()
  // Signed in, and carrying a brain in this session; otherwise there is no brain to act for.
  const config = await getConfig(input.session_id)
  if (!config) process.exit(0)
  const client = createClient(config)

  // Load project cognitive state + user identity in parallel
  const projectSubject = `project:${config.projectId}`

  const settledResults = await Promise.allSettled([
    client.assertions.query(projectSubject),
    client.agents.getInstructions(config.agentId),
    // Load personal brain if userId is configured — both identify() for structured
    // context AND raw assertion query for everything identify() might filter out
    config.userId
      ? client.users.identify({
          userId: config.userId,
          displayName: config.userName,
          agentId: config.agentId,
        })
      : Promise.resolve(null),
    config.userId
      ? client.assertions.query(`user:${config.userId}`)
      : Promise.resolve([] as Assertion[]),
  ])

  const assertions: Assertion[] =
    settledResults[0].status === 'fulfilled' ? settledResults[0].value : []

  const instructions =
    settledResults[1].status === 'fulfilled' ? settledResults[1].value : null

  const userContext =
    settledResults[2].status === 'fulfilled' ? settledResults[2].value : null

  const userAssertions: Assertion[] =
    settledResults[3].status === 'fulfilled' ? (settledResults[3].value as Assertion[]) : []

  // Classify assertions by tier
  const enforcement = assertions.filter(
    (a) => !a.isSuperseded && a.confidence >= ENFORCEMENT_CONFIDENCE_THRESHOLD
  )
  const guidance = assertions.filter(
    (a) =>
      !a.isSuperseded &&
      a.confidence >= GUIDANCE_CONFIDENCE_THRESHOLD &&
      a.confidence < ENFORCEMENT_CONFIDENCE_THRESHOLD
  )

  // Build context injection
  const sections: string[] = []

  // Agent identity (if configured)
  if (instructions?.composedInstructions) {
    sections.push(
      `<subcortex-agent-identity>\n${instructions.composedInstructions}\n</subcortex-agent-identity>`
    )
  }

  // Personal brain — user memories, relationships, signals
  if (userContext) {
    const userSections: string[] = []

    if (config.userName) {
      userSections.push(`Developer: ${config.userName} (${config.userId})`)
    }

    if (userContext.isKnown === false) {
      userSections.push('First session with this user. No prior memories.')
    } else {
      // Memories
      if (userContext.memories && userContext.memories.length > 0) {
        const memLines = userContext.memories.map(
          (m) => `  - ${m.predicate}: ${typeof m.value === 'string' ? m.value : JSON.stringify(m.value)} (c=${m.confidence})`
        )
        userSections.push(`Memories:\n${memLines.join('\n')}`)
      }

      // Connected people
      if (userContext.connectedPeople && userContext.connectedPeople.length > 0) {
        const relLines = userContext.connectedPeople.map(
          (r) => `  - ${r.name} (${r.relationship})`
        )
        userSections.push(`Relationships:\n${relLines.join('\n')}`)
      }

      // Unresolved conflicts
      if (userContext.conflicts && userContext.conflicts.length > 0) {
        const conflictLines = userContext.conflicts.map(
          (c) => `  - ${c.hint}`
        )
        userSections.push(`Unresolved conflicts:\n${conflictLines.join('\n')}`)
      }

      // Reminders
      if (userContext.reminders && userContext.reminders.length > 0) {
        const reminderLines = userContext.reminders.map(
          (r) => `  - ${typeof r.value === 'string' ? r.value : JSON.stringify(r.value)}`
        )
        userSections.push(`Reminders:\n${reminderLines.join('\n')}`)
      }
    }

    // Supplement with raw assertions that identify() may have filtered out
    const identifyIds = new Set(userContext?.memories?.map((m) => m.id) ?? [])
    const extraAssertions = userAssertions.filter(
      (a) => !a.isSuperseded && !identifyIds.has(a.id) && a.predicate !== 'name'
    )
    if (extraAssertions.length > 0) {
      const extraLines = extraAssertions.map(
        (a) => `  - ${a.predicate}: ${typeof a.value === 'string' ? a.value : JSON.stringify(a.value)} (c=${a.confidence})`
      )
      userSections.push(`Additional knowledge:\n${extraLines.join('\n')}`)
    }

    if (userSections.length > 0) {
      sections.push(
        `<subcortex-user-context>\n${userSections.join('\n\n')}\n</subcortex-user-context>`
      )
    }
  }

  // Enforcement rules — these are non-negotiable
  if (enforcement.length > 0) {
    sections.push(formatAssertionsXml(enforcement, 'enforcement-rules'))
    sections.push(
      '<subcortex-notice>The enforcement-rules above are MANDATORY constraints validated by SubCortex. ' +
      'Tool calls that violate these rules will be automatically blocked. Do not attempt to bypass them.</subcortex-notice>'
    )
  }

  // Architectural guidance — strong recommendations
  if (guidance.length > 0) {
    sections.push(formatAssertionsXml(guidance, 'architectural-guidance'))
  }

  // Session metadata
  const isResume = input.source === 'resume'
  if (isResume) {
    sections.push(
      '<subcortex-notice>This is a resumed session. SubCortex has loaded your project\'s cognitive state ' +
      'including decisions from prior sessions.</subcortex-notice>'
    )
  }

  if (sections.length === 0) {
    sections.push(
      '<subcortex-notice>SubCortex cognitive infrastructure is active. ' +
      'Decisions and patterns from this session will be tracked for cross-session continuity.</subcortex-notice>'
    )
  }

  const context = sections.join('\n\n')
  writeContext(context, 'SessionStart')
}

main().catch((err) => {
  // Non-fatal: if SubCortex is unreachable, don't block the session
  process.stderr.write(`[subcortex] SessionStart warning: ${err.message}`)
  process.exit(0)
})
