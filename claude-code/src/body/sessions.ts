import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Which sessions are carrying a brain, so a message wakes those and no others.
 *
 * ## The problem this solves
 *
 * A Claude Code session listens on a socket named for its process, and writing to one puts a turn
 * in front of it. Nothing in that says which brain the session is carrying — or whether it has
 * anything to do with SubCortex at all. So the first version woke every live session on the
 * machine, and a message addressed to one brain landed in every open window, including sessions
 * working on something unrelated. Observed on 2026-12-07: one message to Jill woke three sessions,
 * two of them peers mid-task.
 *
 * ## How a session says what it carries
 *
 * The `SessionStart` hook writes a small file here naming the session, the Claude Code process it
 * belongs to, and the brain it is carrying. The wake reads them and targets only the processes
 * that match. A session without the plugin never registers, so it is never woken — which is the
 * property that was missing.
 *
 * ## Why the process id and not only the session id
 *
 * The socket is named for the process, and that is the only thing the wake can address. The
 * session id is what a person and a hook speak in. Keeping both, in one file, is what lets a
 * message for a brain reach the right window.
 *
 * A session that ends without cleaning up leaves a file behind, so every read drops the ones whose
 * process is gone rather than trusting the file to be current.
 */

const DIR = join(homedir(), '.claude', 'subcortex-sessions')

export interface SessionBinding {
  /** The session id, as the hook reports it. Absent when a command bound the tab directly. */
  sessionId?: string
  /** The Claude Code process, which is what the socket is named for. */
  pid: number
  /** `<project id>:<agent id>`, or null when this session carries nothing yet. */
  brainRef: string | null
  /** The brain's agent id on its own, which is how a message names its recipient. */
  brainAgentId: string | null
  /** For a person reading `subcortex status`. */
  brainName?: string
  startedAt: string
  cwd?: string
}

/**
 * Keyed on the Claude Code process, not the session id.
 *
 * The process is what the socket is named for, so it is what the wake must address — and it is
 * what a command can discover about *itself* by walking up its own parents, which is how
 * `/subcortex use` binds the tab it was typed in without anybody passing an id around. The session
 * id is recorded too, because that is what a person and a hook speak in, but it is not the key.
 */
function pathFor(pid: number): string {
  return join(DIR, `${String(pid).replace(/[^0-9]/g, '')}.json`)
}

/**
 * The Claude Code process this hook belongs to.
 *
 * A hook is spawned by Claude Code, so the parent is it — but a shell may sit between, so this
 * walks up until it finds a process whose socket exists. Returns null rather than guessing: a
 * wrong pid would wake somebody else's window.
 */
export function owningClaudePid(socketExists: (pid: number) => boolean): number | null {
  let pid: number | undefined = process.ppid
  for (let hop = 0; hop < 6 && pid && pid > 1; hop++) {
    if (socketExists(pid)) return pid
    try {
      const procStatus: string = readFileSync(`/proc/${pid}/status`, 'utf-8')
      const parentPid: string | undefined = /^PPid:\s*(\d+)$/m.exec(procStatus)?.[1]
      pid = parentPid ? Number(parentPid) : undefined
    } catch {
      return null
    }
  }
  return null
}

export function register(binding: SessionBinding): void {
  mkdirSync(DIR, { recursive: true })
  // Merged rather than overwritten: a hook knows the session id and a command knows the brain, and
  // whichever runs second must not erase what the first recorded.
  const existing = read(binding.pid)
  const merged: SessionBinding = { ...existing, ...binding }
  writeFileSync(pathFor(binding.pid), JSON.stringify(merged, null, 2), { mode: 0o600 })
}

export function read(pid: number): SessionBinding | null {
  try {
    return JSON.parse(readFileSync(pathFor(pid), 'utf-8')) as SessionBinding
  } catch {
    return null
  }
}

export function forget(pid: number): void {
  try {
    unlinkSync(pathFor(pid))
  } catch { /* already gone */ }
}

