import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ConnectiveBody, PresenceUnauthorizedError, RevokedError } from '@subcortex-ai/sdk'
import { z } from 'zod'
import { deliverToCodex, openCodex } from './codex.mjs'

const endpoint = 'https://api.subcortex.app'
export function createMessagingServer({
  openAppServer = openCodex,
  createBody = options => new ConnectiveBody(options),
  session,
}) {
  const server = new McpServer({ name: 'SubCortex', version: '0.3.0' })
  const connections = new Map()

  function reply(text, isError = false) {
    return { content: [{ type: 'text', text }], isError }
  }

  async function openDelivery(candidate, ready) {
    const enrollment = await session.connect(candidate.threadId, url => {
      candidate.url = url.href
      ready()
    })
    candidate.ref = enrollment.brain.ref
    candidate.instructions = enrollment.instructions
    try {
      candidate.codex = await openAppServer()
    } catch (error) {
      candidate.name = enrollment.brain.name
      candidate.url = undefined
      candidate.error = error.message
      return
    }
    await attach(candidate, enrollment)
  }

  async function attach(candidate, enrollment) {
    candidate.credential = enrollment.credential
    candidate.body = createBody({
      endpoint,
      credential: enrollment.credential,
      canStream: true,
      async onMessage(message) {
        candidate.lastReceived = message.seq
        const { brains } = await verifyBrain(candidate)
        if (message.to !== agentId(candidate.ref)) throw new Error('Delivery does not match this conversation’s Brain.')
        const project = candidate.ref.split(':')[0]
        const nameOf = id => brains.find(brain => brain.ref === `${project}:${id}`)?.name
        await deliverToCodex(candidate.codex, candidate.threadId, {
          ...message,
          fromName: message.fromName ?? nameOf(message.from),
          toName: message.toName ?? nameOf(message.to),
        })
        candidate.lastRecorded = message.seq
      },
      onStateChange(state) {
        candidate.state = state
        if (state === 'revoked' || state === 'unauthorized') {
          candidate.error = 'SubCortex refused the delivery Presence. Reconnect to resume messaging.'
          candidate.credentialRefused = true
        }
      },
    })
    candidate.name = enrollment.brain.name
    candidate.url = undefined
    await startStream(candidate)
    if (!candidate.releaseStream) {
      candidate.state = 'streaming in another conversation for this Brain'
      candidate.standby = setInterval(() => {
        if (candidate.starting) return
        candidate.starting = startStream(candidate).catch(() => {
          candidate.error = 'SubCortex could not resume delivery. Ask to reconnect.'
          clearInterval(candidate.standby)
        }).finally(() => { candidate.starting = undefined })
      }, 2000)
      candidate.standby.unref()
    }
  }

  async function startStream(candidate) {
    candidate.releaseStream = await session.claimStream(candidate.ref, candidate.credential)
    if (!candidate.releaseStream) return
    clearInterval(candidate.standby)
    try {
      await candidate.body.start()
    } catch (error) {
      if (error instanceof PresenceUnauthorizedError || error instanceof RevokedError) {
        await session.forgetPresence(candidate.ref, candidate.credential)
      }
      throw error
    }
  }

  async function verifyBrain(candidate) {
    const brains = await session.list(candidate.threadId)
    if (brains.active !== candidate.ref) {
      candidate.error = 'The active Brain changed. Reconnect messaging for this conversation.'
      throw new Error(candidate.error)
    }
    return brains
  }

  async function closeDelivery(candidate) {
    clearInterval(candidate.standby)
    try {
      await candidate.starting
      await candidate.body?.stop()
    } finally {
      try { await candidate.releaseStream?.() } finally { candidate.codex?.close() }
    }
  }

  server.registerTool('connect_subcortex', {
    title: 'Connect SubCortex',
    description: 'Connect this conversation. Returns the sign-in link if approval is needed.',
    inputSchema: {},
  }, (_, extra) => connect(extra._meta?.threadId))

  async function connect(threadId) {
    if (typeof threadId !== 'string' || !threadId) return reply('Codex did not identify the current conversation.', true)
    let connection = connections.get(threadId)
    if (connection?.error) {
      const failed = connection
      connections.delete(threadId)
      connection = undefined
      try {
        await closeDelivery(failed)
        if (failed.credentialRefused) await session.forgetPresence(failed.ref, failed.credential)
      } catch {
        return reply('Could not release the previous messaging connection. Reload Codex and try again.', true)
      }
    }
    if (!connection) {
      const candidate = { threadId }
      connection = candidate
      connections.set(threadId, candidate)
      candidate.ready = new Promise(resolve => {
        openDelivery(candidate, resolve).then(resolve, error => {
          candidate.error = error.message
          resolve()
        })
      })
    }
    const candidate = connection
    await candidate.ready
    if (candidate.error && !candidate.name) return reply(candidate.error, true)
    if (candidate.name) {
      const status = [`SubCortex connected to ${candidate.name}.`]
      if (candidate.state) status.push(`Delivery state: ${candidate.state}.`)
      if (candidate.error) status.push(`Messaging needs attention. ${candidate.error}`)
      if (candidate.lastReceived !== undefined) status.push(`Last received: #${candidate.lastReceived}.`)
      if (candidate.lastRecorded !== undefined) status.push(`Last recorded: #${candidate.lastRecorded}.`)
      return reply([status.join(' '), candidate.instructions].filter(Boolean).join('\n\n'))
    }
    return reply(`Open this link to authorize SubCortex: ${candidate.url}`)
  }

  function connectionFor(threadId) {
    const connection = connections.get(threadId)
    return connection?.name && !connection.error && connection.threadId === threadId
      ? connection
      : null
  }

  async function currentTurn(candidate) {
    const history = await candidate.codex.request('thread/turns/list', {
      threadId: candidate.threadId, limit: 1, itemsView: 'full',
    })
    const turn = history.data?.[0]
    if (turn?.status !== 'inProgress') return { userStarted: false }
    const peer = turn.items.find(item => item.type === 'functionCallOutput'
      && item.namespace === 'subcortex' && item.name === 'message_received')
    return {
      userStarted: !peer && turn.items.some(item => item.type === 'userMessage'),
      peer: peer && typeof peer.output === 'string' ? JSON.parse(peer.output) : null,
    }
  }

  function agentId(ref) {
    return ref.slice(ref.indexOf(':') + 1)
  }

  function findRecipient(candidate, brains, recipient, project) {
    const projectId = candidate.ref.split(':')[0]
    const matches = brains.filter(brain =>
      brain.ref.split(':')[0] === projectId
      && brain.name.toLowerCase() === recipient.toLowerCase()
      && (!project || brain.projectName.toLowerCase() === project.toLowerCase()))
    if (matches.length !== 1) {
      throw new Error(matches.length
        ? `Several Brains are named ${recipient}. Specify the exact Brain name.`
        : `No eligible Brain named ${recipient} was found.`)
    }
    return matches[0]
  }

  server.registerTool('send_message', {
    title: 'Send a message',
    description: 'Send a message to a SubCortex Brain during a user turn or a SubCortex message Wake.',
    inputSchema: {
      recipient: z.string().trim().min(1),
      project: z.string().trim().min(1).optional(),
      thread: z.string().trim().min(1).optional(),
      message: z.string().refine(text => Boolean(text.trim()), 'Enter a message.'),
    },
  }, async ({ recipient, message, project, thread }, extra) => {
    const candidate = connectionFor(extra._meta?.threadId)
    if (!candidate) return reply('Connect SubCortex in this conversation before sending.', true)
    try {
      const { brains } = await verifyBrain(candidate)
      const brain = findRecipient(candidate, brains, recipient, project)
      const id = agentId(brain.ref)
      const turn = await currentTurn(candidate)
      if (!turn.userStarted && !(turn.peer?.deliveryId && turn.peer.toId === agentId(candidate.ref))) {
        return reply('Send during a user turn or a SubCortex Wake for the connected Brain.', true)
      }
      const result = await candidate.body.send(id, message, thread)
      return reply(`Sent to ${brain.name} in ${brain.projectName}. SubCortex recorded message #${result.message.seq}.`
        + (result.message.thread ? ` Thread: ${result.message.thread}.` : ''))
    } catch {
      return reply(candidate.error || 'SubCortex did not confirm the send.', true)
    }
  })

  server.server.onclose = () => {
    for (const connection of connections.values()) void closeDelivery(connection).catch(() => {})
  }
  session.registerTools(server, async (threadId, change) => {
    const previous = connections.get(threadId)
    if (previous) {
      connections.delete(threadId)
      await closeDelivery(previous)
    }
    await change()
    return connect(threadId)
  })
  return server
}
