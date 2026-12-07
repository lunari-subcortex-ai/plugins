/**
 * UserPromptSubmit — show the session what arrived for the brain it carries, and nothing else.
 *
 * This is the half of the mouth the person sees. The listener holds the Connective stream and
 * writes each arrival to the inbox; this drains the inbox at the start of a turn and hands the
 * messages to the model as context.
 *
 * It is deliberately separate from the memory hook that also runs on this event. That one is about
 * what the brain knows; this one is about what somebody said to it, and a failure in either must
 * not take the other down.
 *
 * **Never blocks and never fails the turn.** A mouth that can stop somebody working is worse than
 * a mouth that occasionally misses a message: it exits 0 with no context on any error, and the
 * message stays in the inbox for the next turn because draining is what removes it.
 */
import { readInput, writeContext } from '../lib/hook-io.js'
import { drain, asContext } from '../body/inbox.js'
import { ensureListener } from '../body/ensure-listener.js'
import { owningClaudePid, read } from '../body/sessions.js'
import { liveSessionSockets } from '../body/wake.js'

/** This hook's own Claude Code process, the way every other hook finds it. */
function owningPid(): number | null {
  const sockets = liveSessionSockets()
  return owningClaudePid(pid => sockets.some(path => path.endsWith(`/${pid}.sock`)))
}

async function main(): Promise<void> {
  // Read first, so the hook protocol is satisfied even when there is nothing to say.
  await readInput().catch(() => null)

  // A turn is also the cheapest moment to notice the listener died: no timer, no extra process.
  try {
    ensureListener()
  } catch { /* delivery of what already arrived still works */ }

  // Only this tab's brain. A window carrying nothing takes nothing: the messages stay for the
  // windows they are addressed to, instead of being absorbed by whoever typed first.
  let messages
  try {
    const pid = owningPid()
    const carrying = pid === null ? null : read(pid)
    if (!carrying?.brainAgentId) process.exit(0)
    // With this tab's pid, so a message the wake already put in front of it is not shown twice.
    messages = drain(carrying.brainAgentId, carrying.pid)
  } catch {
    process.exit(0)
  }
  if (!messages || messages.length === 0) process.exit(0)

  writeContext(asContext(messages), 'UserPromptSubmit')
  process.exit(0)
}

main().catch(() => process.exit(0))