/** Every registered session whose process is still alive. Dead ones are removed as they are found. */
export function liveBindings(): SessionBinding[] {
  let entries: string[]
  try {
    entries = readdirSync(DIR)
  } catch {
    return []
  }

  const live: SessionBinding[] = []
  for (const entry of entries) {
    if (!/^\d+\.json$/.test(entry)) continue
    const path = join(DIR, entry)
    let binding: SessionBinding
    try {
      binding = JSON.parse(readFileSync(path, 'utf-8')) as SessionBinding
    } catch {
      continue
    }
    try {
      // Signal 0 asks whether the process exists without touching it.
      process.kill(binding.pid, 0)
      live.push(binding)
    } catch {
      // The session is gone. Tidying here means the directory tracks reality without a sweeper.
      try {
        unlinkSync(path)
      } catch { /* a leftover file is harmless */ }
    }
  }
  return live
}

/**
 * The sessions a message for this brain should reach.
 *
 * A session carrying the named brain, and no other. A session that registered without choosing a
 * brain yet is deliberately excluded: it has the plugin but is not carrying anything, so a message
 * for somebody else's brain is not its business.
 */
export function sessionsCarrying(brainAgentId: string): SessionBinding[] {
  return liveBindings().filter(binding => binding.brainAgentId === brainAgentId)
}

/**
 * The brain each session chose, by session id, so a resumed session carries it again.
 *
 * A session carries a brain because someone ran `use` in it — never because it opened on a machine
 * that is connected. Registering every new session with the machine's default brain made every
 * window on the machine a Jill window: after WSL restarted on 2026-12-07, four sessions came back
 * carrying Jill, one of them in an unrelated project, and a message to Jill would have woken all
 * four — the defect a brain per tab exists to remove.
 *
 * Keyed on the session id, not the process: a resume is a new process with the same session id,
 * and the choice is the session's. Kept apart from the per-process registrations, which are deleted
 * when their process dies, because that is exactly when a choice has to survive.
 */

const CHOICES = join(homedir(), '.claude', 'subcortex-session-brains.json')

/** Choices older than this are dropped on the next write: a session idle a month is not coming back. */
const CHOICE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export interface BrainChoice {
  brainRef: string
  brainAgentId: string
  brainName?: string
  chosenAt: string
}

function readChoices(): Record<string, BrainChoice> {
  try {
    return JSON.parse(readFileSync(CHOICES, 'utf-8')) as Record<string, BrainChoice>
  } catch {
    return {}
  }
}

function writeChoices(choices: Record<string, BrainChoice>): void {
  const cutoff = Date.now() - CHOICE_LIFETIME_MS
  const kept = Object.fromEntries(
    Object.entries(choices).filter(([, choice]) => Date.parse(choice.chosenAt) > cutoff)
  )
  mkdirSync(join(homedir(), '.claude'), { recursive: true })
  writeFileSync(CHOICES, JSON.stringify(kept, null, 2), { mode: 0o600 })
}

/** Record the brain a session chose. A session with no id has nothing to resume, so nothing is kept. */
export function rememberChoice(sessionId: string | undefined, choice: Omit<BrainChoice, 'chosenAt'>): void {
  if (!sessionId) return
  writeChoices({ ...readChoices(), [sessionId]: { ...choice, chosenAt: new Date().toISOString() } })
}

/** Forget a session's choice, so its next resume carries nothing. */
export function forgetChoice(sessionId: string | undefined): void {
  if (!sessionId) return
  const choices = readChoices()
  if (!(sessionId in choices)) return
  delete choices[sessionId]
  writeChoices(choices)
}

/** The brain a session chose, if it chose one. */
export function choiceFor(sessionId: string | undefined): BrainChoice | null {
  if (!sessionId) return null
  return readChoices()[sessionId] ?? null
}

/**
 * What a session is registered as when it starts or resumes: the brain it chose, or nothing.
 *
 * Deliberately blind to the machine's default brain. Being connected says which brains a machine
 * may carry; it does not say any particular window is carrying one.
 */
export function bindingAtStart(sessionId: string | undefined, pid: number, cwd?: string): SessionBinding {
  const choice = choiceFor(sessionId)
  return {
    sessionId,
    pid,
    brainRef: choice?.brainRef ?? null,
    brainAgentId: choice?.brainAgentId ?? null,
    brainName: choice?.brainName,
    startedAt: new Date().toISOString(),
    cwd,
  }
}
