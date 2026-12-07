/**
 * Assertion utilities — formatting, filtering, enforcement classification.
 *
 * Assertions are classified into tiers:
 *   - ENFORCEMENT (confidence 1.0, no decay): Hard gates. PreToolUse blocks on violation.
 *   - GUIDANCE (confidence >= 0.7): Injected as strong recommendations in context.
 *   - CONTEXT (confidence < 0.7): Available for recall but not proactively injected.
 */

import type { Assertion } from '@subcortex-ai/sdk'

export const ENFORCEMENT_CONFIDENCE_THRESHOLD = 1.0
export const GUIDANCE_CONFIDENCE_THRESHOLD = 0.7

export type AssertionTier = 'enforcement' | 'guidance' | 'context'

export function classifyAssertion(assertion: Assertion): AssertionTier {
  if (assertion.confidence >= ENFORCEMENT_CONFIDENCE_THRESHOLD) {
    return 'enforcement'
  }
  if (assertion.confidence >= GUIDANCE_CONFIDENCE_THRESHOLD) {
    return 'guidance'
  }
  return 'context'
}

export function formatAssertionsXml(assertions: Assertion[], label: string): string {
  if (assertions.length === 0) return ''

  const lines = assertions.map((a) => {
    const tier = classifyAssertion(a)
    const attrs = [
      `id="${a.id}"`,
      `c="${a.confidence}"`,
      `tier="${tier}"`,
    ]
    if (a.predicate) attrs.push(`predicate="${a.predicate}"`)
    return `  <a ${attrs.join(' ')}>${formatValue(a.value)}</a>`
  })

  return `<subcortex-assertions context="${label}">\n${lines.join('\n')}\n</subcortex-assertions>`
}

export function formatDecisionTimeline(assertions: Assertion[]): string {
  if (assertions.length === 0) return 'No decisions recorded for this topic.'

  const sorted = [...assertions].sort((a, b) => {
    return (a.validFrom ?? '').localeCompare(b.validFrom ?? '')
  })

  const lines = sorted.map((a) => {
    const date = a.validFrom ?? 'unknown'
    const tier = classifyAssertion(a)
    const superseded = a.isSuperseded ? ' [SUPERSEDED]' : ''
    return `- [${date}] (${tier}, c=${a.confidence})${superseded}: ${formatValue(a.value)}`
  })

  return lines.join('\n')
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  return JSON.stringify(value)
}

/**
 * Extract file paths from tool input to match against file-scoped assertions.
 */
export function extractFilePaths(toolName: string, toolInput: Record<string, unknown>): string[] {
  switch (toolName) {
    case 'Edit':
    case 'Write':
    case 'Read':
      return toolInput.file_path ? [String(toolInput.file_path)] : []
    case 'Bash': {
      // Best-effort extraction of file paths from bash commands
      const cmd = String(toolInput.command ?? '')
      const matches = cmd.match(/(?:^|\s)((?:\/|\.\.?\/)[^\s;|&]+)/g)
      return matches?.map((m) => m.trim()) ?? []
    }
    default:
      return []
  }
}

/**
 * Detect intent signals from a user prompt for targeted assertion loading.
 */
export function detectIntentSignals(prompt: string): string[] {
  const signals: string[] = []
  const lower = prompt.toLowerCase()

  const intentMap: Record<string, string[]> = {
    'schema': ['schema', 'prisma', 'migration', 'model', 'database', 'db'],
    'api': ['api', 'route', 'endpoint', 'handler', 'rest'],
    'auth': ['auth', 'permission', 'rbac', 'role', 'security', 'middleware'],
    'ui': ['component', 'page', 'layout', 'ui', 'frontend', 'react'],
    'test': ['test', 'spec', 'e2e', 'playwright', 'jest', 'coverage'],
    'style': ['style', 'css', 'tailwind', 'theme', 'design'],
    'deploy': ['deploy', 'docker', 'ci', 'cd', 'pipeline', 'build'],
    'refactor': ['refactor', 'cleanup', 'reorganize', 'rename', 'move'],
    'architecture': ['architecture', 'pattern', 'convention', 'structure'],
  }

  for (const [signal, keywords] of Object.entries(intentMap)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      signals.push(signal)
    }
  }

  return signals.length > 0 ? signals : ['general']
}
