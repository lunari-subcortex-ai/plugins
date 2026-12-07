import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'

/**
 * Who gets the message: the tabs carrying the brain it is addressed to, and no others.
 *
 * This is the property the whole body flow exists for, stated as Tom stated it: four tabs
 * implanted with Brian and one with Jill, a message to Brian wakes the four Brian tabs and leaves
 * the Jill tab silent, and a message to Jill does the reverse. It was demonstrated once by hand on
 * a local rig, and a demonstration is not a gate — two commits landed after that run changing how
 * `use` and `leave` execute, and nothing in the suite would have noticed if either had broken the
 * routing. So the fan-out is asserted here, where a future commit has to keep it true.
 *
 * `sessionsCarrying` is the decision itself: the wake addresses exactly the processes it returns.
 * The first version of the wake had no such filter and woke every live session on the machine --
 * on 2026-12-07 one message to Jill woke three sessions, two of them peers mid-task -- so the
 * negative assertions below (the Jill tab is NOT in Brian's set; a tab carrying nothing is in
 * neither) are the regression, not decoration.
 *
 * The processes are real. `liveBindings` decides what is alive with `process.kill(pid, 0)`, so a
 * test that invented pids would be asserting against whatever else happens to hold those numbers
 * on this machine. Each tab here is an actual child process, and the one that is meant to be gone
 * is actually killed.
 */

// The registry lives under the home directory. Mocked at the module boundary, as connect.test.ts
// does it, so this never reads or writes the real ~/.claude/subcortex-sessions: a stray file there
// naming a live pid would misroute a genuine message to somebody's open window.
const home = mkdtempSync(join(tmpdir(), 'subcortex-routing-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

const BRIAN = 'agent:brian'
const JILL = 'agent:jill'

const children: ChildProcess[] = []

/** A real process standing in for an open Claude Code window, so pid liveness is genuine. */
function openTab(): ChildProcess {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' })
  children.push(child)
  return child
}

function closeTab(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    child.once('exit', () => resolve())
    child.kill('SIGKILL')
  })
}

async function sessions() {
  vi.resetModules()
  return await import('../src/body/sessions')
}

/** `count` tabs carrying `brainAgentId`, registered as the SessionStart hook registers them. */
async function tabsCarrying(brainAgentId: string, name: string, count: number): Promise<number[]> {
  const { register } = await sessions()
  const pids: number[] = []
  for (let n = 0; n < count; n++) {
    const tab = openTab()
    const pid = tab.pid as number
    register({
      sessionId: `${name.toLowerCase()}-session-${n}`,
      pid,
      brainRef: `proj-1:${brainAgentId}`,
      brainAgentId,
      brainName: name,
      startedAt: new Date().toISOString()
    })
    pids.push(pid)
  }
  return pids
}

afterEach(async () => {
  const { liveBindings, forget } = await sessions()
  for (const binding of liveBindings()) forget(binding.pid)
  await Promise.all(children.splice(0).map(closeTab))
})

afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

describe('who gets the message', () => {
  it('wakes the four tabs carrying Brian and leaves the Jill tab silent', async () => {
    const brianTabs = await tabsCarrying(BRIAN, 'Brian', 4)
    const [jillTab] = await tabsCarrying(JILL, 'Jill', 1)

    const { sessionsCarrying } = await sessions()
    const woken = sessionsCarrying(BRIAN).map(binding => binding.pid).sort((a, b) => a - b)

    expect(woken).toEqual([...brianTabs].sort((a, b) => a - b))
    expect(woken).toHaveLength(4)
    // The point of the whole filter: Jill's tab is not in Brian's set.
    expect(woken).not.toContain(jillTab)
  })

  it('and the reverse: a message for Jill reaches her one tab and none of Brian\'s four', async () => {
    const brianTabs = await tabsCarrying(BRIAN, 'Brian', 4)
    const [jillTab] = await tabsCarrying(JILL, 'Jill', 1)

    const { sessionsCarrying } = await sessions()
    const woken = sessionsCarrying(JILL).map(binding => binding.pid)

    expect(woken).toEqual([jillTab])
    for (const brianTab of brianTabs) expect(woken).not.toContain(brianTab)
  })

  it('leaves a tab that has the plugin but carries no brain out of both', async () => {
    const [brianTab] = await tabsCarrying(BRIAN, 'Brian', 1)
    const { register, sessionsCarrying } = await sessions()

    const idle = openTab()
    register({
      sessionId: 'idle-session',
      pid: idle.pid as number,
      brainRef: null,
      brainAgentId: null,
      startedAt: new Date().toISOString()
    })

    expect(sessionsCarrying(BRIAN).map(b => b.pid)).toEqual([brianTab])
    expect(sessionsCarrying(JILL)).toEqual([])
    // Registered, alive, and addressed by neither brain.
    expect(sessionsCarrying(BRIAN).map(b => b.pid)).not.toContain(idle.pid)
    expect(sessionsCarrying(JILL).map(b => b.pid)).not.toContain(idle.pid)
  })

  it('drops a tab whose window is gone instead of waking its pid', async () => {
    const brianTabs = await tabsCarrying(BRIAN, 'Brian', 4)
    const { sessionsCarrying } = await sessions()
    expect(sessionsCarrying(BRIAN)).toHaveLength(4)

    // One window closes. Its file is still on disk until a read notices.
    const closed = children.find(child => child.pid === brianTabs[0])
    await closeTab(closed as ChildProcess)

    const remaining = sessionsCarrying(BRIAN).map(binding => binding.pid)
    expect(remaining).toHaveLength(3)
    expect(remaining).not.toContain(brianTabs[0])
    // And the stale file is gone, so the directory tracks reality without a sweeper.
    expect(existsSync(join(home, '.claude', 'subcortex-sessions', `${brianTabs[0]}.json`))).toBe(false)
  })

  it('addresses nobody for a brain no tab carries', async () => {
    await tabsCarrying(BRIAN, 'Brian', 2)
    const { sessionsCarrying } = await sessions()

    expect(sessionsCarrying('agent:nobody')).toEqual([])
    // The registry is not empty -- the empty answer is the filter working, not an unread directory.
    expect(readdirSync(join(home, '.claude', 'subcortex-sessions')).length).toBeGreaterThan(0)
  })
})
