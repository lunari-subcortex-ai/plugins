/**
 * UserPromptSubmit Hook — Surgical context injection.
 *
 * Fires when the developer submits a prompt, BEFORE Claude processes it.
 * Detects the developer's intent from the prompt text, then queries SubCortex
 * for only the assertions relevant to that specific intent.
 *
 * This replaces broad rule-file dumping with targeted cognitive slices.
 * A schema change prompt gets schema propagation rules.
 * An auth prompt gets security patterns.
 * The model sees less, knows more.
 */

import { createClient, getConfig } from '../lib/client.js'
import { readInput, writeContext } from '../lib/hook-io.js'
import { detectIntentSignals, formatAssertionsXml } from '../lib/assertions.js'
import type { Assertion } from '@subcortex-ai/sdk'

async function main() {
  const input = await readInput()

  // UserPromptSubmit provides the prompt text
  const prompt = input.prompt ?? ''
  if (!prompt.trim()) {
    process.exit(0)
    return
  }

  // Signed in, and carrying a brain in this session; otherwise there is no brain to act for.
  const config = await getConfig(input.session_id)
  if (!config) process.exit(0)
  const client = createClient(config)

  // Detect what the developer is working on
  const intents = detectIntentSignals(prompt)

  // Query assertions scoped to detected intents
  const intentSubjects = intents.map((intent) => `intent:${intent}`)

  const queries = intentSubjects.map((subject) =>
    client.assertions.query(subject).catch(() => [] as Assertion[])
  )

  // Also check for file-specific assertions if file paths are mentioned
  const filePathMatches = prompt.match(/(?:\/|\.\.?\/)[^\s,;)]+/g) ?? []
  const fileQueries = filePathMatches.slice(0, 3).map((path) =>
    client.assertions.query(`file:${path}`).catch(() => [] as Assertion[])
  )

  const results = await Promise.all([...queries, ...fileQueries])
  const allAssertions = results.flat().filter((a) => !a.isSuperseded)

  // Deduplicate by assertion ID
  const seen = new Set<string>()
  const unique = allAssertions.filter((a) => {
    if (seen.has(a.id)) return false
    seen.add(a.id)
    return true
  })

  if (unique.length === 0) {
    // No relevant assertions — don't inject anything
    process.exit(0)
    return
  }

  // Format as surgical context slice
  const context = formatAssertionsXml(unique, `intent:${intents.join(',')}`)
  writeContext(context, 'UserPromptSubmit')
}

main().catch((err) => {
  // Non-fatal: don't block the prompt if SubCortex is unreachable
  process.stderr.write(`[subcortex] UserPromptSubmit warning: ${err.message}`)
  process.exit(0)
})
