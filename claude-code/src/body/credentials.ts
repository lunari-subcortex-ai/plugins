import { chmodSync, mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * What this body holds, on disk.
 *
 * Two credentials, and they are different in kind. The **access token** proves "this account
 * authorized this body, for this brain" and is what the MCP endpoint and the presence route take.
 * The **presence credential** is verified by the engine against its own row and is what holds the
 * Connective stream. Neither is ever shown to a person, printed, or put in front of the model: a
 * secret in a transcript is a secret published.
 *
 * This replaces the old `~/.claude/subcortex.json`, which held a project API key the person pasted
 * in by hand. That key was the account's, not this body's, so it could not be taken away without
 * taking away everything else — which is the whole reason the body flow exists.
 */

const FILE = join(homedir(), '.claude', 'subcortex-body.json')

export interface BodyCredentials {
  /** Where the body talks to. The console, which is the only public door. */
  endpoint: string
  /** The OAuth client this body registered as. */
  clientId: string
  /** The redirect this body registered, needed again on refresh. */
  redirectUri: string
  accessToken: string
  /** Seconds since the epoch. Refreshed before it runs out. */
  accessTokenExpiresAt: number
  refreshToken: string
  /** `scx_presence_<id>.<secret>` for the grant's default brain. Absent until first collected. */
  presenceCredential?: string
  /**
   * One credential per brain this body carries, keyed by `<project id>:<agent id>`.
   *
   * A body with tabs holds a presence per brain. This is what the listener reads to hold a stream
   * for each, and it is why a tab binding Jill does not take Brian's stream away.
   */
  brainCredentials?: Record<string, string>
  /** Which brain this body carries, as `<project id>:<agent id>`. For display only. */
  brainRef?: string
  brainName?: string
  projectName?: string
}

export function credentialsPath(): string {
  return FILE
}

export function readCredentials(): BodyCredentials | null {
  try {
    return JSON.parse(readFileSync(FILE, 'utf-8')) as BodyCredentials
  } catch {
    return null
  }
}

/** Written readable by this account only. A credential file the group can read is a credential leak. */
export function writeCredentials(credentials: BodyCredentials): void {
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, JSON.stringify(credentials, null, 2), { mode: 0o600 })
  chmodSync(FILE, 0o600)
}

export function clearCredentials(): void {
  if (existsSync(FILE)) unlinkSync(FILE)
}

/** Whether the access token is still good, with a minute's margin so a call does not race its expiry. */
export function accessTokenIsFresh(credentials: BodyCredentials): boolean {
  return credentials.accessTokenExpiresAt - 60 > Math.floor(Date.now() / 1000)
}

/**
 * The presence credential this body holds for each brain it carries.
 *
 * A body with tabs holds one presence per brain, and the listener needs every one of them: a
 * single `presenceCredential` field would have the most recent `use` overwrite the rest, and four
 * windows on Brian would end up sharing one stream with Jill's tab silently disconnected.
 *
 * Kept in the same file, under the same mode, because it is the same kind of secret and splitting
 * it across two files would give two chances to leave one world-readable.
 */
export function rememberBrainCredential(brainRef: string, credential: string): void {
  if (!brainRef) return
  const credentials = readCredentials()
  if (!credentials) return
  writeCredentials({
    ...credentials,
    brainCredentials: { ...(credentials.brainCredentials ?? {}), [brainRef]: credential }
  })
}

/**
 * The credential held for one brain, or null when this body carries none for it.
 *
 * The grant's default brain is collected at `connect` into `presenceCredential` and is never
 * written under its ref, while every session registers carrying that brain. Reading only
 * `brainCredentials` therefore found nothing for the brain most tabs carry: the listener skipped its
 * stream as soon as any other brain was bound, and a send could not sign as it. The default
 * presence IS this brain's presence when the refs match, so it is the answer for that ref and for
 * no other.
 */
export function brainCredential(brainRef: string): string | null {
  const credentials = readCredentials()
  if (!credentials) return null
  const held = credentials.brainCredentials?.[brainRef]
  if (held) return held
  return credentials.brainRef === brainRef ? credentials.presenceCredential ?? null : null
}
