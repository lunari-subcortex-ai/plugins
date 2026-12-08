import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'

/**
 * The plugin's half of the OAuth flow, executed.
 *
 * Every other test in this repository and in the console covers one side or the other: the
 * console's handlers are tested against mocked callers, and the plugin's code had been typechecked
 * and never run. So the thing neither proved was whether **this client** speaks the protocol
 * **that server** implements — discovery, dynamic registration, PKCE with a real S256 challenge, a
 * loopback callback on an ephemeral port, the token exchange, and what it does with what comes
 * back.
 *
 * The console's consent screen is a person signing in and clicking, and it stays that way: an
 * agent that approved a grant on somebody's behalf would have removed the property the whole flow
 * exists for. So this runs the client against a server that implements the console's contract and
 * grants without asking, which exercises every line of the client and asks nobody to pretend the
 * consent happened.
 *
 * What the stub asserts about the client, rather than merely answering it:
 *   - the registration body is what the console's schema accepts;
 *   - `code_challenge_method` is S256 and the challenge is the real SHA-256 of the verifier it
 *     later sends — the one thing a client can get wrong in a way no type checker sees;
 *   - the redirect it registers is the loopback it is listening on;
 *   - the verifier presented at the token endpoint matches the challenge from the authorize step.
 */

// The credential file lives under the home directory, so the test gets its own. Mocked at the
// module boundary rather than spied on: an ESM namespace is not configurable, so a spy throws.
let home = mkdtempSync(join(tmpdir(), 'subcortex-plugin-'))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => home
}))

let server: Server
let base: string
/** How many live Presences the stub engine says took a message; set per test, 0 by default. */
let deliveredTo = 0
let seen: {
  registration?: Record<string, unknown>
  authorize?: URLSearchParams
  token?: URLSearchParams
  presence?: Record<string, unknown>
  message?: Record<string, unknown>
  messageAuth?: string
} = {}

/** A console that implements the contract and approves without a person, for this test only. */
function stubConsole(): Promise<void> {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', base)
    const json = (body: unknown, status = 200) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    const readBody = (): Promise<string> => new Promise((resolve) => {
      let data = ''
      request.on('data', chunk => { data += chunk })
      request.on('end', () => resolve(data))
    })

    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json({
        issuer: base,
        authorization_endpoint: `${base}/api/oauth/authorize`,
        token_endpoint: `${base}/api/oauth/token`,
        registration_endpoint: `${base}/api/oauth/register`,
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: ['brains.read', 'memory.read', 'memory.write', 'presence.hold']
      })
    }

    if (url.pathname === '/api/oauth/register') {
      return readBody().then((raw) => {
        seen.registration = JSON.parse(raw)
        json({ client_id: 'bdy_test_client', redirect_uris: seen.registration!.redirect_uris }, 201)
      })
    }

    if (url.pathname === '/api/oauth/authorize') {
      seen.authorize = url.searchParams
      // What a person's click produces. There is no browser here to follow a 302, so the stub
      // calls the loopback callback itself — which is the same request the browser would make.
      const redirect = new URL(url.searchParams.get('redirect_uri')!)
      redirect.searchParams.set('code', 'test_authorization_code')
      redirect.searchParams.set('state', url.searchParams.get('state')!)
      response.writeHead(302, { Location: redirect.toString() })
      response.end()
      void fetch(redirect.toString()).catch(() => {})
      return
    }

    if (url.pathname === '/api/oauth/token') {
      return readBody().then((raw) => {
        seen.token = new URLSearchParams(raw)
        json({
          access_token: 'scx_body_access',
          refresh_token: 'scx_body_refresh',
          expires_in: 3600,
          subcortex: {
            brain: { ref: 'proj-1:agent:jill', name: 'Jill', project: 'Engineering Testing' },
            presence: {
              credential: 'scx_presence_pres_one.secret',
              stream_url: `${base}/api/v1/connective/body/stream`,
              messages_url: `${base}/api/v1/connective/body/messages`
            }
          }
        })
      })
    }

    if (url.pathname === '/api/mcp') {
      // `use` asks the brain's own tool catalog which brains the account can carry, through the
      // body's access token — the same call a model makes.
      return readBody().then(() => json({
        jsonrpc: '2.0',
        id: 1,
        result: {
          structuredContent: {
            active: 'proj-1:agent:jill',
            brains: [
              { ref: 'proj-1:agent:jill', name: 'Jill', projectName: 'Engineering Testing' },
              { ref: 'proj-1:agent:brian', name: 'Brian', projectName: 'Engineering Testing' }
            ]
          }
        }
      }))
    }

    if (url.pathname === '/api/v1/connective/body/messages') {
      return readBody().then((raw) => {
        seen.message = JSON.parse(raw)
        seen.messageAuth = request.headers.authorization
        json({ message: { seq: 12, id: 'msg_12', thread: seen.message!.thread ?? null }, delivered_to: deliveredTo }, 201)
      })
    }

    if (url.pathname === '/api/mcp/presence') {
      return readBody().then((raw) => {
        seen.presence = raw ? JSON.parse(raw) : {}
        const asked = (seen.presence as { brain?: string }).brain
        json({
          brain: { ref: asked ?? 'proj-1:agent:jill', name: 'Brian', project: 'Engineering Testing' },
          presence: {
            id: 'pres_two',
            credential: 'scx_presence_pres_two.secret',
            stream_url: `${base}/api/v1/connective/body/stream`,
            messages_url: `${base}/api/v1/connective/body/messages`,
            offset: 0
          }
        })
      })
    }

    response.writeHead(404).end('no')
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      resolve()
    })
  })
}

