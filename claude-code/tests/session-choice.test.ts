import { describe, it, expect, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A session carries the brain it chose, and only that one, across a restart.
 *
 * Observed on 2026-12-07: after WSL restarted, four sessions came back carrying Jill — the machine's
 * default brain — one of them in an unrelated project, because the SessionStart hook registered every
 * window with the default. A message to Jill would have woken all four. A session now carries a
 * brain only because `use` was run in it, and a resume (a new process, the same session id) carries
 * that choice again.
 */

const home = mkdtempSync(join(tmpdir(), 'subcortex-choice-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

afterAll(() => rmSync(home, { recursive: true, force: true }))

async function sessions() {
  vi.resetModules()
  return await import('../src/body/sessions')
}

const JILL = { brainRef: 'proj-1:agent_jill', brainAgentId: 'agent_jill', brainName: 'Jill' }

describe('which brain a session starts with', () => {
  it('is none for a session that never chose one, on a machine connected as Jill', async () => {
    const { bindingAtStart } = await sessions()
    const binding = bindingAtStart('fresh-session', 1001, '/somewhere/else')
    expect(binding).toMatchObject({ sessionId: 'fresh-session', pid: 1001, brainRef: null, brainAgentId: null })
  })

  it('is the brain the session chose, when it resumes as a new process', async () => {
    const { rememberChoice, bindingAtStart } = await sessions()
    rememberChoice('jill-session', JILL)
    expect(bindingAtStart('jill-session', 2002)).toMatchObject({ pid: 2002, ...JILL })
  })

  it('is none again after the session leaves its brain', async () => {
    const { rememberChoice, forgetChoice, bindingAtStart } = await sessions()
    rememberChoice('leaving-session', JILL)
    forgetChoice('leaving-session')
    expect(bindingAtStart('leaving-session', 3003).brainAgentId).toBeNull()
  })

  it('keeps one session\'s choice apart from another\'s', async () => {
    const { rememberChoice, choiceFor } = await sessions()
    rememberChoice('a', JILL)
    rememberChoice('b', { brainRef: 'proj-1:agent_brian', brainAgentId: 'agent_brian', brainName: 'Brian' })
    expect(choiceFor('a')?.brainName).toBe('Jill')
    expect(choiceFor('b')?.brainName).toBe('Brian')
  })

  it('keeps nothing for a session with no id, since there is nothing to resume', async () => {
    const { rememberChoice, choiceFor } = await sessions()
    rememberChoice(undefined, JILL)
    expect(choiceFor(undefined)).toBeNull()
  })

  it('drops a choice a month old on the next write', async () => {
    const { rememberChoice, choiceFor } = await sessions()
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()
    writeFileSync(join(home, '.claude', 'subcortex-session-brains.json'), JSON.stringify({ stale: { ...JILL, chosenAt: old } }))
    rememberChoice('current', JILL)
    expect(choiceFor('stale')).toBeNull()
    expect(choiceFor('current')?.brainName).toBe('Jill')
  })
})
