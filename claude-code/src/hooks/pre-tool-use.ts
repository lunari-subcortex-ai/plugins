/**
 * PreToolUse Hook — The gate.
 *
 * Fires BEFORE Claude executes Edit, Write, or Bash tool calls.
 * Uses the SubCortex rules namespace to query typed enforcement rules
 * and validate proposed changes against them.
 *
 * If a rule with severity "block" is violated:
 *   - Exit code 2 blocks the tool call
 *   - Stderr tells Claude exactly what was violated and why
 *   - Claude retries with the constraint understood
 *   - The developer never sees the bad output
 */

import { createClient, getConfig } from '../lib/client.js'
import { readInput, blockAction, allowAction } from '../lib/hook-io.js'
import { extractFilePaths } from '../lib/assertions.js'
import type { Rule } from '@subcortex-ai/sdk'

async function main() {
  const input = await readInput()
  const toolName = input.tool_name ?? ''
  const toolInput = input.tool_input ?? {}

  if (toolName !== 'Edit' && toolName !== 'Write' && toolName !== 'Bash') {
    allowAction()
    return
  }

  // Signed in, and carrying a brain in this session; otherwise there is no brain to act for.
  const config = await getConfig(input.session_id)
  if (!config) process.exit(0)
  const client = createClient(config)

  // Extract file paths from the tool call
  const filePaths = extractFilePaths(toolName, toolInput)
  const primaryFile = filePaths[0] ?? ''

  // Query rules that apply to this file — the rules namespace handles
  // subject resolution, fileScope matching, and severity filtering.
  // We query multiple scopes in parallel and deduplicate.
  const intents = detectIntentFromFiles(filePaths)

  const queries = [
    // Project-wide rules
    client.rules.forSubject(`project:${config.projectId}`, { severity: 'block' }).catch(() => []),
    // File-specific rules
    ...filePaths.map((fp) =>
      client.rules.forSubject(`file:${fp}`, { severity: 'block' }).catch(() => [])
    ),
    // Intent-scoped rules
    ...intents.map((intent) =>
      client.rules.forIntent(intent, { severity: 'block' }).catch(() => [])
    ),
  ]

  const results = await Promise.all(queries)
  const allRules = dedup(results.flat())

  if (allRules.length === 0) {
    allowAction()
    return
  }

  // Filter to rules whose fileScope matches the current file
  const applicableRules = allRules.filter((rule) => {
    if (!rule.value.fileScope) return true // project-wide, always applies
    try {
      return new RegExp(rule.value.fileScope).test(primaryFile)
    } catch {
      return false
    }
  })

  if (applicableRules.length === 0) {
    allowAction()
    return
  }

  // Evaluate each rule against the proposed content
  const violations = evaluate(applicableRules, toolName, toolInput)

  if (violations.length === 0) {
    allowAction()
    return
  }

  blockAction(formatFeedback(violations))
}

// ─── Evaluation ─────────────────────────────────────

interface Violation {
  rule: Rule
  reason: string
}

function evaluate(
  rules: Rule[],
  toolName: string,
  toolInput: Record<string, unknown>
): Violation[] {
  if (toolName !== 'Edit' && toolName !== 'Write') return []

  const content = String(toolInput.new_string ?? toolInput.content ?? '')
  const filePath = String(toolInput.file_path ?? '')
  const violations: Violation[] = []

  for (const rule of rules) {
    switch (rule.type) {
      case 'banned_pattern': {
        if (!rule.value.pattern) break
        try {
          if (new RegExp(rule.value.pattern, 'gi').test(content)) {
            violations.push({
              rule,
              reason: `Banned pattern detected: ${rule.value.description}`,
            })
          }
        } catch { /* invalid regex */ }
        break
      }

      case 'required_pattern': {
        if (!rule.value.pattern) break
        // Only check if the file matches the fileScope
        if (rule.value.fileScope) {
          try {
            if (!new RegExp(rule.value.fileScope).test(filePath)) break
          } catch { break }
        }
        try {
          if (!new RegExp(rule.value.pattern, 'gi').test(content)) {
            violations.push({
              rule,
              reason: `Required pattern missing: ${rule.value.description}`,
            })
          }
        } catch { /* invalid regex */ }
        break
      }

      case 'file_constraint': {
        violations.push({
          rule,
          reason: `File constraint: ${rule.value.description}`,
        })
        break
      }

      case 'requires_propagation': {
        // Propagation is validated at the Stop hook level where the full
        // set of session changes is visible. Informational here.
        break
      }
    }
  }

  return violations
}

// ─── Formatting ─────────────────────────────────────

function formatFeedback(violations: Violation[]): string {
  const lines = [
    '[SubCortex Enforcement] The proposed action violates the following rules:',
    '',
  ]

  for (const v of violations) {
    lines.push(`  - ${v.reason}`)
    lines.push(`    Rule: ${v.rule.subject} → ${v.rule.type} (${v.rule.predicate})`)
    lines.push(`    ID: ${v.rule.id}`)
    lines.push('')
  }

  lines.push('Adjust your approach to comply with these rules and try again.')
  return lines.join('\n')
}

// ─── Helpers ────────────────────────────────────────

function dedup(rules: Rule[]): Rule[] {
  const seen = new Set<string>()
  return rules.filter((r) => {
    if (seen.has(r.id)) return false
    seen.add(r.id)
    return true
  })
}

function detectIntentFromFiles(filePaths: string[]): string[] {
  const intents = new Set<string>()
  for (const fp of filePaths) {
    const lower = fp.toLowerCase()
    if (lower.includes('/api/') || lower.includes('route.ts')) intents.add('api')
    if (lower.includes('prisma') || lower.includes('schema') || lower.includes('migration')) intents.add('schema')
    if (lower.includes('auth') || lower.includes('permission') || lower.includes('rbac')) intents.add('auth')
    if (lower.includes('component') || lower.includes('page') || lower.includes('.tsx')) intents.add('ui')
    if (lower.includes('test') || lower.includes('spec') || lower.includes('.test.')) intents.add('test')
    if (lower.includes('style') || lower.includes('.css') || lower.includes('tailwind')) intents.add('style')
  }
  return [...intents]
}

main().catch((err) => {
  process.stderr.write(`[subcortex] PreToolUse warning: ${err.message}`)
  process.exit(0)
})
