/**
 * PostToolUse Hook — The learner.
 *
 * Fires AFTER Claude successfully executes Edit or Write tool calls.
 * Extracts what was changed and stores it as assertions in SubCortex
 * for cross-session continuity.
 *
 * What it captures:
 *   - File modification events (what file, what changed)
 *   - Pattern application signals (submitted to Thalamus for classification)
 *   - Implicit architectural decisions (routed through intake for conflict detection)
 */

import { createClient, getConfig } from '../lib/client.js'
import { readInput } from '../lib/hook-io.js'

async function main() {
  const input = await readInput()
  const toolName = input.tool_name ?? ''
  const toolInput = input.tool_input ?? {}

  // Signed in, and carrying a brain in this session; otherwise there is no brain to act for.
  const config = await getConfig(input.session_id)
  if (!config) process.exit(0)
  const client = createClient(config)

  const filePath = String(toolInput.file_path ?? '')
  if (!filePath) {
    process.exit(0)
    return
  }

  const sessionId = input.session_id

  // Determine the nature of the change
  const changeDescription = describeChange(toolName, toolInput)

  // Submit to Thalamus intake pipeline for classification and conflict detection
  // This is where SubCortex determines:
  //   - Is this a new pattern or a reinforcement of an existing one?
  //   - Does this contradict an existing assertion?
  //   - Should this be elevated to a decision record?
  await client.intake.submit({
    correlationId: `${sessionId}-${Date.now()}`,
    agentId: config.agentId,
    candidates: [
      {
        subject: `file:${filePath}`,
        predicate: 'modified',
        value: changeDescription,
        sourceConfidence: 0.6,
        provenance: 'agent',
        validFrom: new Date().toISOString(),
      },
    ],
    context: {
      sessionId,
      topic: toolName,
    },
  }).catch(() => {
    // Non-fatal: intake failure shouldn't disrupt the developer
  })

  process.exit(0)
}

function describeChange(
  toolName: string,
  toolInput: Record<string, unknown>
): string {
  const filePath = String(toolInput.file_path ?? '')

  if (toolName === 'Write') {
    const content = String(toolInput.content ?? '')
    const lineCount = content.split('\n').length
    return `Created/overwrote ${filePath} (${lineCount} lines)`
  }

  if (toolName === 'Edit') {
    const oldStr = String(toolInput.old_string ?? '')
    const newStr = String(toolInput.new_string ?? '')
    const replaceAll = toolInput.replace_all === true
    return `Edited ${filePath}: replaced ${replaceAll ? 'all occurrences of' : ''}"${truncate(oldStr, 80)}" with "${truncate(newStr, 80)}"`
  }

  return `${toolName} on ${filePath}`
}

function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str
  return str.slice(0, maxLen - 3) + '...'
}

main().catch((err) => {
  process.stderr.write(`[subcortex] PostToolUse warning: ${err.message}`)
  process.exit(0)
})
