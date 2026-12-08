import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The inbox is routed too, not just the wake.
 *
 * Delivery has two halves: the wake, which puts a message in front of a window immediately, and the
 * inbox, which the `UserPromptSubmit` hook drains on the next turn. The wake has always filtered by
 * brain (`sessionsCarrying`, covered in routing.test.ts). The inbox did not: every record was
 * `{seq, from, body, thread?, at}` with no recipient, one file for the whole machine, and `drain()`
 * took all of it. So whichever window typed next absorbed every brain's messages, and `asContext`
 * told it they "arrived for the brain this session carries" — which it had no way to know.
 *
 * Observed on 2026-12-07 in a real session: five messages, three addressed to one brain and two to
 * another, all shown to a single window carrying neither. The four-tab fan-out was gated by then,
 * and passed, because it gates the decision function the wake calls and this path never called it.
 * Hence these tests: the guarantee is "only the tabs carrying that brain", and it has to hold on
 * whichever half delivers.
 */

const home = mkdtempSync(join(tmpdir(), 'subcortex-inbox-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

const BRIAN = 'agent:brian'
const JILL = 'agent:jill'

async function inbox() {
  vi.resetModules()
  return await import('../src/body/inbox')
}

function message(seq: number, forBrainAgentId: string, body: string) {
  return { seq, from: `did:subcortex:${forBrainAgentId}`, body, at: new Date().toISOString(), forBrainAgentId }
}

afterEach(async () => {
  const { inboxPath } = await inbox()
  rmSync(inboxPath(), { force: true })
})

afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

describe('draining the inbox', () => {
  it('gives a tab only its own brain\'s messages', async () => {
    const { append, drain } = await inbox()
    append(message(1, BRIAN, 'for Brian, first'))
    append(message(2, JILL, 'for Jill'))
    append(message(3, BRIAN, 'for Brian, second'))

    const brians = drain(BRIAN)

    expect(brians.map(m => m.body)).toEqual(['for Brian, first', 'for Brian, second'])
    expect(brians.map(m => m.forBrainAgentId)).toEqual([BRIAN, BRIAN])
  })

  it('leaves the other brain\'s messages for its own tab, rather than emptying the file', async () => {
    const { append, drain } = await inbox()
    append(message(1, BRIAN, 'for Brian'))
    append(message(2, JILL, 'for Jill'))

    drain(BRIAN)
    // The Jill tab types next and still finds its message. Before the fix the Brian drain took it.
    const jills = await inbox().then(m => m.drain(JILL))

    expect(jills.map(m => m.body)).toEqual(['for Jill'])
  })

  it('gives a tab carrying one brain nothing when every message is for another', async () => {
    const { append, drain } = await inbox()
    append(message(1, JILL, 'for Jill alone'))

    expect(drain(BRIAN)).toEqual([])
    // And it is still there afterwards.
    expect(await inbox().then(m => m.drain(JILL))).toHaveLength(1)
  })

  it('drops a record naming no recipient instead of handing it to whoever drained', async () => {
    const { inboxPath, drain } = await inbox()
    // A record written before the field existed. It cannot be routed; misdelivering it is the bug.
    const { appendFileSync } = await import('node:fs')
    appendFileSync(inboxPath(), JSON.stringify({ seq: 1, from: 'x', body: 'unaddressed', at: 'now' }) + '\n')

    expect(drain(BRIAN)).toEqual([])
    expect(await inbox().then(m => m.drain(JILL))).toEqual([])
  })

  it('keeps a message that arrives while a drain is running', async () => {
    const { append, inboxPath } = await inbox()
    append(message(1, BRIAN, 'for Brian'))
    append(message(2, JILL, 'for Jill'))
    const file = inboxPath()
    const during = JSON.stringify(message(3, JILL, 'arrived mid-drain'))

    // The daemon appends to the fresh file in the window between the rename and the put-back.
    // Mocked at the module boundary, not spied: an ESM namespace is not configurable.
    vi.doMock('node:fs', async (importOriginal) => {
      const real = await importOriginal<typeof import('node:fs')>()
      return {
        ...real,
        default: real,
        renameSync: (from: Parameters<typeof real.renameSync>[0], to: Parameters<typeof real.renameSync>[1]) => {
          real.renameSync(from, to)
          real.appendFileSync(file, during + '\n', { mode: 0o600 })
        },
      }
    })
    vi.resetModules()
    const { drain } = await import('../src/body/inbox')
    expect(drain(BRIAN).map(m => m.body)).toEqual(['for Brian'])
    vi.doUnmock('node:fs')

    // Both of Jill's survive: the one put back, and the one that landed mid-drain.
    const jills = await inbox().then(m => m.drain(JILL))
    expect(jills.map(m => m.body).sort()).toEqual(['arrived mid-drain', 'for Jill'])
  })

  it('writes the recipient on the record, so the file itself says who each message is for', async () => {
    const { append, inboxPath } = await inbox()
    append(message(1, BRIAN, 'for Brian'))

    const lines = readFileSync(inboxPath(), 'utf-8').trim().split('\n').map(l => JSON.parse(l))
    expect(lines).toHaveLength(1)
    expect(lines[0].forBrainAgentId).toBe(BRIAN)
  })

  it('leaves no file behind after a drain', async () => {
    const { append, drain, inboxPath } = await inbox()
    append(message(1, JILL, 'one'))
    drain(JILL)
    drain(JILL)
    // Each drain renames the inbox aside and must remove it; a leftover `<inbox>.<pid>.taken` per
    // drain is what piled up on a real machine when the removal silently failed (2026-12-08).
    const dir = inboxPath().slice(0, inboxPath().lastIndexOf('/'))
    expect(readdirSync(dir).filter(name => name.includes('.taken'))).toEqual([])
  })

  it('answers nothing when the file does not exist', async () => {
    const { drain, inboxPath } = await inbox()
    rmSync(inboxPath(), { force: true })
    expect(existsSync(inboxPath())).toBe(false)
    expect(drain(BRIAN)).toEqual([])
  })
})
