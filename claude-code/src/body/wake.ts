import { connect } from 'node:net'
import { randomUUID } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { sessionsCarrying } from './sessions'

/**
 * Waking a Claude Code session when a message arrives.
 *
 * ## What this is
 *
 * Claude Code sessions listen on a unix socket each, one per process, in a directory keyed by the
 * user. Writing a single framed JSON object to one puts a user turn in front of that session
 * immediately — which is how sessions message each other, and the only way an outside process can
 * reach a running session without the person typing.
 *
 * ## What it rests on, said plainly
 *
 * **This is an internal interface with no stability promise.** It was learned by aiming a real
 * send at a socket owned by this machine and reading the bytes, not from documentation. A Claude
 * Code release can change the framing, the field names, or the directory, and when it does this
 * stops working.
 *
 * So it is written to fail quietly and never to be the only path: every message is written to the
 * inbox first, and the hook shows it on the next turn regardless. A wake that fails costs
 * immediacy and never a message. **Do not make delivery depend on this function succeeding.**
 */

const SOCKET_DIRECTORIES = [
  `/run/user/${typeof process.getuid === 'function' ? process.getuid() : 1000}/cc-socks`,
  '/tmp/cc-socks',
]

/** A socket name is a pid, which is how a dead session's leftover socket is told from a live one. */
const SOCKET_NAME = /^(\d+)(-[0-9a-f]{8})?\.sock$/

/** Every Claude Code session socket on this machine that still has a process behind it. */
export function liveSessionSockets(): string[] {
  const found: string[] = []
  for (const directory of SOCKET_DIRECTORIES) {
    let entries: string[]
    try {
      entries = readdirSync(directory)
    } catch {
      continue
    }
    for (const entry of entries) {
      const match = SOCKET_NAME.exec(entry)
      if (!match) continue
      const path = join(directory, entry)
      try {
        if (!statSync(path).isSocket()) continue
        // Signal 0 asks whether the process exists without touching it. A socket whose session is
        // gone would otherwise take a connection timeout on every message.
        process.kill(Number(match[1]), 0)
        found.push(path)
      } catch {
        // No such process, or not ours. Either way it is not somewhere to deliver.
      }
    }
  }
  return found
}

export interface WakePayload {
  /** The brain the message is from, as it should read on screen. */
  fromName: string
  /** An address for the sender. Attribution only; nothing replies to it yet. */
  fromAddress: string
  body: string
  /**
   * The brain the message is FOR. Only sessions carrying it are woken.
   *
   * Without this the wake went to every live session on the machine, because a socket says nothing
   * about which brain the session behind it is carrying — or whether it has anything to do with
   * SubCortex. A message for one brain landed in every open window, including sessions working on
   * something else entirely.
   */
  forBrainAgentId: string
}

/** The socket a Claude Code process listens on, if it has one. */
function socketFor(pid: number): string | null {
  for (const directory of SOCKET_DIRECTORIES) {
    const path = join(directory, `${pid}.sock`)
    try {
      if (statSync(path).isSocket()) return path
    } catch { /* not this directory */ }
  }
  return null
}

/**
 * The envelope a session parses into a peer turn.
 *
 * The receiver rebuilds this string from the parts it extracted and compares it to what arrived;
 * if they differ it treats the whole thing as ordinary text. So an envelope this function gets
 * subtly wrong still delivers and still wakes the session — it simply loses the attribution. That
 * is the right way for it to fail, and it is why the format is kept minimal: the fewer optional
 * attributes, the fewer ways to be almost right.
 */
function envelope({ fromName, fromAddress, body }: WakePayload): string {
  return `<cross-session-message from="${fromAddress}" from-name="${fromName}">\n${body}\n</cross-session-message>`
}

/** Write one message to one session socket. Resolves whether or not it worked. */
function deliverTo(path: string, payload: WakePayload, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }

    let socket: ReturnType<typeof connect>
    try {
      socket = connect(path)
    } catch {
      done(false)
      return
    }

    socket.setTimeout(timeoutMs)
    socket.on('timeout', () => {
      socket.destroy()
      done(false)
    })
    socket.on('error', () => {
      socket.destroy()
      done(false)
    })
    socket.on('connect', () => {
      const frame = JSON.stringify({
        msgV: 1,
        msg_id: randomUUID(),
        type: 'user',
        message: { role: 'user', content: envelope(payload) },
        // Shown at the next opportunity rather than interrupting a tool mid-run.
        priority: 'next',
        from: payload.fromAddress,
      })
      socket.end(frame + '\n', () => done(true))
    })
  })
}

/**
 * Put a message in front of the sessions carrying the brain it is addressed to.
 *
 * Returns the Claude Code processes that took it, so the inbox can record which tabs have already
 * seen it. None is normal and means something specific: no window is carrying that brain right
 * now. The message goes into the inbox either way, so the next session to bind this brain sees it
 * when it next drains — nothing is lost by waking nobody.
 */
export async function wakeSessions(payload: WakePayload, timeoutMs = 1500): Promise<number[]> {
  // Only sessions that registered themselves as carrying this brain. A session without the plugin
  // never registers and is never woken, which is the whole point: the socket directory lists every
  // Claude Code window on the machine, and almost none of them are this message's business.
  const targets = sessionsCarrying(payload.forBrainAgentId)
    .map(binding => ({ pid: binding.pid, path: socketFor(binding.pid) }))
    .filter((target): target is { pid: number, path: string } => target.path !== null)
  if (targets.length === 0) return []

  const results = await Promise.all(targets.map(target => deliverTo(target.path, payload, timeoutMs)))
  return targets.filter((_, index) => results[index]).map(target => target.pid)
}