/**
 * Stand in for the browser.
 *
 * `connect` prints the authorize URL and asks the operating system to open it. There is no browser
 * here and no `xdg-open`, so the test watches what the client printed and fetches it — the same
 * request a browser makes, which is what causes the stub to deliver the code to the loopback
 * callback. Watching the printed URL rather than reaching inside the client also checks something
 * worth checking: that a person on a machine with no opener is given a URL they can use.
 */
function browserFollowsPrintedUrl(): () => void {
  const original = process.stderr.write.bind(process.stderr)
  const restore = () => { process.stderr.write = original }
  process.stderr.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    const match = /https?:\/\/\S*\/api\/oauth\/authorize\?\S+/.exec(text)
    if (match) void fetch(match[0].trim()).catch(() => {})
    return (original as (c: unknown, ...r: unknown[]) => boolean)(chunk, ...rest)
  }) as typeof process.stderr.write
  return restore
}

beforeEach(async () => {
  // The browser is played by `browserFollowsPrintedUrl`; never open a real one from a test run.
  process.env.SUBCORTEX_NO_BROWSER = '1'
  seen = {}
  deliveredTo = 0
  home = mkdtempSync(join(tmpdir(), 'subcortex-plugin-'))
  await stubConsole()
  vi.resetModules()
})

