import { describe, it, expect, vi, afterAll, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The hooks act as the brain this session carries, on the browser sign-in alone.
 *
 * Memory, rules and decisions used to need a project API key pasted into a file, which a person who
 * installed the plugin and signed in never had: they got messaging and nothing else. These tests hold
 * the replacement: the hooks take the sign-in's access token, name the session's brain to the
 * gateway, and do nothing in a session that carries no brain. And because every hook may now
 * refresh that token, refreshing is one process at a time: a refresh token is spent by its use, and
 * the console revokes the whole sign-in when it sees one used twice.
 */

const home = mkdtempSync(join(tmpdir(), 'subcortex-config-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

const freshAccessToken = vi.fn(async () => 'scx_body_fresh')
const listBrains = vi.fn(async () => [
  { ref: 'proj-uuid:agent_jill', name: 'Jill', projectName: 'Engineering Testing', tenantId: 'proj_tenant' }
])

afterAll(() => rmSync(home, { recursive: true, force: true }))

const CREDENTIALS = {
  endpoint: 'https://api.subcortex.app', clientId: 'c', redirectUri: 'http://127.0.0.1/cb',
  accessToken: 'scx_body_old', accessTokenExpiresAt: 0, refreshToken: 'scx_refresh_x',
  brainRef: 'proj-uuid:agent_jill', brainName: 'Jill'
}

async function modules() {
  vi.resetModules()
  vi.doMock('../src/body/oauth', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/body/oauth')>()),
    freshAccessToken
  }))
  vi.doMock('../src/body/brains', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/body/brains')>()),
    listBrains
  }))
  return {
    client: await import('../src/lib/client'),
    credentials: await import('../src/body/credentials'),
    sessions: await import('../src/body/sessions'),
  }
}

beforeEach(() => {
  freshAccessToken.mockClear()
  listBrains.mockClear()
  rmSync(join(home, '.claude'), { recursive: true, force: true })
})

describe('the hooks’ configuration', () => {
  it('acts as the brain this session chose, with the sign-in’s token and the brain’s tenant', async () => {
    const { client, credentials, sessions } = await modules()
    credentials.writeCredentials(CREDENTIALS)
    sessions.rememberChoice('session-1', { brainRef: 'proj-uuid:agent_jill', brainAgentId: 'agent_jill', brainName: 'Jill' })

    expect(await client.getConfig('session-1')).toEqual({
      endpoint: 'https://api.subcortex.app',
      accessToken: 'scx_body_fresh',
      brainRef: 'proj-uuid:agent_jill',
      brainName: 'Jill',
      projectId: 'proj_tenant',
      agentId: 'agent_jill',
    })
  })

  it('is nothing in a session that carries no brain, on a computer that is signed in', async () => {
    const { client, credentials } = await modules()
    credentials.writeCredentials(CREDENTIALS)

    expect(await client.getConfig('session-without-a-brain')).toBeNull()
    // Not even a token refresh: a session with no brain makes no call at all.
    expect(freshAccessToken).not.toHaveBeenCalled()
  })

  it('is nothing on a computer that is not signed in', async () => {
    const { client, sessions } = await modules()
    sessions.rememberChoice('session-1', { brainRef: 'proj-uuid:agent_jill', brainAgentId: 'agent_jill' })

    expect(await client.getConfig('session-1')).toBeNull()
  })

  it('learns a brain’s tenant once and remembers it', async () => {
    const { client, credentials, sessions } = await modules()
    credentials.writeCredentials(CREDENTIALS)
    sessions.rememberChoice('session-1', { brainRef: 'proj-uuid:agent_jill', brainAgentId: 'agent_jill' })

    await client.getConfig('session-1')
    await client.getConfig('session-1')
    expect(listBrains).toHaveBeenCalledTimes(1)
  })

  it('names the session’s brain to the gateway on every request', async () => {
    const { client } = await modules()
    const sdk = client.createClient({
      endpoint: 'https://api.subcortex.app', accessToken: 'scx_body_fresh', brainRef: 'proj-uuid:agent_jill',
      projectId: 'proj_tenant', agentId: 'agent_jill'
    })
    // The SDK keeps the headers it was given; the gateway resolves this one and scopes to it.
    expect(JSON.stringify(sdk)).toContain('proj-uuid:agent_jill')
  })
})

describe('refreshing the sign-in, one process at a time', () => {
  it('never runs two refreshes at once', async () => {
    vi.resetModules()
    vi.doUnmock('../src/body/oauth')
    const { withRefreshLock } = await import('../src/body/oauth')
    const lock = join(home, 'refresh.lock')
    let inside = 0
    let most = 0
    const work = () => withRefreshLock(async () => {
      inside += 1
      most = Math.max(most, inside)
      await new Promise(resolve => setTimeout(resolve, 30))
      inside -= 1
      return 'done'
    }, lock)

    expect(await Promise.all([work(), work(), work()])).toEqual(['done', 'done', 'done'])
    expect(most).toBe(1)
    expect(existsSync(lock)).toBe(false)
  })

  it('takes over a lock left behind by a process that died holding it', async () => {
    vi.resetModules()
    vi.doUnmock('../src/body/oauth')
    const { withRefreshLock } = await import('../src/body/oauth')
    const lock = join(home, 'stale.lock')
    writeFileSync(lock, '99999')
    const longAgo = new Date(Date.now() - 60_000)
    utimesSync(lock, longAgo, longAgo)

    expect(await withRefreshLock(async () => 'refreshed', lock)).toBe('refreshed')
  })

  it('gives the lock back when the refresh fails', async () => {
    vi.resetModules()
    vi.doUnmock('../src/body/oauth')
    const { withRefreshLock } = await import('../src/body/oauth')
    const lock = join(home, 'failing.lock')

    await expect(withRefreshLock(async () => { throw new Error('refused') }, lock)).rejects.toThrow('refused')
    expect(existsSync(lock)).toBe(false)
  })
})
