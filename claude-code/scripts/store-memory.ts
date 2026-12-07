/**
 * Store a user memory in SubCortex.
 * Usage: npx tsx scripts/store-memory.ts <subject> <predicate> <value> [confidence]
 *
 * Example:
 *   npx tsx scripts/store-memory.ts "user:tom@lunari.com" "preference" "Prefers Rust over Go" 0.95
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SubCortexClient } from '@subcortex-ai/sdk'

const config = JSON.parse(readFileSync(join(homedir(), '.claude', 'subcortex.json'), 'utf-8'))

const client = new SubCortexClient({
  endpoint: config.endpoint,
  tenantId: config.projectId,
  apiKey: config.apiKey,
})

const [subject, predicate, value, confidenceStr] = process.argv.slice(2)

if (!subject || !predicate || !value) {
  console.error('Usage: npx tsx scripts/store-memory.ts <subject> <predicate> <value> [confidence]')
  process.exit(1)
}

const confidence = confidenceStr ? parseFloat(confidenceStr) : 0.9

async function main() {
  const result = await client.assertions.create({
    subject,
    predicate,
    value,
    confidence,
  })
  console.log(`Stored: ${result.id} | ${subject} → ${predicate}: ${value} (c=${confidence})`)
}

main().catch((err) => {
  console.error(`Failed: ${err.message}`)
  process.exit(1)
})
