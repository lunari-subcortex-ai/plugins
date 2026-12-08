import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { AddressInfo } from 'node:net'
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { accessTokenIsFresh, readCredentials, rememberBrainCredential, writeCredentials, type BodyCredentials } from './credentials'

/**
 * Connecting this body: OAuth 2.1 with PKCE, exactly as any other body does it.
 *
 * Nothing here is particular to Claude Code. The server publishes RFC 8414 metadata, registration
 * is open (RFC 7591), and every body is a public client — so this is the same handshake the Codex
 * plugin makes, and the tenth integration will make. **Nobody copies a secret:** the person signs
 * in in their browser, and what this body ends up holding arrives inside the token exchange.
 *
 * The redirect is loopback on an ephemeral port, which is why the server relaxes the port when
 * matching a registered loopback URI — a CLI's port differs between runs.
 */

const DEFAULT_ENDPOINT = 'https://api.subcortex.app'

/** Everything this body asks for. Without `presence.hold` it has memory and no stream. */
const SCOPES = ['brains.read', 'memory.read', 'memory.write', 'presence.hold'] as const

interface Metadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint: string
  code_challenge_methods_supported?: string[]
}

function base64url(buffer: Buffer): string {
  return buffer.toString('base64url')
}

async function discover(endpoint: string): Promise<Metadata> {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`)
  if (!response.ok) throw new Error(`Discovery failed: ${response.status}`)
  const metadata = (await response.json()) as Metadata
  // A client that proceeds without S256 is a client that would accept `plain`, which binds a code
  // to nothing worth having.
  if (!metadata.code_challenge_methods_supported?.includes('S256')) {
    throw new Error('This server does not offer PKCE with S256; refusing to continue.')
  }
  return metadata
}

async function register(metadata: Metadata, redirectUri: string): Promise<string> {
  const response = await fetch(metadata.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: [redirectUri],
      client_name: 'Claude Code',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: SCOPES.join(' '),
    }),
  })
  if (!response.ok) throw new Error(`Registration failed: ${response.status} ${await response.text()}`)
  const client = (await response.json()) as { client_id?: string }
  if (!client.client_id) throw new Error('Registration returned no client_id')
  return client.client_id
}

/** Open the person's browser, and say so plainly when it cannot be opened. */
/**
 * The programs that can open a URL in the person's browser here, most specific first.
 *
 * Measured on 2026-12-08, when connecting from Claude Code on WSL printed the sign-in link into a
 * tool's output, which nobody reads, and opened nothing: the only opener tried was `xdg-open`, which
 * WSL does not have. Windows' own `rundll32.exe` is reachable from WSL and opens the Windows default
 * browser; `wslview` does the same where wslu is installed. On native Windows the old code ran
 * `start`, which is a cmd.exe built-in and not a program, so it never opened there either.
 * `rundll32 url.dll,FileProtocolHandler` takes the URL as one argument with no shell in between, so
 * the `&` in an OAuth URL cannot split it.
 */
export function browserOpeners(platform: NodeJS.Platform, isWsl: boolean): Array<[string, string[]]> {
  if (platform === 'darwin') return [['open', []]]
  if (platform === 'win32') return [['rundll32', ['url.dll,FileProtocolHandler']]]
  if (isWsl) {
    return [
      ['wslview', []],
      ['rundll32.exe', ['url.dll,FileProtocolHandler']],
      ['/mnt/c/Windows/System32/rundll32.exe', ['url.dll,FileProtocolHandler']],
      ['xdg-open', []],
    ]
  }
  return [['xdg-open', []]]
}

/** Whether this is Linux running under WSL, where the browser is the Windows one. */
function runningUnderWsl(): boolean {
  if (process.platform !== 'linux') return false
  if (process.env.WSL_DISTRO_NAME) return true
  try {
    return /microsoft/i.test(readFileSync('/proc/version', 'utf-8'))
  } catch {
    return false
  }
}

/**
 * Open the URL in the person's browser. Resolves whether a browser opener started.
 *
 * Tries each opener in turn: a missing program arrives as an asynchronous `error` event, not a
 * throw, so each one is given a moment to report it before the next is tried. A started opener is
 * as much as can be known from here; the caller says so, and prints the link either way.
 */
async function openBrowser(url: string): Promise<boolean> {
  // For a machine with no browser to open (a server, CI, this repository's own tests).
  if (process.env.SUBCORTEX_NO_BROWSER) return false
  for (const [program, args] of browserOpeners(process.platform, runningUnderWsl())) {
    const started = await new Promise<boolean>((resolve) => {
      try {
        const child = spawn(program, [...args, url], { detached: true, stdio: 'ignore' })
        child.once('error', () => resolve(false))
        child.once('spawn', () => {
          child.unref()
          resolve(true)
        })
      } catch {
        resolve(false)
      }
    })
    if (started) return true
  }
  return false
}

export interface ConnectResult {
  credentials: BodyCredentials
  presence: { streamUrl: string, messagesUrl: string } | null
  presenceUnavailable: string | null
}

/**
 * Walk the person from "connect this" to a body holding a brain.
 *
 * Returns once the browser has been through the consent screen and the code has been exchanged.
 * The presence credential comes back in that same exchange, so there is no second step and nothing
 * for anybody to copy.
 */
export async function connect(endpointOption?: string): Promise<ConnectResult> {
  const endpoint = (endpointOption ?? process.env.SUBCORTEX_ENDPOINT ?? DEFAULT_ENDPOINT).replace(/\/+$/, '')
  const metadata = await discover(endpoint)

  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const state = base64url(randomBytes(16))
  const path = `/callback/${base64url(randomBytes(9))}`

  // The callback server is started first, so the redirect URI it registers is the port it holds.
  const { server, port, waitForCode } = await listen(path, state)
  const redirectUri = `http://127.0.0.1:${port}${path}`

  try {
    const clientId = await register(metadata, redirectUri)

    const authorize = new URL(metadata.authorization_endpoint)
    authorize.searchParams.set('response_type', 'code')
    authorize.searchParams.set('client_id', clientId)
    authorize.searchParams.set('state', state)
    authorize.searchParams.set('code_challenge', challenge)
    authorize.searchParams.set('code_challenge_method', 'S256')
    authorize.searchParams.set('redirect_uri', redirectUri)
    authorize.searchParams.set('scope', SCOPES.join(' '))
    // RFC 8707: name the resource this token is for, so it cannot be replayed at another server.
    authorize.searchParams.set('resource', `${endpoint}/api/mcp`)

    const url = authorize.toString()
    const opened = await openBrowser(url)
    process.stderr.write(
      opened
        ? `\nOpened your browser at SubCortex to sign in. If no browser window appeared, open this link:\n\n${url}\n\n`
        : `\nCould not open a browser here. Open this link to sign in:\n\n${url}\n\n`
    )

    const code = await waitForCode
    const tokens = await exchange(metadata, { clientId, code, verifier, redirectUri, endpoint })

    const credentials: BodyCredentials = {
      endpoint,
      clientId,
      redirectUri,
      accessToken: tokens.access_token,
      accessTokenExpiresAt: Math.floor(Date.now() / 1000) + (tokens.expires_in ?? 3600),
      refreshToken: tokens.refresh_token,
      presenceCredential: tokens.subcortex?.presence?.credential,
      brainRef: tokens.subcortex?.brain?.ref,
      brainName: tokens.subcortex?.brain?.name,
      projectName: tokens.subcortex?.brain?.project,
    }
    writeCredentials(credentials)

    return {
      credentials,
      presence: tokens.subcortex?.presence
        ? { streamUrl: tokens.subcortex.presence.stream_url, messagesUrl: tokens.subcortex.presence.messages_url }
        : null,
      presenceUnavailable: tokens.subcortex?.presence_unavailable ?? null,
    }
  } finally {
    server.close()
  }
}

