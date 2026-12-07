/**
 * The SubCortex client every hook uses, authenticated by the browser sign-in.
 *
 * The hooks used to read a project API key pasted into `~/.claude/subcortex.json`, or SUBCORTEX_*
 * variables: an account-wide credential that could not be taken away on its own, and one a person
 * who installed the plugin and signed in never had, so memory, rules and decisions did nothing for
 * them. They now use the access token `subcortex connect` holds, which the console's gateway admits
 * as one brain with the scopes the person approved, and act as the brain this session carries.
 *
 * A session that carries no brain has no brain context, and every hook does nothing in it.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SubCortexClient } from '@subcortex-ai/sdk'
import { readCredentials } from '../body/credentials.js'
import { freshAccessToken } from '../body/oauth.js'
import { listBrains, agentIdOf } from '../body/brains.js'
import { choiceFor, owningClaudePid, read } from '../body/sessions.js'
import { liveSessionSockets } from '../body/wake.js'

export interface PluginConfig {
  endpoint: string
  /** The access token from the sign-in, fresh for this call. */
  accessToken: string
  /** `<project id>:<agent id>`: the brain this session carries, sent as `X-Brain-Ref`. */
  brainRef: string
  brainName?: string
  /** The brain's engine tenant, which names project subjects (`project:<tenant>`). */
  projectId: string
  agentId: string
  /** The personal brain's user key. Not yet carried by the sign-in, so personal context is skipped. */
  userId?: string
  userName?: string
}

/**
 * The brain this session carries: the one it chose with `use`, by session id.
 *
 * By session id first, because a hook on a resumed session can run before the SessionStart hook
 * that registers the new process has written its binding; the choice is the session's and survives
 * the restart. The per-process binding answers for a session that chose before choices were kept.
 */
export function sessionBrain(sessionId: string | undefined): { brainRef: string, brainName?: string } | null {
  const chosen = choiceFor(sessionId)
  if (chosen) return { brainRef: chosen.brainRef, brainName: chosen.brainName }
  const sockets = liveSessionSockets()
  const pid = owningClaudePid(candidate => sockets.some(path => path.endsWith(`/${candidate}.sock`)))
  const binding = pid === null ? null : read(pid)
  return binding?.brainRef ? { brainRef: binding.brainRef, brainName: binding.brainName } : null
}

const TENANT_CACHE = join(homedir(), '.claude', 'subcortex-brain-tenants.json')

/** The engine tenant of a brain, from the console's brain list, remembered once learned. */
async function tenantOf(brainRef: string, endpoint: string): Promise<string | null> {
  let cache: Record<string, string> = {}
  try {
    cache = JSON.parse(readFileSync(TENANT_CACHE, 'utf-8')) as Record<string, string>
  } catch { /* first use */ }
  if (cache[brainRef]) return cache[brainRef]!

  const brains = await listBrains(endpoint)
  for (const brain of brains) if (brain.tenantId) cache[brain.ref] = brain.tenantId
  mkdirSync(join(homedir(), '.claude'), { recursive: true })
  writeFileSync(TENANT_CACHE, JSON.stringify(cache, null, 2), { mode: 0o600 })
  return cache[brainRef] ?? null
}

/**
 * Everything a hook needs to act as this session's brain, or null when it should do nothing: the
 * machine is not signed in, or this session carries no brain.
 */
export async function getConfig(sessionId: string | undefined): Promise<PluginConfig | null> {
  const credentials = readCredentials()
  if (!credentials) return null
  const brain = sessionBrain(sessionId)
  if (!brain) return null

  const accessToken = await freshAccessToken()
  const projectId = await tenantOf(brain.brainRef, credentials.endpoint)
  if (!projectId) return null

  return {
    endpoint: credentials.endpoint,
    accessToken,
    brainRef: brain.brainRef,
    brainName: brain.brainName,
    projectId,
    agentId: agentIdOf(brain.brainRef),
  }
}

export function createClient(config: PluginConfig): SubCortexClient {
  return new SubCortexClient({
    endpoint: config.endpoint,
    tenantId: config.projectId,
    apiKey: config.accessToken,
    // Which brain this session carries. The gateway resolves it inside the account and organization
    // the person approved, and scopes every request to it.
    headers: { 'X-Brain-Ref': config.brainRef },
    timeoutMs: 8000,
  })
}
