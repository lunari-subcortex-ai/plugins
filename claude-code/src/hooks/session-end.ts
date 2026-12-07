/**
 * Stop Hook — The consolidator.
 *
 * Fires when Claude finishes responding.
 * Reads the session transcript and extracts significant decisions,
 * architectural choices, and unresolved questions. Stores them as
 * temporally-ordered assertions in SubCortex.
 *
 * This is what powers cross-session queries like:
 *   "What decisions did we make about RBAC last month?"
 *   "Why did we reject row-level security?"
 *   "What's still unresolved from the auth refactor?"
 *
 * The consolidation happens through the Thalamus intake pipeline,
 * which handles deduplication, conflict detection, and reinforcement
 * of existing assertions.
 */

import { readFile } from 'node:fs/promises'
import { createClient, getConfig } from '../lib/client.js'
import { readInput } from '../lib/hook-io.js'
import type { CandidateAssertion } from '@subcortex-ai/sdk'

interface TranscriptEntry {
  role: string
  content: string | Array<{ type: string; text?: string; tool_use_id?: string; content?: string }>
  timestamp?: string
}

async function main() {
  const input = await readInput()
  // Signed in, and carrying a brain in this session; otherwise there is no brain to act for.
  const config = await getConfig(input.session_id)
  if (!config) process.exit(0)
  const client = createClient(config)

  // Read the session transcript
  const transcriptPath = input.transcript_path
  if (!transcriptPath) {
    process.exit(0)
    return
  }

  let transcriptRaw: string
  try {
    transcriptRaw = await readFile(transcriptPath, 'utf-8')
  } catch {
    // Transcript not readable — nothing to consolidate
    process.exit(0)
    return
  }

  // Parse JSONL transcript
  const entries: TranscriptEntry[] = transcriptRaw
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try { return JSON.parse(line) } catch { return null }
    })
    .filter((entry): entry is TranscriptEntry => entry !== null)

  // Extract the assistant's responses for decision mining
  const assistantMessages = entries
    .filter((e) => e.role === 'assistant')
    .map((e) => {
      if (typeof e.content === 'string') return e.content
      if (Array.isArray(e.content)) {
        return e.content
          .filter((block) => block.type === 'text' && block.text)
          .map((block) => block.text!)
          .join('\n')
      }
      return ''
    })
    .filter((msg) => msg.length > 0)

  if (assistantMessages.length === 0) {
    process.exit(0)
    return
  }

  // Extract user prompts for context
  const userMessages = entries
    .filter((e) => e.role === 'user')
    .map((e) => {
      if (typeof e.content === 'string') return e.content
      if (Array.isArray(e.content)) {
        return e.content
          .filter((block) => block.type === 'text' && block.text)
          .map((block) => block.text!)
          .join('\n')
      }
      return ''
    })
    .filter((msg) => msg.length > 0)

  // Extract candidate assertions from the session
  const candidates = extractCandidates(
    userMessages,
    assistantMessages,
    input.session_id,
    config.projectId
  )

  if (candidates.length === 0) {
    process.exit(0)
    return
  }

  // Submit to Thalamus for conflict detection and deduplication
  await client.intake.submit({
    correlationId: `${input.session_id}-stop-${Date.now()}`,
    agentId: config.agentId,
    candidates,
    context: {
      sessionId: input.session_id,
      topic: 'session-consolidation',
    },
  }).catch(() => {
    // Non-fatal
  })

  process.exit(0)
}

function extractCandidates(
  userMessages: string[],
  assistantMessages: string[],
  _sessionId: string,
  projectId: string
): CandidateAssertion[] {
  const candidates: CandidateAssertion[] = []
  const fullConversation = assistantMessages.join('\n\n')
  const timestamp = new Date().toISOString()

  // Detect files that were discussed/modified
  const fileRefs = new Set<string>()
  const filePattern = /(?:\/[\w\-.]+)+\.[\w]+/g
  for (const msg of [...userMessages, ...assistantMessages]) {
    const matches = msg.match(filePattern) ?? []
    matches.forEach((m) => fileRefs.add(m))
  }

  // Create a session summary assertion
  if (fullConversation.length > 100) {
    const topicSummary = extractTopicSummary(userMessages)
    if (topicSummary) {
      candidates.push({
        subject: `project:${projectId}`,
        predicate: 'session_summary',
        value: topicSummary,
        sourceConfidence: 0.6,
        provenance: 'agent',
        validFrom: timestamp,
      })
    }
  }

  // Detect decision-like patterns in assistant responses
  const decisionPatterns = [
    /(?:I'll|I will|let's|we should|we'll|going to)\s+(.{20,150})/gi,
    /(?:decided|choosing|selected|went with|opting for)\s+(.{20,150})/gi,
    /(?:instead of|rather than|rejected|ruled out)\s+(.{20,100})/gi,
  ]

  for (const msg of assistantMessages) {
    for (const pattern of decisionPatterns) {
      const matches = msg.matchAll(pattern)
      for (const match of matches) {
        const decision = match[1].trim().replace(/[.!,;]+$/, '')
        if (decision.length > 20 && decision.length < 200) {
          candidates.push({
            subject: `project:${projectId}`,
            predicate: 'decision',
            value: decision,
            sourceConfidence: 0.5,
            provenance: 'agent',
            validFrom: timestamp,
          })
        }
      }
    }
  }

  // Limit to avoid overwhelming the intake pipeline
  return candidates.slice(0, 10)
}

function extractTopicSummary(userMessages: string[]): string | null {
  if (userMessages.length === 0) return null

  // Use the first user message as the primary topic indicator
  const firstPrompt = userMessages[0]
  const truncated = firstPrompt.length > 200
    ? firstPrompt.slice(0, 200) + '...'
    : firstPrompt

  const topicCount = userMessages.length
  return `Session with ${topicCount} prompt(s). Primary topic: ${truncated}`
}

main().catch((err) => {
  process.stderr.write(`[subcortex] Stop warning: ${err.message}`)
  process.exit(0)
})