interface TokenResponse {
  access_token: string
  refresh_token: string
  expires_in?: number
  subcortex?: {
    brain?: { ref?: string, name?: string, project?: string }
    presence?: { credential: string, stream_url: string, messages_url: string }
    presence_unavailable?: string
  }
}

async function exchange(
  metadata: Metadata,
  input: { clientId: string, code: string, verifier: string, redirectUri: string, endpoint: string }
): Promise<TokenResponse> {
  const response = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      client_id: input.clientId,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      resource: `${input.endpoint}/api/mcp`,
    }),
  })
  if (!response.ok) throw new Error(`Token exchange failed: ${response.status} ${await response.text()}`)
  return (await response.json()) as TokenResponse
}

/** A loopback server that lives exactly as long as one authorization. */
/**
 * How long `connect` waits for the person to finish signing in: the life of the console's
 * authorization request. Past it the request is dead, so waiting longer only holds a port and, run in
 * the background as the connect command runs it, leaves a process nobody is waiting for.
 */
export const CONNECT_WAIT_MS = 10 * 60 * 1000

export async function listen(path: string, state: string, waitMs = CONNECT_WAIT_MS) {
  let resolveCode: (code: string) => void
  let rejectCode: (error: Error) => void
  const waitForCode = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The sign-in was not finished within 10 minutes. Run /subcortex:subcortex-connect again.')),
      waitMs
    )
    timer.unref()
    resolveCode = (code) => { clearTimeout(timer); resolve(code) }
    rejectCode = (error) => { clearTimeout(timer); reject(error) }
  })

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== path) {
      response.writeHead(404).end('Not found')
      return
    }
    const error = url.searchParams.get('error')
    if (error) {
      response.writeHead(200, { 'Content-Type': 'text/plain' })
        .end(`Claude Code was not connected: ${error}. You can close this tab.`)
      rejectCode(new Error(`Authorization was refused: ${error}`))
      return
    }
    // The state is compared before the code is used, so a callback this process did not start
    // cannot hand it a code.
    if (url.searchParams.get('state') !== state) {
      response.writeHead(400).end('State did not match. You can close this tab.')
      rejectCode(new Error('The callback state did not match the request'))
      return
    }
    const code = url.searchParams.get('code')
    if (!code) {
      response.writeHead(400).end('No code. You can close this tab.')
      rejectCode(new Error('The callback carried no code'))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/plain' })
      .end('Claude Code is connected. You can close this tab.')
    resolveCode(code)
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return { server, port, waitForCode }
}

