import { freshAccessToken } from './oauth.js'

/**
 * The brains this account can carry, and the names they go by.
 *
 * A message on the Connective log names its sender and recipient by agent id alone. The id is what
 * routes and what proves who sent it — the engine takes `from` from the sender's credential, so no
 * body can write it — but a person and a model read names. Without this lookup a session saw
 * `agent_543505a2c05f` and could only learn it was Brian from the message body, which is the one
 * place a sender can claim to be anybody (observed 2026-12-07).
 *
 * The names come from the registry, through the body's own access token, never from the message.
 */

export interface Brain {
  /** `<project id>:<agent id>`. */
  ref: string
  name: string
  projectName?: string
  /** The project's engine tenant, from consoles that report it. */
  tenantId?: string
}

/** Every brain this account can carry, through the body's own access token. */
export async function listBrains(endpoint: string): Promise<Brain[]> {
  const token = await freshAccessToken()
  const response = await fetch(`${endpoint}/api/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'list_my_brains', arguments: {} }
    })
  })
  if (!response.ok) throw new Error(`Could not list brains (${response.status})`)
  const answer = await response.json() as {
    result?: { structuredContent?: { brains?: Brain[] } }
  }
  return answer.result?.structuredContent?.brains ?? []
}

/** The agent id inside a ref: everything after the first colon, since an agent id may hold one. */
export function agentIdOf(ref: string): string {
  return ref.slice(ref.indexOf(':') + 1)
}

/**
 * Agent id to brain, for naming who a message is from and who it is for.
 *
 * Held for the life of the listener and refetched when an id is missing, so a brain created after
 * the listener started is named on its first message rather than never. A lookup that fails leaves
 * the id unnamed: the caller shows it as an unknown sender, never as a name it guessed.
 */
export class BrainDirectory {
  private byAgentId = new Map<string, Brain>()
  private loaded = false

  constructor(private readonly fetchBrains: () => Promise<Brain[]>) {}

  async lookup(agentId: string): Promise<Brain | null> {
    const held = this.byAgentId.get(agentId)
    if (held) return held
    // A miss on a loaded directory is either a new brain or one this account cannot see; one
    // refetch tells them apart, and the answer is kept until the next miss.
    try {
      const brains = await this.fetchBrains()
      this.byAgentId = new Map(brains.map(brain => [agentIdOf(brain.ref), brain]))
      this.loaded = true
    } catch {
      if (!this.loaded) return null
    }
    return this.byAgentId.get(agentId) ?? null
  }
}
