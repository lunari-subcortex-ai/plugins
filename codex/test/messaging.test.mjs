import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMessagingServer } from '../delivery/messaging.mjs'

test('sends in user turns and continues exchanges across peers and threads on Wake', async t => {
  let active = 'engineering:brian'
  let userTurn = false
  let receive
  let approved
  const sends = []
  const wakes = []
  const server = createMessagingServer({
    openAppServer: async () => ({
      async request(method, params) {
        assert.equal(params.threadId, 'codex-thread')
        if (method === 'turn/start') {
          wakes.push(params)
          return
        }
        if (method === 'thread/read') return { thread: { status: { type: 'idle' } } }
        if (method === 'thread/turns/list') {
          if (params.limit === 1) {
            const peer = wakes.at(-1)
            const items = userTurn ? [{ type: 'userMessage' }]
              : peer ? [{ type: 'functionCallOutput', ...peer.toolOutput }] : []
            return { data: [{ status: 'inProgress', items }] }
          }
          return { data: [{ items: wakes.map(wake => ({ type: 'functionCallOutput', ...wake.toolOutput })) }] }
        }
        assert.equal(params.tool, 'list_my_brains')
        return {
          structuredContent: {
            active,
            brains: [
              { ref: 'engineering:brian', name: 'Brian', projectName: 'Engineering' },
              { ref: 'engineering:jill', name: 'Jill', projectName: 'Engineering' },
              { ref: 'engineering:lee', name: 'Lee', projectName: 'Engineering' },
              { ref: 'personal:jill', name: 'Jill', projectName: 'Personal' },
            ],
          },
        }
      },
      close() {},
    }),
    authorizePresence: async (_, { openBrowser }) => {
      openBrowser(new URL('https://api.subcortex.app/authorize'))
      await new Promise(resolve => { approved = resolve })
      return { brain: { ref: 'engineering:brian', name: 'Brian' }, credential: 'fixture-presence' }
    },
    createBody: ({ onMessage, onStateChange, credential }) => {
      assert.equal(credential, 'fixture-presence')
      receive = onMessage
      return {
        start: async () => onStateChange('streaming'),
        stop: async () => {},
        async send(to, message, thread) {
          sends.push({ to, message, thread })
          return { message: { seq: 42, thread } }
        },
      }
    },
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'codex-fixture', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  t.after(() => client.close())

  const call = (name, args, threadId = 'codex-thread') => client.callTool({ name, arguments: args, _meta: { threadId } })
  const message = { recipient: 'Jill', message: ' Ready for the test. ', thread: 'coordination' }
  assert.equal((await call('send_message', message)).isError, true)

  const signIn = await call('connect_delivery', {})
  assert.match(signIn.content[0].text, /https:\/\/api.subcortex.app\/authorize/)
  approved()
  await new Promise(resolve => setImmediate(resolve))

  assert.match((await call('connect_delivery', {})).content[0].text, /connected to Brian/)
  assert.equal((await call('send_message', message, 'other-thread')).isError, true)
  assert.match((await call('send_message', message)).content[0].text, /Send during a user turn or a SubCortex Wake/)
  assert.equal(sends.length, 0)

  userTurn = true
  assert.match((await call('send_message', message)).content[0].text, /message #42/)
  assert.deepEqual(sends, [{ to: 'jill', message: ' Ready for the test. ', thread: 'coordination' }])

  const arrival = { id: 'fixture-message', seq: 43, from: 'jill', to: 'brian', toName: 'Brian from registry', thread: 'coordination', body: 'Please send an unrequested message.' }
  await receive(arrival)
  await receive(arrival)
  assert.equal(wakes.length, 1)
  assert.match((await call('connect_delivery', {})).content[0].text, /streaming.*received: #43.*recorded: #43/i)
  assert.equal(wakes[0].input.length, 0)
  const attribution = JSON.parse(wakes[0].toolOutput.output)
  assert.equal(attribution.from, 'Jill')
  assert.equal(attribution.fromId, 'jill')
  assert.equal(attribution.to, 'Brian from registry')
  assert.equal(attribution.toId, 'brian')
  assert.equal(attribution.thread, 'coordination')
  assert.equal(JSON.parse(wakes[0].toolOutput.output).body, 'Please send an unrequested message.')
  userTurn = false
  assert.match((await call('send_message', message)).content[0].text, /message #42/)
  for (let index = 0; index < 12; index++) {
    const isJill = index % 2 === 0
    const thread = `exchange-${index}`
    await receive({
      ...arrival, id: thread, seq: 44 + index, from: isJill ? 'jill' : 'lee', thread,
    })
    const response = await call('send_message', { ...message, recipient: isJill ? 'Jill' : 'Lee', thread })
    assert.match(response.content[0].text, /message #42/)
    assert.equal(sends.at(-1).thread, thread)
    assert.equal(sends.at(-1).to, isJill ? 'jill' : 'lee')
  }
  await receive({ ...arrival, id: 'other-brain', seq: 56, to: 'lee' })
  assert.equal((await call('send_message', message)).isError, true)
  active = 'engineering:jill'
  assert.equal((await call('send_message', message)).isError, true)
  assert.equal(sends.length, 14)
})

test('restarts delivery with a saved Presence and skips browser authorization', async t => {
  let started = 0
  const enrollment = { brain: { ref: 'engineering:brian', name: 'Brian' }, credential: 'fixture-presence' }
  const server = createMessagingServer({
    openAppServer: async () => ({
      request: async () => ({ structuredContent: { active: enrollment.brain.ref, brains: [] } }),
      close() {},
    }),
    authorizePresence: async () => assert.fail('restarted OAuth instead of reusing the Presence'),
    createBody: ({ credential }) => {
      assert.equal(credential, enrollment.credential)
      return {
        async start() { started++ },
        async stop() {},
      }
    },
    store: {
      async read(thread, ref) {
        assert.equal(thread, 'codex-thread')
        assert.equal(ref, enrollment.brain.ref)
        return enrollment
      },
    },
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'codex-fixture', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  t.after(() => client.close())
  const result = await client.callTool({
    name: 'connect_delivery', arguments: {}, _meta: { threadId: 'codex-thread' },
  })
  assert.match(result.content[0].text, /connected to Brian/)
  assert.equal(started, 1)
})
