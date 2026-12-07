/**
 * Seed enforcement rules for the Luna project using the typed rules namespace.
 * Run once: npx tsx scripts/seed-luna.ts
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SubCortexClient, type CreateRuleInput } from '@subcortex-ai/sdk'

const config = JSON.parse(readFileSync(join(homedir(), '.claude', 'subcortex.json'), 'utf-8'))

const client = new SubCortexClient({
  endpoint: config.endpoint,
  tenantId: config.projectId,
  apiKey: config.apiKey,
})

const PROJECT = `project:${config.projectId}`

// ─── Enforcement Rules (severity: block, confidence 1.0) ─────────────────

const enforcement: (CreateRuleInput & { label: string })[] = [
  {
    subject: 'intent:api',
    type: 'required_pattern',
    pattern: 'withAuth\\(',
    fileScope: 'app/api/.*route\\.ts$',
    description: 'All API routes must call withAuth(request). Missing withAuth means an unauthenticated endpoint.',
    label: 'API routes require withAuth()',
  },
  {
    subject: 'intent:api',
    type: 'banned_pattern',
    pattern: 'NextResponse\\.json\\(',
    fileScope: 'app/api/.*\\.ts$',
    description: 'Use apiSuccess() instead of NextResponse.json() in API routes.',
    label: 'No NextResponse.json() in API routes',
  },
  {
    subject: PROJECT,
    type: 'banned_pattern',
    pattern: 'catch\\s*\\(\\s*error\\s*:\\s*any\\s*\\)',
    fileScope: '.*\\.tsx?$',
    description: 'Use untyped catch blocks with handleApiError(), not typed any catches.',
    label: 'No typed any in catch blocks',
  },
  {
    subject: PROJECT,
    type: 'banned_pattern',
    pattern: 'JSON\\.parse\\(JSON\\.stringify\\(',
    fileScope: '.*\\.tsx?$',
    description: 'Use structuredClone() for deep copies, not the parse/stringify hack.',
    label: 'No parse/stringify deep clone',
  },
]

// ─── Guidance Rules (severity: warn, confidence 0.85-0.95) ───────────────

const guidance: (CreateRuleInput & { label: string })[] = [
  {
    subject: PROJECT,
    type: 'required_pattern',
    description: 'Every database query MUST scope to auth.tenantId. Cross-tenant data leaks are a critical security issue.',
    confidence: 0.95,
    severity: 'warn',
    label: 'Multi-tenant DB scoping',
  },
  {
    subject: PROJECT,
    type: 'banned_pattern',
    description: 'All enums must live in shared/enums/ and be imported via @/enums. Never define enum duplicates in feature code.',
    confidence: 0.9,
    severity: 'warn',
    label: 'Enums in shared/enums/',
  },
  {
    subject: PROJECT,
    type: 'required_pattern',
    description: 'Route params are async in Next.js 15. Always await params before accessing: const { id } = await params',
    confidence: 0.9,
    severity: 'warn',
    label: 'Next.js 15 async params',
  },
  {
    subject: 'intent:schema',
    type: 'requires_propagation',
    description: 'Schema changes must propagate to: migration file, Zod schema, API response types, and React Query hooks.',
    propagatesTo: ['prisma/migrations/', 'lib/shared/schemas/', 'lib/shared/types/api/', 'lib/client/queries/'],
    confidence: 0.9,
    severity: 'warn',
    label: 'Schema change propagation checklist',
  },
  {
    subject: PROJECT,
    type: 'banned_pattern',
    pattern: 'toLocale(?:Date)?String\\(',
    fileScope: '.*\\.tsx?$',
    description: 'Use useLocalization() hook for date formatting, not native toLocale methods.',
    confidence: 0.85,
    severity: 'warn',
    label: 'Date formatting via useLocalization()',
  },
  {
    subject: 'intent:api',
    type: 'required_pattern',
    description: 'Use ApiError factory methods (notFound, forbidden, validation, conflict). Never throw plain Error in API routes.',
    confidence: 0.85,
    severity: 'warn',
    label: 'ApiError factory methods',
  },
]

async function seed() {
  console.log(`\nSeeding SubCortex rules for project: ${config.projectId}`)
  console.log(`Endpoint: ${config.endpoint}\n`)

  let created = 0
  let failed = 0

  for (const { label, ...input } of [...enforcement, ...guidance]) {
    try {
      const rule = await client.rules.create(input)
      const icon = rule.severity === 'block' ? '🔴 ENFORCE' : '🟡 GUIDANCE'
      console.log(`  ${icon}  ${label} (${rule.predicate}, id: ${rule.id.slice(0, 8)}...)`)
      created++
    } catch (err) {
      console.error(`  ❌ FAILED  ${label}: ${err instanceof Error ? err.message : err}`)
      failed++
    }
  }

  console.log(`\n✅ Seeded ${created} rules (${failed} failed)`)
  console.log(`  Enforcement (block): ${enforcement.length}`)
  console.log(`  Guidance (warn):     ${guidance.length}`)
}

seed()
