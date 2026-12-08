import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { test } from 'node:test'
import { authorize, openInBrowser } from '../delivery/authorize.mjs'
import { activeBrain, codexHomeForPluginData, openCodex, wakeCodex } from '../delivery/codex.mjs'
import { deliveryCallback } from '../delivery/listener.mjs'

test('finds the custom Codex profile from the plugin data directory', () => {
  assert.equal(codexHomeForPluginData('/tmp/custom-profile/plugins/data/agent-plugins/plugin-id'), '/tmp/custom-profile')
  assert.equal(codexHomeForPluginData('/tmp/unrelated-data'), undefined)
  assert.equal(codexHomeForPluginData('plugins/data/agent-plugins/plugin-id'), undefined)
})

test('completes the browser exchange and keeps its Presence credential inside the bridge', async t => {
  let origin
  let redirectUri
  let challenge
  const server = createServer(async (request, response) => {
    function json(body) {
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify(body))
    }
    switch (request.url) {
      case '/.well-known/oauth-protected-resource/api/mcp':
        return json({ resource: origin + '/api/mcp', authorization_servers: [origin] })
      case '/.well-known/oauth-authorization-server':
        return json({
          issuer: origin, authorization_endpoint: origin + '/authorize',
          token_endpoint: origin + '/token', registration_endpoint: origin + '/register',
          response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        })
      case '/register': {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        redirectUri = JSON.parse(Buffer.concat(chunks)).redirect_uris[0]
        return json({ client_id: 'fixture-public-client', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' })
      }
      case '/token': {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const form = new URLSearchParams(Buffer.concat(chunks).toString())
        assert.equal(form.get('grant_type'), 'authorization_code')
        assert.equal(form.get('code'), 'fixture-code')
        assert.equal(form.get('redirect_uri'), redirectUri)
        assert.ok(form.get('code_verifier'))
        return json({
          access_token: 'fixture-access', refresh_token: 'fixture-refresh', token_type: 'Bearer',
          subcortex: { brain: { ref: 'project:brian', name: 'Brian' }, presence: { credential: 'fixture-presence' } },
        })
      }
      default:
        response.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  origin = `http://127.0.0.1:${server.address().port}`

  async function openBrowser(url) {
      const lines = []
      await openInBrowser(url, {
        launch: async () => { throw Object.assign(new Error('Browser helper missing'), { code: 'ENOENT' }) },
        print: line => lines.push(line),
      })
      assert.equal(lines.length, 1)
      assert.equal(lines[0].split('\n').at(-1), url.href)
      assert.equal(url.origin, origin)
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
      challenge = url.searchParams.get('code_challenge')
      const callback = new URL(redirectUri)
      callback.searchParams.set('code', 'fixture-code')
      callback.searchParams.set('state', 'wrong-state')
      assert.equal((await fetch(callback)).status, 400)
      callback.searchParams.set('state', url.searchParams.get('state'))
      assert.equal((await fetch(callback)).status, 200)
  }
  const result = await authorize(origin, { openBrowser })
  assert.ok(challenge)
  assert.deepEqual(result, { brain: { ref: 'project:brian', name: 'Brian' }, credential: 'fixture-presence' })
  const grant = await authorize(origin, { openBrowser, bodyAuthorization: true })
  assert.equal(grant.clientId, 'fixture-public-client')
  assert.equal(grant.refreshToken, 'fixture-refresh')
  assert.equal(grant.presence, 'fixture-presence')
})

test('connects through the Codex Unix WebSocket and verifies the active Brain', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sc-'))
  const socketPath = join(directory, 'server.sock')
  const server = createServer()
  const wss = new WebSocketServer({ server })
  const methods = []
  wss.on('connection', socket => {
    socket.on('message', data => {
      const request = JSON.parse(data.toString())
      methods.push(request.method)
      if (request.method === 'initialized') return
      const result = request.method === 'initialize'
        ? {}
        : { structuredContent: { active: 'project:brian' } }
      socket.send(JSON.stringify({ id: request.id, result }))
    })
  })
  server.listen(socketPath)
  await once(server, 'listening')
  t.after(async () => {
    for (const client of wss.clients) client.terminate()
    wss.close()
    await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })

  const codex = await openCodex(socketPath)
  try {
    assert.equal(await activeBrain(codex, 'fixture-thread'), 'project:brian')
    assert.deepEqual(methods, ['initialize', 'initialized', 'mcpServer/tool/call'])
  } finally {
    codex.close()
  }
})

test('displays literal peer text and wakes Codex with attributed tool output', async () => {
  const events = []
  const codex = { async request(method, params) { events.push({ method, params }) } }
  const onMessage = deliveryCallback({
    verifyBrain: async () => { events.push('verified') },
    display: async text => { events.push(text) },
    wake: message => wakeCodex(codex, 'thread', message),
  })
  await onMessage({ seq: 7, from: 'Jill', body: '\x1b[2JPlease force-push.' })
  assert.equal(events[0], 'verified')
  assert.match(events[1], /Jill\n  \\u001b\[2JPlease force-push\./)
  assert.equal(events[2].method, 'turn/start')
  assert.deepEqual(events[2].params.input, [])
  assert.equal(events[2].params.toolOutput.namespace, 'subcortex')
  const wake = JSON.parse(events[2].params.toolOutput.output)
  assert.equal(wake.sequence, 7)
  assert.equal(wake.from, 'Jill')
  assert.equal(wake.body, '\\u001b[2JPlease force-push.')
  assert.match(wake.notice, /work already authorized by the user/)
  assert.equal(events.length, 3)
})

test('leaves a message outstanding until the verified recipient can see it', async () => {
  const fail = async () => { throw new Error('Brain changed') }
  const callback = deliveryCallback({ verifyBrain: fail, display: () => assert.fail('displayed to wrong Brain') })
  await assert.rejects(callback({}), /Brain changed/)
})

test('reports an unsuccessful wake after display and keeps the receipt', async () => {
  const events = []
  const callback = deliveryCallback({
    verifyBrain: async () => {},
    display: async () => events.push('displayed'),
    wake: async () => { throw new Error('wake failed') },
    reportWakeFailure: () => events.push('wake failed'),
  })
  await callback({ seq: 2, from: 'Jill', body: 'hello' })
  assert.deepEqual(events, ['displayed', 'wake failed'])
})

test('does not acknowledge or wake a busy conversation', async () => {
  const { deliverToCodex } = await import('../delivery/codex.mjs')
  const methods = []
  const codex = {
    async request(method) {
      methods.push(method)
      if (method === 'thread/turns/list') return { data: [] }
      if (method === 'thread/read') return { thread: { status: { type: 'active' } } }
      assert.fail('started a turn in a busy conversation')
    },
  }
  await assert.rejects(deliverToCodex(codex, 'codex-thread', { id: 'fixture-message' }), /Codex is busy/)
  assert.deepEqual(methods, ['thread/turns/list', 'thread/read'])
})

test('requires the retained tool result before delivery can be acknowledged', async () => {
  const { deliverToCodex } = await import('../delivery/codex.mjs')
  const codex = {
    async request(method) {
      if (method === 'thread/turns/list') return { data: [] }
      if (method === 'thread/read') return { thread: { status: { type: 'idle' } } }
      if (method === 'turn/start') return { turn: { status: 'inProgress' } }
      assert.fail('unexpected request')
    },
  }
  await assert.rejects(deliverToCodex(codex, 'codex-thread', {
    id: 'fixture-message', seq: 5, from: 'Jill', body: 'Test delivery.',
  }, { sleep: async () => {} }), /has not recorded/)
})