/**
 * A usable access token, refreshing when it has run out.
 *
 * A refresh token is rotated on every use, so the new one is written before it is needed again —
 * and presenting a rotated one a second time is a replay, which the server answers by revoking the
 * whole grant. Losing the write here costs this body its connection, so it happens first.
 */
export async function freshAccessToken(): Promise<string> {
  const before = readCredentials()
  if (!before) throw new Error('This body is not connected. Run: subcortex connect')
  if (accessTokenIsFresh(before)) return before.accessToken

  // One refresh at a time across every process on this machine. A refresh token is spent by its
  // use, and the console treats a second use as a replay and revokes the whole grant: the listener,
  // a hook and a command refreshing in the same second would sign this machine out. Whoever holds
  // the lock refreshes; whoever waited reads the token it wrote.
  return await withRefreshLock(async () => {
    const credentials = readCredentials()
    if (!credentials) throw new Error('This body is not connected. Run: subcortex connect')
    if (accessTokenIsFresh(credentials)) return credentials.accessToken
    return await refreshAccessToken(credentials)
  })
}

const REFRESH_LOCK = join(homedir(), '.claude', 'subcortex-refresh.lock')
/** A lock older than this was left by a process that died holding it. */
const REFRESH_LOCK_STALE_MS = 30_000
const REFRESH_LOCK_WAIT_MS = 20_000

/**
 * Run `fn` holding the machine-wide refresh lock: a file created exclusively, so two processes
 * cannot both hold it. A lock left by a dead process is taken over once it is stale.
 */
export async function withRefreshLock<T>(fn: () => Promise<T>, lockPath = REFRESH_LOCK): Promise<T> {
  const deadline = Date.now() + REFRESH_LOCK_WAIT_MS
  for (;;) {
    try {
      mkdirSync(dirname(lockPath), { recursive: true })
      writeFileSync(lockPath, String(process.pid), { flag: 'wx', mode: 0o600 })
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > REFRESH_LOCK_STALE_MS) {
          unlinkSync(lockPath)
          continue
        }
      } catch { /* released between the two calls: try again */ }
      if (Date.now() > deadline) throw new Error('Another process is refreshing this body\'s authorization; try again.')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  try {
    return await fn()
  } finally {
    try {
      unlinkSync(lockPath)
    } catch { /* already gone */ }
  }
}

async function refreshAccessToken(credentials: BodyCredentials): Promise<string> {
  const metadata = await discover(credentials.endpoint)
  const response = await fetch(metadata.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: credentials.refreshToken,
      client_id: credentials.clientId,
    }),
  })
  if (!response.ok) {
    throw new Error(
      `This body's authorization could not be refreshed (${response.status}). Run: subcortex connect`
    )
  }
  const tokens = (await response.json()) as TokenResponse
  writeCredentials({
    ...credentials,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessTokenExpiresAt: Math.floor(Date.now() / 1000) + (tokens.expires_in ?? 3600),
  })
  return tokens.access_token
}

/**
 * Collect a presence credential, machine to machine.
 *
 * Every call mints a new presence and takes the previous one away, so this is called when there is
 * none or the one held was refused — never on a timer.
 */
export async function collectPresence(
  /**
   * Which brain this attachment carries, and what to call it.
   *
   * Omitted, the body gets a presence for its grant's own brain — which is what a body with one
   * conversation wants. A body with tabs names the brain that tab carries, so each window holds its
   * own stream and a message addressed to a brain reaches the windows carrying it.
   */
  attachment?: { brain?: string, label?: string }
): Promise<string> {
  const credentials = readCredentials()
  if (!credentials) throw new Error('This body is not connected. Run: subcortex connect')
  const token = await freshAccessToken()

  const response = await fetch(`${credentials.endpoint}/api/mcp/presence`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(attachment ?? {}),
  })
  if (!response.ok) {
    throw new Error(`A presence could not be collected (${response.status}): ${await response.text()}`)
  }
  const answer = (await response.json()) as { presence: { credential: string }, brain?: { ref?: string } }

  // Only the default brain's credential is kept in the body's own file. A tab's presence belongs
  // to that tab, and writing it here would have the last `use` overwrite every earlier one — the
  // listener reads per-brain credentials from its own store.
  const isDefault = !attachment?.brain || attachment.brain === readCredentials()?.brainRef
  if (isDefault) {
    writeCredentials({ ...readCredentials()!, presenceCredential: answer.presence.credential })
  }
  rememberBrainCredential(answer.brain?.ref ?? attachment?.brain ?? '', answer.presence.credential)
  return answer.presence.credential
}
