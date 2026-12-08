import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ConnectiveBody, PresenceUnauthorizedError, RevokedError } from '@subcortex-ai/sdk'
import { z } from 'zod'
import { authorize } from './authorize.mjs'
import { deliverToCodex, listBrains, openCodex } from './codex.mjs'

const endpoint = 'https://api.subcortex.app'
export function createMessagingServer({
  openAppServer = openCodex,
  authorizePresence = authorize,
  createBody = options => new ConnectiveBody(options),
  store,
} = {}) {
  const server = new McpServer({ name: 'SubCortex Messaging', version: '0.1.6' })
  let connection

  function reply(text, isError = false) {
    return { content: [{ type: 'text', text }], isError }
  }

  async function openDelivery(candidate, ready) {
    candidate.codex = await openAppServer()
    candidate.ref = (await listBrains(candidate.codex, candidate.threadId)).active
    let enrollment = await store?.read(candidate.threadId, candidate.ref)
    if (enrollment) {
      try {
        await attach(candidate, enrollment)
        return
      } catch (error) {
        if (!(error instanceof PresenceUnauthorizedError || error instanceof RevokedError)) throw error
        await store?.clear(candidate.threadId, candidate.ref)
      }
    }

    enrollment = await authorizePresence(endpoint, {
      callbackMessage: 'Return to Codex. SubCortex Messaging is finishing the connection.',
      openBrowser(url) {
        candidate.url = url.href
        ready()
      },
    })
    if (enrollment.brain.ref !== candidate.ref) {
      throw new Error('Choose the Brain already connected to this Codex conversation.')
    }
    await store?.write(candidate.threadId, enrollment)
    await attach(candidate, enrollment)
  }

  async function attach(candidate, enrollment) {
    candidate.body = createBody({
      endpoint,
      credential: enrollment.credential,
      canStream: true,
      async onMessage(message) {
        candidate.lastReceived = message.seq
        const { brains } = await verifyBrain(candidate)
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
    await candidate.body.start()
    candidate.name = enrollment.brain.name
    candidate.url = undefined
  }

  async function verifyBrain(candidate) {
    const brains = await listBrains(candidate.codex, candidate.threadId)
    if (brains.active !== candidate.ref) {
      candidate.error = 'The active Brain changed. Reconnect messaging for this conversation.'
      throw new Error(candidate.error)
    }
    return brains
  }

  async function closeDelivery(candidate) {
    try {
      await candidate.body?.stop()
    } finally {
      candidate.codex?.close()
    }
  }

  server.registerTool('connect_delivery', {
    title: 'Connect messaging',
    description: 'Enable SubCortex messaging for this conversation. Returns the sign-in link if approval is needed.',
    inputSchema: {},
  }, async (_, extra) => {
    const threadId = extra._meta?.threadId
    if (typeof threadId !== 'string' || !threadId) return reply('Codex did not identify the current conversation.', true)
    if (connection && connection.threadId !== threadId) {
      return reply('This messaging connection belongs to another Codex conversation.', true)
    }
    if (connection?.error) {
      const error = connection.error
      const failed = connection
      connection = undefined
      try {
        await closeDelivery(failed)
        if (failed.credentialRefused) await store?.clear(failed.threadId, failed.ref)
      } catch {
        return reply('Could not release the previous messaging connection. Reload Codex and try again.', true)
      }
      return reply(error, true)
    }
    if (!connection) {
      const candidate = { threadId }
      connection = candidate
      candidate.ready = new Promise(resolve => {
        openDelivery(candidate, resolve).then(resolve, error => {
          candidate.error = error.message
          resolve()
        })
      })
    }
    const candidate = connection
    await candidate.ready
    if (candidate.error) return reply(candidate.error, true)
    if (candidate.name) {
      const status = [`Messaging connected to ${candidate.name}.`]
      if (candidate.state) status.push(`Delivery state: ${candidate.state}.`)
      if (candidate.lastReceived !== undefined) status.push(`Last received: #${candidate.lastReceived}.`)
      if (candidate.lastRecorded !== undefined) status.push(`Last recorded: #${candidate.lastRecorded}.`)
      return reply(status.join(' '))
    }
    return reply(`Open this link to authorize SubCortex Messaging for this conversation: ${candidate.url}`)
  })

  function connectionFor(threadId) {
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
    if (!candidate) return reply('Connect messaging in this conversation before sending.', true)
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
    if (connection) void closeDelivery(connection).catch(() => {})
  }
  return server
}