afterEach(() => {
  server?.close()
  rmSync(home, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('connect', () => {
  it('discovers, registers, proves PKCE and stores what comes back', async () => {
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    const result = await connect(base).finally(restore)

    // Registration says what the console's schema accepts, and asks for every scope: without
    // presence.hold the body has memory and no stream.
    expect(seen.registration).toMatchObject({
      client_name: 'Claude Code',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token']
    })
    expect(String(seen.registration!.scope)).toContain('presence.hold')
    const redirects = seen.registration!.redirect_uris as string[]
    expect(redirects[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback\//)

    // The authorize step: S256, the registered redirect, and the resource it is for.
    expect(seen.authorize!.get('code_challenge_method')).toBe('S256')
    expect(seen.authorize!.get('redirect_uri')).toBe(redirects[0])
    expect(seen.authorize!.get('resource')).toBe(`${base}/api/mcp`)
    expect(seen.authorize!.get('response_type')).toBe('code')

    // **The challenge is the real digest of the verifier it later presents.** A client can get
    // this wrong in a way no type checker sees, and the server would refuse every exchange.
    const verifier = seen.token!.get('code_verifier')!
    const expected = createHash('sha256').update(verifier).digest('base64url')
    expect(seen.authorize!.get('code_challenge')).toBe(expected)

    // The exchange sends the code, the client and the same redirect.
    expect(seen.token!.get('grant_type')).toBe('authorization_code')
    expect(seen.token!.get('code')).toBe('test_authorization_code')
    expect(seen.token!.get('client_id')).toBe('bdy_test_client')
    expect(seen.token!.get('redirect_uri')).toBe(redirects[0])

    // And what it kept.
    expect(result.credentials.brainName).toBe('Jill')
    expect(result.presenceUnavailable).toBeNull()
    expect(result.presence?.streamUrl).toContain('/connective/body/stream')
  })

  it('writes the credential file readable by this account alone', async () => {
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)
    const path = join(home, '.claude', 'subcortex-body.json')
    expect(existsSync(path)).toBe(true)

    const held = JSON.parse(readFileSync(path, 'utf-8'))
    expect(held.accessToken).toBe('scx_body_access')
    expect(held.refreshToken).toBe('scx_body_refresh')
    expect(held.presenceCredential).toBe('scx_presence_pres_one.secret')
    // The access token's life is recorded as an absolute time, so a refresh is decided without
    // trusting how long the process has been running.
    expect(held.accessTokenExpiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000))
  })

  it('refuses a server that does not offer S256, rather than falling back to plain', async () => {
    server.close()
    await new Promise<void>((resolve) => {
      server = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/a`,
          token_endpoint: `${base}/t`,
          registration_endpoint: `${base}/r`,
          code_challenge_methods_supported: ['plain']
        }))
      })
      server.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
        resolve()
      })
    })

    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    // `plain` binds a code to nothing worth having, so a client that accepts it is a client whose
    // PKCE is decorative.
    await expect(connect(base)).rejects.toThrow(/S256/)
  })
})

describe('collectPresence', () => {
  it('asks for a named brain and a label, and keeps a credential per brain', async () => {
    vi.resetModules()
    const { connect, collectPresence } = await import('../src/body/oauth')
    const { brainCredential } = await import('../src/body/credentials')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    const credential = await collectPresence({ brain: 'proj-1:agent:brian', label: 'claude-code pid 123' })

    // The brain is named, which is what lets one body carry a different brain in each tab.
    expect(seen.presence).toEqual({ brain: 'proj-1:agent:brian', label: 'claude-code pid 123' })
    expect(credential).toBe('scx_presence_pres_two.secret')

    // Kept per brain. One field would have the most recent bind overwrite the rest, and four tabs
    // on one brain would end up sharing a stream with another tab silently disconnected.
    expect(brainCredential('proj-1:agent:brian')).toBe('scx_presence_pres_two.secret')
    const held = JSON.parse(readFileSync(join(home, '.claude', 'subcortex-body.json'), 'utf-8'))
    // The default brain's credential is untouched by a tab collecting its own.
    expect(held.presenceCredential).toBe('scx_presence_pres_one.secret')
  })
})

describe('use and leave, the commands themselves', () => {
  /**
   * Run as a tab.
   *
   * `use` binds the session it is typed in by walking up its own parents to the Claude Code
   * process — starting at the parent, never at itself, because a command is always a child of the
   * session that ran it. So the stand-in answers for `process.ppid`, which is the walk's first
   * step and the thing a terminal would be.
   */
  const tabPid = process.ppid

  function pretendToBeATab(pid: number) {
    return vi.doMock('../src/body/wake', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../src/body/wake')>()),
      liveSessionSockets: () => [`/run/user/1000/cc-socks/${pid}.sock`]
    }))
  }

  it('binds this tab to the named brain and mints a presence for it', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    // The walk ends at this process, which is what a hook or a command run inside a session finds.
    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { cmdUse } = await import('../src/body/cli')
    const { liveBindings, forget } = await import('../src/body/sessions')

    const code = await cmdUse('Brian')
    expect(code).toBe(0)

    // It asked for Brian by name and got a presence for Brian, labelled with the tab.
    expect(seen.presence).toMatchObject({ brain: 'proj-1:agent:brian' })
    expect(String((seen.presence as { label?: string }).label)).toContain(String(tabPid))

    // And the tab is bound, which is what the wake reads.
    const bound = liveBindings().find(b => b.pid === tabPid)
    expect(bound?.brainName).toBe('Brian')
    expect(bound?.brainAgentId).toBe('agent:brian')

    forget(tabPid)
  })

  it('remembers the choice under the session id, so a resume carries the same brain', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    await pretendToBeATab(tabPid)
    vi.resetModules()
    const sessions = await import('../src/body/sessions')
    // What the SessionStart hook wrote when this session opened: its id, and no brain.
    sessions.register(sessions.bindingAtStart('session-abc', tabPid))
    const { cmdUse, cmdLeave } = await import('../src/body/cli')

    await cmdUse('Brian')
    // The process is gone after a restart; the choice is what a resume reads.
    expect(sessions.bindingAtStart('session-abc', tabPid + 1)).toMatchObject({ brainName: 'Brian', brainAgentId: 'agent:brian' })

    await cmdLeave()
    expect(sessions.bindingAtStart('session-abc', tabPid + 2).brainAgentId).toBeNull()
  })

  it('names the brains the account can carry when the name does not match', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { cmdUse } = await import('../src/body/cli')

    let said = ''
    const originalErr = process.stderr.write.bind(process.stderr)
    process.stderr.write = ((chunk: string | Uint8Array) => {
      said += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
      return true
    }) as typeof process.stderr.write

    const code = await cmdUse('Nobody')
    process.stderr.write = originalErr

    // A name that matches nothing is answered with what there is, rather than a bare refusal: the
    // person is choosing between brains they may not have named before.
    expect(code).toBe(1)
    expect(said).toContain('Jill')
    expect(said).toContain('Brian')
  })

  it('leave unbinds this tab and leaves the machine connected', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { cmdUse, cmdLeave } = await import('../src/body/cli')
    const { liveBindings } = await import('../src/body/sessions')
    const { readCredentials } = await import('../src/body/credentials')

    await cmdUse('Jill')
    expect(liveBindings().some(b => b.pid === tabPid)).toBe(true)

    expect(await cmdLeave()).toBe(0)

    // The tab stops carrying a brain; the body keeps its authorization, which is the distinction
    // the command's own wording insists on.
    expect(liveBindings().some(b => b.pid === tabPid)).toBe(false)
    expect(readCredentials()?.accessToken).toBe('scx_body_access')
  })

  it('connecting from a session makes that session carry the brain chosen at sign-in', async () => {
    await pretendToBeATab(tabPid)
    vi.resetModules()
    const sessions = await import('../src/body/sessions')
    // What the SessionStart hook wrote when this session opened: its id, and no brain.
    sessions.register(sessions.bindingAtStart('session-connecting', tabPid))
    const { cmdConnect } = await import('../src/body/cli')

    process.env.SUBCORTEX_ENDPOINT = base
    const restore = browserFollowsPrintedUrl()
    try {
      expect(await cmdConnect()).toBe(0)
    } finally {
      restore()
      delete process.env.SUBCORTEX_ENDPOINT
    }

    // Carried now, and again when this session is resumed: connecting is the whole of starting.
    expect(sessions.liveBindings().find(b => b.pid === tabPid)).toMatchObject({ brainName: 'Jill', brainAgentId: 'agent:jill' })
    expect(sessions.bindingAtStart('session-connecting', tabPid + 1)).toMatchObject({ brainName: 'Jill' })
    sessions.forget(tabPid)
  })

  it('sends as the brain this tab carries, not the machine\'s default brain', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    // The machine connected as Jill; this tab carries Brian.
    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { cmdUse, cmdSend } = await import('../src/body/cli')
    const { forget } = await import('../src/body/sessions')
    await cmdUse('Brian')

    expect(await cmdSend('Jill', 'From the Brian tab', { thread: 'msg_7' })).toBe(0)
    // Signed with Brian's presence, which is what the engine takes `from` from.
    expect(seen.messageAuth).toBe('Bearer scx_presence_pres_two.secret')
    expect(seen.message).toEqual({ to: 'agent:jill', body: 'From the Brian tab', thread: 'msg_7' })

    forget(tabPid)
  })

  it('signs as the default brain in a tab registered on it, without a `use`', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    // A tab that chose the machine's default brain: registered on it, with no per-brain credential of its own.
    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { register, forget } = await import('../src/body/sessions')
    register({ pid: tabPid, brainRef: 'proj-1:agent:jill', brainAgentId: 'agent:jill', brainName: 'Jill', startedAt: new Date().toISOString() })
    const { cmdSend } = await import('../src/body/cli')

    expect(await cmdSend('Brian', 'From a fresh Jill tab')).toBe(0)
    expect(seen.messageAuth).toBe('Bearer scx_presence_pres_one.secret')

    forget(tabPid)
  })

  it('refuses to send from a tab that never registered, rather than speaking as the machine\'s default brain', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    // The machine connected as Jill. This tab is a Claude Code session with no registration at all, which
    // happens when the SessionStart hook could not find its process. It has chosen no brain, so it must not
    // be handed Jill: that would let it send as a brain it does not carry.
    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { forget, read } = await import('../src/body/sessions')
    forget(tabPid)
    expect(read(tabPid)).toBeNull()
    const { cmdSend } = await import('../src/body/cli')

    expect(await cmdSend('Brian', 'Must not go out as Jill')).toBe(1)
    expect(seen.message).toBeUndefined()
  })

  it('refuses to send from a tab whose brain it holds no presence for, rather than speaking as another', async () => {
    vi.resetModules()
    const { connect } = await import('../src/body/oauth')
    const restore = browserFollowsPrintedUrl()
    await connect(base).finally(restore)

    await pretendToBeATab(tabPid)
    vi.resetModules()
    const { register, forget } = await import('../src/body/sessions')
    register({ pid: tabPid, brainRef: 'proj-1:agent:brian', brainAgentId: 'agent:brian', brainName: 'Brian', startedAt: new Date().toISOString() })
    const { cmdSend } = await import('../src/body/cli')

    expect(await cmdSend('Jill', 'Must not go out as Jill')).toBe(1)
    expect(seen.message).toBeUndefined()

    forget(tabPid)
  })
})

describe('parsing send', () => {
  it('reads the message from stdin when it is given as -, so nothing in it needs escaping', async () => {
    const { parseSend } = await import('../src/body/cli')
    expect(parseSend(['Brian', '-'])).toEqual({ to: 'Brian', text: '', thread: undefined, fromStdin: true })
  })

  it('takes a thread from anywhere after the recipient and leaves the words of the message', async () => {
    const { parseSend } = await import('../src/body/cli')
    expect(parseSend(['Brian', '--thread', 'msg_9', 'Got', 'it'])).toEqual({ to: 'Brian', text: 'Got it', thread: 'msg_9', fromStdin: false })
    expect(parseSend(['Brian', '--thread', 'msg_9', '-'])).toMatchObject({ thread: 'msg_9', fromStdin: true })
  })
})

it('sends to the resolved Brain ID and refuses unknown names', async () => {
  // Sent from a terminal, which is no Claude Code tab, so the body's default brain speaks. Said outright:
  // this test once inherited an earlier test's tab and passed only because an unregistered tab was then
  // handed the machine's default brain, the impersonation the sender now refuses.
  vi.resetModules()
  await vi.doMock('../src/body/wake', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/body/wake')>()),
    liveSessionSockets: () => []
  }))
  vi.resetModules()
  const { connect } = await import('../src/body/oauth')
  const restore = browserFollowsPrintedUrl()
  await connect(base).finally(restore)
  const { cmdSend } = await import('../src/body/cli')

  expect(await cmdSend('Brian', 'Round trip')).toBe(0)
  expect(seen.message).toEqual({ to: 'agent:brian', body: 'Round trip' })

  seen.message = undefined
  expect(await cmdSend('Unknown Brain', 'Do not store this')).toBe(1)
  expect(seen.message).toBeUndefined()
})

it('tells the person how many sessions took a message, and says so when none did', async () => {
  vi.resetModules()
  const { connect } = await import('../src/body/oauth')
  const restore = browserFollowsPrintedUrl()
  await connect(base).finally(restore)

  const tabPid = process.ppid
  await vi.doMock('../src/body/wake', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/body/wake')>()),
    liveSessionSockets: () => [`/run/user/1000/cc-socks/${tabPid}.sock`]
  }))
  vi.resetModules()
  const { register, forget } = await import('../src/body/sessions')
  register({ pid: tabPid, brainRef: 'proj-1:agent:jill', brainAgentId: 'agent:jill', brainName: 'Jill', startedAt: new Date().toISOString() })
  const { cmdSend } = await import('../src/body/cli')

  const said = async (count: number) => {
    deliveredTo = count
    let out = ''
    const write = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: string | Uint8Array) => { out += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(); return true }) as typeof process.stdout.write
    try { expect(await cmdSend('Brian', 'Counting')).toBe(0) } finally { process.stdout.write = write }
    return out
  }

  expect(await said(3)).toContain('Delivered to 3 live Presences.')
  expect(await said(1)).toContain('Delivered to 1 live Presence.')
  // None took it: the message is in the log and arrives when a session carrying Brian opens.
  expect(await said(0)).toContain('No session carrying it is open; it arrives when one opens.')

  forget(tabPid)
})

describe('opening the browser to sign in', () => {
  it('uses the opener each platform has, Windows\' own on WSL, with no shell to split the URL', async () => {
    const { browserOpeners } = await import('../src/body/oauth')
    expect(browserOpeners('darwin', false)).toEqual([['open', []]])
    expect(browserOpeners('linux', false)).toEqual([['xdg-open', []]])
    // `start` is a cmd.exe built-in, not a program: the old opener never opened on Windows.
    expect(browserOpeners('win32', false)).toEqual([['rundll32', ['url.dll,FileProtocolHandler']]])
    // WSL has no xdg-open; the Windows browser is reached through wslview or rundll32.exe.
    expect(browserOpeners('linux', true).map(([program]) => program))
      .toEqual(['wslview', 'rundll32.exe', '/mnt/c/Windows/System32/rundll32.exe', 'xdg-open'])
  })
})

describe('waiting for the sign-in', () => {
  it('gives up when the person does not finish, instead of waiting forever', async () => {
    const { listen } = await import('../src/body/oauth')
    const { server, waitForCode } = await listen('/callback/x', 'state', 50)
    await expect(waitForCode).rejects.toThrow(/not finished within 10 minutes/)
    server.close()
  })
})
