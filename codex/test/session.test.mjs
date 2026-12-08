import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMessagingServer } from '../delivery/messaging.mjs'
import { privateFiles } from '../delivery/private-files.mjs'
import { createSession } from '../delivery/session.mjs'

test('one browser approval serves delivery and conversation-scoped memory across processes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'subcortex-session-'))
  const clients = []
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()))
    await rm(directory, { recursive: true, force: true })
  })

  const brains = [{ ref: 'work:brian', name: 'Brian' }, { ref: 'work:jill', name: 'Jill' }]
  const writes = []
  const minted = []
  const streams = []
  let browserOpens = 0
  let refreshes = 0
  let approve
  let ignoreSelection = false
  const options = {
    async authorizeBody(_, { openBrowser, bodyAuthorization }) {
      assert.equal(bodyAuthorization, true)
      browserOpens++
      openBrowser(new URL('https://api.subcortex.app/authorize'))
      await new Promise(resolve => { approve = resolve })
      return {
        clientId: 'client', brain: brains[0], accessToken: 'access', refreshToken: 'refresh',
        expiresAt: Date.now() + 3600_000, presence: 'presence:work:brian',
      }
    },
    async fetchImpl(url, request) {
      if (url.endsWith('/api/oauth/token')) {
        refreshes++
        assert.equal(request.body.get('refresh_token'), 'refresh')
        return Response.json({ access_token: 'updated', refresh_token: 'rotated', expires_in: 3600 })
      }
      const body = JSON.parse(request.body)
      if (url.endsWith('/presence')) {
        minted.push(body.brain)
        return Response.json({ brain: brains.find(brain => brain.ref === body.brain), presence: { credential: `presence:${body.brain}` } })
      }
      const ref = request.headers['X-Brain-Ref']
      if (body.method === 'initialize') return Response.json({ result: { instructions: `Identity: ${ref}` } })
      const { name, arguments: args } = body.params
      if (name === 'list_my_brains') {
        return Response.json({ result: { content: [], structuredContent: { active: ignoreSelection ? brains[0].ref : ref, brains } } })
      }
      if (name === 'register_fact') writes.push({ ref, args })
      return Response.json({ result: { content: [], structuredContent: { brain: ref, token: request.headers.Authorization } } })
    },
  }

  async function openClient() {
    const server = createMessagingServer({
      session: createSession(privateFiles(directory), options),
      openAppServer: async () => ({ close() {} }),
      createBody: ({ credential, onStateChange }) => ({
        async start() { streams.push(credential); onStateChange('streaming') },
        async stop() {},
      }),
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'codex-fixture', version: '1.0.0' })
    clients.push(client)
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    return (threadId, name, args = {}) => client.callTool({ name, arguments: args, _meta: { threadId } })
  }

  const first = await openClient()
  const second = await openClient()
  assert.match((await first('one', 'connect_subcortex')).content[0].text, /\/authorize/)
  approve()
  let connected
  for (let attempt = 0; attempt < 20; attempt++) {
    connected = await first('one', 'connect_subcortex')
    if (connected.content[0].text.includes('connected to Brian')) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.match(connected.content[0].text, /connected to Brian.*Identity: work:brian/s)
  assert.match((await second('two', 'connect_subcortex')).content[0].text, /another conversation/)
  assert.equal(browserOpens, 1)
  assert.deepEqual(streams, ['presence:work:brian'])
  assert.match((await second('two', 'switch_brain', { brain: 'work:jill' })).content[0].text, /connected to Jill/)
  assert.deepEqual(minted, ['work:jill'])
  assert.deepEqual(streams, ['presence:work:brian', 'presence:work:jill'])

  const files = privateFiles(directory)
  await files.write('authorization', { ...await files.read('authorization'), expiresAt: 0 })
  const [brian, jill] = await Promise.all([
    first('one', 'recall', { query: 'work' }), second('two', 'recall', { query: 'work' }),
  ])
  assert.equal(refreshes, 1)
  assert.equal(brian.structuredContent.brain, 'work:brian')
  assert.equal(jill.structuredContent.brain, 'work:jill')
  assert.equal(jill.structuredContent.token, 'Bearer updated')
  ignoreSelection = true
  assert.equal((await second('two', 'register_fact', { subject: 'work', predicate: 'state', value: 'ready' })).isError, true)
  assert.deepEqual(writes, [])
  assert.equal(browserOpens, 1)
})
