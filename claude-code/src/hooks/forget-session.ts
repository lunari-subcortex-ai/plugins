/**
 * SessionEnd — stop claiming this window.
 *
 * A registration left behind would have the wake write to a socket whose process is gone. The read
 * side drops dead entries anyway, so this is tidiness rather than correctness — but a directory
 * that tracks reality is one less thing to reason about when a message does not arrive.
 */
import { readInput } from '../lib/hook-io.js'
import { forget, owningClaudePid } from '../body/sessions.js'
import { liveSessionSockets } from '../body/wake.js'

function hasSocket(pid: number): boolean {
  return liveSessionSockets().some(path => path.endsWith(`/${pid}.sock`))
}

async function main(): Promise<void> {
  await readInput().catch(() => null)
  // At SessionEnd the socket may already be gone, so the hook's own parent is accepted as the
  // owner when no socket is left to confirm it: this only ever deletes a registration.
  const pid = owningClaudePid(hasSocket) ?? process.ppid
  if (pid) forget(pid)
  process.exit(0)
}

main().catch(() => process.exit(0))
