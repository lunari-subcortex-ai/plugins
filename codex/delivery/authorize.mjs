import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { auth } from '@modelcontextprotocol/sdk/client/auth.js'

const run = promisify(execFile)
const scope = 'brains.read memory.read memory.write presence.hold'

export async function authorize(endpoint, {
  openBrowser = openInBrowser,
  fetchImpl = fetch,
  callbackMessage = 'Return to the SubCortex delivery terminal.',
  bodyAuthorization = false,
} = {}) {
  const origin = new URL(endpoint).origin
  const state = randomBytes(32).toString('base64url')
  let resolveCode
  const callback = new Promise(resolve => { resolveCode = resolve })
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const code = url.searchParams.get('code')
    const refused = url.searchParams.has('error')
    if (url.pathname !== '/callback' || url.searchParams.get('state') !== state || !(code || refused)) {
      response.writeHead(400).end('Invalid SubCortex sign-in callback.')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end(refused ? 'SubCortex sign-in declined.' : callbackMessage)
    resolveCode(code)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  let registration
  let tokens
  let verifier
  const redirectUrl = `http://127.0.0.1:${server.address().port}/callback`
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: bodyAuthorization ? 'SubCortex for Codex' : 'SubCortex for Codex Delivery',
      software_id: 'codex',
      redirect_uris: [redirectUrl],
      grant_types: bodyAuthorization ? ['authorization_code', 'refresh_token'] : ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope,
    },
    state: () => state,
    clientInformation: () => registration,
    saveClientInformation: value => { registration = value },
    tokens: () => tokens,
    saveTokens: value => { tokens = value },
    saveCodeVerifier: value => { verifier = value },
    codeVerifier: () => verifier,
    redirectToAuthorization: url => {
      if (url.origin !== origin) throw new Error('Unexpected SubCortex authorization origin.')
      return openBrowser(url)
    },
  }

  let enrollment
  async function fetchOAuth(input, options) {
    const url = new URL(input)
    if (url.origin !== origin) throw new Error('Unexpected SubCortex OAuth origin.')
    const response = await fetchImpl(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (response.ok && options?.body instanceof URLSearchParams
      && options.body.get('grant_type') === 'authorization_code') {
      enrollment = (await response.clone().json()).subcortex
    }
    return response
  }

  const options = { serverUrl: origin + '/api/mcp', scope, fetchFn: fetchOAuth }
  let timer
  try {
    if (await auth(provider, options) !== 'REDIRECT') throw new Error('SubCortex did not request sign-in.')
    const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(null), 10 * 60_000) })
    const authorizationCode = await Promise.race([callback, deadline])
    if (!authorizationCode) throw new Error('SubCortex sign-in was declined or timed out.')
    if (await auth(provider, { ...options, authorizationCode }) !== 'AUTHORIZED') {
      throw new Error('SubCortex sign-in did not complete.')
    }
    if (bodyAuthorization) {
      const brain = enrollment?.brain
      if (!brain?.ref || !brain.name || !registration?.client_id || !tokens?.access_token || !tokens.refresh_token) {
        throw new Error('SubCortex did not return a complete authorization.')
      }
      return {
        brain,
        clientId: registration.client_id,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
        presence: enrollment.presence?.credential,
      }
    }
    if (!enrollment?.presence?.credential) {
      const response = await fetchOAuth(origin + '/api/mcp/presence', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      })
      if (!response.ok) throw new Error(`SubCortex could not issue a Presence (HTTP ${response.status}).`)
      enrollment = await response.json()
    }
    if (!enrollment?.brain?.ref || !enrollment?.brain?.name || !enrollment?.presence?.credential) {
      throw new Error('SubCortex did not return a complete Presence.')
    }
    return { brain: enrollment.brain, credential: enrollment.presence.credential }
  } finally {
    clearTimeout(timer)
    server.close()
  }
}

export async function openInBrowser(url, { launch = run, print = console.log } = {}) {
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open'
  try {
    await launch(command, [url.href], { timeout: 5000 })
  } catch {
    print(`Open this link in your browser to sign in to SubCortex:\n${url.href}`)
  }
}
