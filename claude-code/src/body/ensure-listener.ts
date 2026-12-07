import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { log, removePidFile, running } from './listen.js'
import { readCredentials } from './credentials.js'

/**
 * Start the listener if it is not already up, and return without waiting for it.
 *
 * Called from the hooks rather than from a service manager, because a plugin cannot install one
 * and should not try. The cost is that the stream starts when the person first uses Claude Code
 * after a reboot rather than at boot — which is the right trade: nothing runs on their machine
 * that they did not start by using the tool.
 *
 * Detached and with its streams discarded, so the hook can exit immediately and the listener
 * outlives the session. A hook that waited on it would add its startup to every turn.
 */
export function ensureListener(): 'running' | 'started' | 'not-connected' | 'missing' {
  if (!readCredentials()) return 'not-connected'
  if (running()) return 'running'

  const entry = listenerEntry(dirname(fileURLToPath(import.meta.url)))
  if (!entry) {
    // Said in the log rather than folded into 'not-connected': this machine is connected, and the
    // two need opposite fixes. Folding them together is how a listener that never started went
    // unnoticed — every hook saw 'not-connected', and status said only "not running".
    log(`cannot start: listen.js is not beside ${fileURLToPath(import.meta.url)} or in its body/ folder`)
    return 'missing'
  }

  const child = spawn(process.execPath, [entry], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  })
  child.unref()
  return 'started'
}

/**
 * Where `listen.js` is, seen from the file this function was bundled into.
 *
 * In the source the two are siblings in `src/body/`. The build splits shared code into chunks at
 * the root of `dist/`, so this function runs from `dist/chunk-*.js` while the listener stays at
 * `dist/body/listen.js`. Looking only beside itself found nothing in the build, and every hook took
 * that to mean "not connected": the listener never started on any machine and no message arrived
 * until one was started by hand (2026-12-07). Both places are checked, beside first, so the answer
 * does not depend on where the bundler puts this function.
 */
export function listenerEntry(here: string): string | null {
  for (const candidate of [join(here, 'listen.js'), join(here, 'body', 'listen.js')]) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * Stop the listener and start a fresh one.
 *
 * The listener opens a stream per brain bound when it starts, so binding a brain in a new tab has
 * to restart it or that brain's stream never opens and its messages arrive nowhere. Restarting is
 * cheap and loses nothing: every stream resumes from the sequence the engine recorded as
 * acknowledged, so a message in flight is redelivered rather than dropped.
 */
export function restartListener(): 'restarted' | 'started' | 'running' | 'not-connected' | 'missing' {
  const pid = running()
  if (pid) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch { /* already gone */ }
    // The pid file is removed by the listener's own exit handler; clearing it here as well means a
    // race between the two cannot leave `ensureListener` believing one is still up.
    try {
      removePidFile()
    } catch { /* nothing to do */ }
  }
  const outcome = ensureListener()
  return outcome === 'started' && pid ? 'restarted' : outcome
}
