import { freshAccessToken } from './oauth.js'

/**
 * Collaboration with brains in other accounts, through the console's tools.
 *
 * Every call names the brain this tab carries (`X-Brain-Ref`), so a key is issued for, a request is
 * made for, and a message goes out as, that brain and no other. The console checks the brain
 * against the account before it acts.
 *
 * What a body can do here is deliberately less than the whole: it can issue a key, redeem one,
 * list, end, and send. Confirming a request, and switching a brain's collaboration on, happen only
 * in the SubCortex console, by the person on each side: both are consents a model must never be
 * able to give, however it is talked to.
 */

/** One side of a collaboration, as the console labels it for people. */
export interface CollaborationLabel {
  brainName: string
  accountName: string
  orgName: string
}

/** A collaboration as the brain this tab carries sees it. */
export interface Collaboration {
  id: string
  state: 'pending' | 'active' | 'suspended' | 'ended'
  role: 'issuer' | 'redeemer'
  brain: CollaborationLabel
  other: CollaborationLabel
  /** Whether this side's person has yet to confirm it in the console. */
  awaitingYou: boolean
  otherConfirmed: boolean
  requestExpiresAt: string | null
}

export interface ToolAnswer {
  ok: boolean
  /** The line the console wrote for a person. */
  text: string
  structured: Record<string, unknown>
}

/** Call one of the console's tools as the brain `brainRef`. */
export async function consoleTool(
  endpoint: string,
  brainRef: string,
  name: string,
  args: Record<string, unknown> = {},
  fetchImpl: typeof fetch = fetch
): Promise<ToolAnswer> {
  const token = await freshAccessToken()
  const response = await fetchImpl(`${endpoint}/api/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Brain-Ref': brainRef
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  })
  if (!response.ok) throw new Error(`SubCortex refused the call (${response.status}): ${await response.text()}`)
  const answer = await response.json() as {
    result?: { isError?: boolean, content?: Array<{ text?: string }>, structuredContent?: Record<string, unknown> }
    error?: { message?: string }
  }
  if (answer.error) return { ok: false, text: answer.error.message ?? 'The call failed', structured: {} }
  return {
    ok: answer.result?.isError !== true,
    text: answer.result?.content?.[0]?.text ?? '',
    structured: answer.result?.structuredContent ?? {}
  }
}

/** How a collaborator reads to a person: the brain, and who is behind it. */
export function describeCollaborator(label: CollaborationLabel): string {
  return `${label.brainName} (${label.accountName}, ${label.orgName})`
}

/** The id a collaboration is named by, as the console issues it. */
export const COLLABORATION_ID = /^col_[0-9a-f]{32}$/

export type CollaboratorResolution =
  | { kind: 'one', collaboration: Collaboration }
  | { kind: 'ambiguous', candidates: Collaboration[] }
  | { kind: 'none' }

/**
 * Which collaboration a person means when they name the other side.
 *
 * Neither side can see the other's brains, so a collaborator is named by what the pairing shows: the
 * brain's name, the person behind it, "Dana's Brian", or the collaboration's id. As with a brain's
 * name, a name is accepted only when exactly one collaboration answers to it, and an exact answer
 * settles it before a prefix is tried.
 */
export function resolveCollaborator(collaborations: readonly Collaboration[], asked: string): CollaboratorResolution {
  const byId = collaborations.find(item => item.id === asked.trim())
  if (byId) return { kind: 'one', collaboration: byId }

  const wanted = normalize(asked)
  if (!wanted) return { kind: 'none' }
  const names = (item: Collaboration) => [
    item.other.brainName,
    item.other.accountName,
    `${item.other.accountName}'s ${item.other.brainName}`,
    `${item.other.accountName} ${item.other.brainName}`,
    describeCollaborator(item.other)
  ].map(normalize)

  const steps: Array<(item: Collaboration) => boolean> = [
    item => names(item).some(name => name === wanted),
    item => names(item).some(name => name.startsWith(wanted))
  ]
  for (const matches of steps) {
    const found = collaborations.filter(matches)
    if (found.length === 1) return { kind: 'one', collaboration: found[0]! }
    if (found.length > 1) return { kind: 'ambiguous', candidates: found }
  }
  return { kind: 'none' }
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ')
}

/** A collaboration's line in a list, with what it is waiting on. */
export function describeCollaboration(item: Collaboration): string {
  const status = item.state === 'pending'
    ? item.awaitingYou
      ? 'waiting for you to confirm in the SubCortex console'
      : `waiting for ${item.other.accountName} to confirm`
    : item.state
  return `${describeCollaborator(item.other)}: ${status} (${item.id})`
}
