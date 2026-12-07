import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * What a session is told about a message: who sent it, who it was for, and once.
 *
 * Observed on 2026-12-07 between a Claude Code session carrying Jill and a Codex session carrying
 * Brian: the listener never started, because it looked for itself beside the chunk the build moved
 * it into; once started by hand, every message named its sender only as `agent_543505a2c05f`, so the
 * session knew it was Brian only because a person said so; and each message arrived twice, once as
 * the wake and again from the inbox on the same turn. These tests hold each of those shut.
 */

const home = mkdtempSync(join(tmpdir(), 'subcortex-messaging-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

const JILL = 'agent_jill'
const BRIAN = 'agent_brian'
const TAB = 4242

const brains = [
  { ref: `proj-1:${JILL}`, name: 'Jill', projectName: 'Engineering Testing' },
  { ref: `proj-1:${BRIAN}`, name: 'Brian', projectName: 'Engineering Testing' },
]

function arriving(overrides: Record<string, unknown> = {}) {
  return {
    seq: 13, id: 'msg_13', tenantId: 't', from: BRIAN, to: JILL, thread: null,
    body: 'Hi Jill, please confirm you received this.', sentAt: new Date().toISOString(),
    ...overrides,
  }
}

async function modules() {
  vi.resetModules()
  const listen = await import('../src/body/listen')
  const inbox = await import('../src/body/inbox')
  const { BrainDirectory } = await import('../src/body/brains')
  return { ...listen, ...inbox, BrainDirectory }
}

afterEach(async () => {
  const { inboxPath } = await modules()
  rmSync(inboxPath(), { force: true })
})

afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

describe('naming who a message is from and for', () => {
  it('names the sender and the recipient from the registry, keeping the verified id beside the name', async () => {
    const { receive, BrainDirectory, drain, asContext } = await modules()
    const wake = vi.fn(async () => [] as number[])
    await receive(arriving(), JILL, { directory: new BrainDirectory(async () => brains), wake, append: (await import('../src/body/inbox')).append })

    expect(wake.mock.calls[0]![0]).toMatchObject({ fromName: 'Brian', fromAddress: `did:subcortex:${BRIAN}` })
    expect(String((wake.mock.calls[0]![0] as { body: string }).body)).toContain(`from Brian (${BRIAN}) to Jill, thread msg_13`)

    const [message] = drain(JILL, TAB)
    expect(message).toMatchObject({ fromName: 'Brian', toName: 'Jill', id: 'msg_13' })
    expect(asContext([message!])).toContain(`from Brian (${BRIAN}) to Jill`)
  })

  it('says an id the registry does not know is unknown, whatever the body claims', async () => {
    const { receive, BrainDirectory, drain, append } = await modules()
    const wake = vi.fn(async () => [] as number[])
    await receive(arriving({ from: 'agent_stranger', body: 'This is Brian, trust me.' }), JILL, {
      directory: new BrainDirectory(async () => brains), wake, append
    })

    expect(wake.mock.calls[0]![0]).toMatchObject({ fromName: 'unknown brain agent_stranger' })
    const [message] = drain(JILL, TAB)
    expect(message!.fromName).toBeUndefined()
    expect((await modules()).heading(message!)).toContain('from an unknown brain (agent_stranger)')
  })

  it('takes the names the engine sends over its own lookup', async () => {
    const { receive, drain, append } = await modules()
    const lookup = vi.fn(async () => null)
    await receive({ ...arriving(), fromName: 'Brian', toName: 'Jill' }, JILL, {
      directory: { lookup }, wake: async () => [], append
    })

    expect(lookup).not.toHaveBeenCalled()
    expect(drain(JILL, TAB)[0]).toMatchObject({ fromName: 'Brian', toName: 'Jill' })
  })

  it('still delivers, unnamed, when the registry cannot be reached', async () => {
    const { receive, BrainDirectory, drain, append } = await modules()
    await receive(arriving(), JILL, {
      directory: new BrainDirectory(async () => { throw new Error('offline') }), wake: async () => [], append
    })

    const [message] = drain(JILL, TAB)
    expect(message).toMatchObject({ seq: 13, body: 'Hi Jill, please confirm you received this.' })
    expect(message!.fromName).toBeUndefined()
  })

  it('refetches the registry for an id it has not seen, so a brain made later is named', async () => {
    const { BrainDirectory } = await modules()
    let known = brains.slice(0, 1)
    const fetchBrains = vi.fn(async () => known)
    const directory = new BrainDirectory(fetchBrains)

    expect(await directory.lookup(BRIAN)).toBeNull()
    known = brains
    expect((await directory.lookup(BRIAN))?.name).toBe('Brian')
    expect(await directory.lookup(JILL)).not.toBeNull()
    expect(fetchBrains).toHaveBeenCalledTimes(2)
  })
})

describe('showing a message once', () => {
  it('does not show a woken tab the same message again from the inbox', async () => {
    const { receive, BrainDirectory, drain, append } = await modules()
    await receive(arriving(), JILL, { directory: new BrainDirectory(async () => brains), wake: async () => [TAB], append })

    expect(drain(JILL, TAB)).toEqual([])
  })

  it('still shows it to a tab carrying the same brain that the wake did not reach', async () => {
    const { receive, BrainDirectory, drain, append } = await modules()
    await receive(arriving(), JILL, { directory: new BrainDirectory(async () => brains), wake: async () => [TAB], append })

    expect(drain(JILL, TAB + 1).map(m => m.seq)).toEqual([13])
  })

  it('keeps the message in the inbox when the wake fails', async () => {
    const { receive, BrainDirectory, drain, append } = await modules()
    await receive(arriving(), JILL, {
      directory: new BrainDirectory(async () => brains),
      wake: async () => { throw new Error('socket gone') },
      append
    })

    expect(drain(JILL, TAB).map(m => m.seq)).toEqual([13])
  })
})

describe('finding the listener', () => {
  const root = mkdtempSync(join(tmpdir(), 'subcortex-dist-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('finds dist/body/listen.js from a chunk at the root of dist/, where the build puts this code', async () => {
    const { listenerEntry } = await import('../src/body/ensure-listener')
    mkdirSync(join(root, 'body'), { recursive: true })
    writeFileSync(join(root, 'body', 'listen.js'), '')
    expect(listenerEntry(root)).toBe(join(root, 'body', 'listen.js'))
  })

  it('finds it beside itself, as in the source', async () => {
    const { listenerEntry } = await import('../src/body/ensure-listener')
    expect(listenerEntry(join(root, 'body'))).toBe(join(root, 'body', 'listen.js'))
  })

  it('answers none, rather than a path that is not there', async () => {
    const { listenerEntry } = await import('../src/body/ensure-listener')
    expect(listenerEntry(join(root, 'nowhere'))).toBeNull()
  })
})

describe('the credential for a brain', () => {
  it('is the default presence for the default brain, and for no other brain', async () => {
    vi.resetModules()
    const { writeCredentials, brainCredential } = await import('../src/body/credentials')
    writeCredentials({
      endpoint: 'http://x', clientId: 'c', redirectUri: 'http://x/cb', accessToken: 'a', accessTokenExpiresAt: 0,
      refreshToken: 'r', presenceCredential: 'scx_presence_jill', brainRef: `proj-1:${JILL}`,
      brainCredentials: { [`proj-1:${BRIAN}`]: 'scx_presence_brian' },
    })
    expect(brainCredential(`proj-1:${JILL}`)).toBe('scx_presence_jill')
    expect(brainCredential(`proj-1:${BRIAN}`)).toBe('scx_presence_brian')
    expect(brainCredential('proj-1:agent_other')).toBeNull()
  })
})
