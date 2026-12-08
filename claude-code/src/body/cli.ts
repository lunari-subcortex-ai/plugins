/**
 * `subcortex` — connecting this body, and the few things a person does to it by hand.
 *
 *   subcortex connect     authorize Claude Code to carry one of your brains
 *   subcortex status      what this body is carrying, and whether the stream is up
 *   subcortex send        say something to another brain, in this project or a collaborator
 *   subcortex collaborate issue or redeem a pairing key, list or end collaborations
 *   subcortex disconnect  forget the credentials held here
 *
 * No command here prints a credential. `status` says whether one is held, never what it is: a
 * secret on a terminal is a secret in a scrollback buffer, and this one is the thing that reads
 * and writes a brain's messages.
 */
import { collectPresence, connect } from './oauth.js'
import { brainCredential, clearCredentials, readCredentials } from './credentials.js'
import { restartListener } from './ensure-listener.js'
import { running } from './listen.js'
import { drain, heading, inboxPath } from './inbox.js'
import { forget, forgetChoice, liveBindings, owningClaudePid, read, register, rememberChoice } from './sessions.js'
import { liveSessionSockets } from './wake.js'
import { describeCandidate, resolveBrain } from './resolve-brain.js'
import { agentIdOf, listBrains } from './brains.js'
import {
  consoleTool,
  describeCollaboration,
  describeCollaborator,
  resolveCollaborator
} from './collaboration.js'
import type { Collaboration } from './collaboration.js'

export async function cmdConnect(): Promise<number> {
  const result = await connect()
  const { credentials } = result
  process.stdout.write(
    `\nConnected. This body carries ${credentials.brainName ?? credentials.brainRef ?? 'a brain'}`
    + `${credentials.projectName ? ` in ${credentials.projectName}` : ''}.\n`
  )
  // The session the person connected from carries the brain they chose, so connecting is the
  // whole of getting started there: no `use` to run next. Other sessions choose their own.
  const pid = thisTab()
  const ref = credentials.brainRef
  if (pid && ref) {
    const agentId = ref.slice(ref.indexOf(':') + 1)
    register({ pid, brainRef: ref, brainAgentId: agentId, brainName: credentials.brainName, startedAt: new Date().toISOString(), cwd: process.cwd() })
    rememberChoice(read(pid)?.sessionId, { brainRef: ref, brainAgentId: agentId, brainName: credentials.brainName })
    process.stdout.write(`This session now carries ${credentials.brainName ?? ref}.\n`)
  }
  if (result.presenceUnavailable) {
    process.stdout.write(`No Connective stream: ${result.presenceUnavailable}\n`)
  } else if (result.presence) {
    // Restarted, so the stream for the brain just bound opens now.
    const started = restartListener()
    process.stdout.write(`Listening for messages (${started}).\n`)
  }
  process.stdout.write(
    'Other sessions carry a brain once you run /subcortex:subcortex-use <brain> in them.\n'
  )
  return 0
}

/** The Claude Code process this command is running inside, found by walking up its own parents. */
function thisTab(): number | null {
  const sockets = liveSessionSockets()
  return owningClaudePid(pid => sockets.some(path => path.endsWith(`/${pid}.sock`)))
}

/**
 * Bind a brain to the tab this was typed in.
 *
 * The tab identifies itself: a command run inside a session has that session's `claude` as an
 * ancestor, so nothing has to pass a session id around and there is no way to bind the wrong
 * window by mistyping one.
 *
 * Minting a presence for the brain is what makes the binding real — the listener holds a stream per
 * brain, and a message addressed to this brain wakes the tabs carrying it and no others.
 */
export async function cmdUse(name: string | undefined): Promise<number> {
  if (!name) {
    process.stderr.write('Usage: subcortex use <brain name or ref>\n')
    return 1
  }
  const credentials = readCredentials()
  if (!credentials) {
    process.stderr.write('Not connected. Run: subcortex connect\n')
    return 1
  }
  const pid = thisTab()
  if (!pid) {
    process.stderr.write('Could not tell which Claude Code session this is, so nothing was bound.\n')
    return 1
  }

  const brains = await listBrains(credentials.endpoint)
  const resolution = resolveBrain(brains, name)
  if (resolution.kind === 'none') {
    process.stderr.write(
      `No brain called "${name}". This account can carry: ${brains.map(b => b.name).join(', ') || 'none'}\n`
    )
    return 1
  }
  if (resolution.kind === 'ambiguous') {
    // Names are not unique. Binding the first of several would put this tab on a brain the person
    // may not have meant, so they choose, by the ref that names exactly one.
    process.stderr.write(
      `More than one brain answers to "${name}", so nothing was bound. Name it by its ref:\n`
      + resolution.candidates.map(candidate => `  ${describeCandidate(candidate)}\n`).join('')
    )
    return 1
  }
  const brain = resolution.brain

  const agentId = brain.ref.split(':').slice(1).join(':')
  // One presence per brain, labelled with the tab, so the console can show a person four windows
  // on one brain rather than one line saying four.
  await collectPresence({ brain: brain.ref, label: `claude-code pid ${pid}` })

  register({
    pid,
    brainRef: brain.ref,
    brainAgentId: agentId,
    brainName: brain.name,
    startedAt: new Date().toISOString(),
    cwd: process.cwd()
  })
  // Under the session's id, which the SessionStart hook recorded, so a resume carries it again.
  rememberChoice(read(pid)?.sessionId, { brainRef: brain.ref, brainAgentId: agentId, brainName: brain.name })
  // Restarted rather than merely ensured: the listener opens a stream per brain bound when it
  // starts, so a brain bound after it was running would have no stream and its messages would
  // arrive nowhere.
  restartListener()

  process.stdout.write(
    `This session now carries ${brain.name}${brain.projectName ? ` (${brain.projectName})` : ''}.\n`
    + 'Messages addressed to this brain arrive here. Other sessions are unaffected.\n'
  )
  return 0
}

/** Stop carrying a brain in this tab. The grant and its other tabs are untouched. */
export async function cmdLeave(): Promise<number> {
  const pid = thisTab()
  if (!pid) {
    process.stderr.write('Could not tell which Claude Code session this is.\n')
    return 1
  }
  const existing = read(pid)
  forget(pid)
  forgetChoice(existing?.sessionId)
  process.stdout.write(
    existing?.brainName
      ? `This session is no longer carrying ${existing.brainName}. Messages for it will not arrive here.\n`
      : 'This session was not carrying a brain.\n'
  )
  restartListener()
  process.stdout.write('The body itself stays connected; `subcortex disconnect` forgets its credentials.\n')
  return 0
}

export async function cmdStatus(): Promise<number> {
  const credentials = readCredentials()
  if (!credentials) {
    // The bindings are still worth showing. Somebody running this is usually asking why a message
    // did not arrive, and "not connected" alone does not say whether this tab was carrying
    // anything — which is half the answer.
    process.stdout.write('Not connected. Run: subcortex connect\n\n')
    showBindings()
    return 1
  }
  const pid = running()
  process.stdout.write(
    [
      `Brain:     ${credentials.brainName ?? credentials.brainRef ?? 'unknown'}`
        + `${credentials.projectName ? ` (${credentials.projectName})` : ''}`,
      `Endpoint:  ${credentials.endpoint}`,
      // Whether, never what.
      `Presence:  ${credentials.presenceCredential ? 'held' : 'none yet'}`,
      `Listener:  ${pid ? `running as ${pid}` : 'not running'}`,
      `Inbox:     ${inboxPath()}`,
      '',
    ].join('\n')
  )

  showBindings()
  return 0
}

/**
 * Which window carries what.
 *
 * The thing a person actually asks when a message did not arrive where they expected it: a session
 * only receives messages for the brain it is carrying, and a session carrying nothing receives
 * none. Shown whether or not this machine is connected, because the two facts are independent and
 * each half of the answer is useless alone.
 */
function showBindings(): void {
  const bindings = liveBindings()
  const here = thisTab()
  if (bindings.length === 0) {
    process.stdout.write('No session is carrying a brain. Run `subcortex use <brain>` in a session.\n')
    return
  }
  process.stdout.write('Sessions carrying a brain:\n')
  for (const binding of bindings) {
    process.stdout.write(
      `  ${binding.pid === here ? '*' : ' '} pid ${binding.pid}: ${binding.brainName ?? binding.brainAgentId ?? 'none'}`
      + `${binding.cwd ? ` — ${binding.cwd}` : ''}\n`
    )
  }
  process.stdout.write('  (* is this session)\n')
}

export interface SendOptions {
  /** Ties the message to what it answers: the thread of the message replied to, or its id. */
  thread?: string
}

/**
 * Who this send speaks as: the brain this tab carries.
 *
 * A machine holds a presence per brain it carries, and the engine takes the sender from whichever
 * one signs the request. Signing with the machine's default presence sent every tab's messages as
 * that brain: a tab carrying Brian on a machine connected as Jill sent as Jill (2026-12-07). A tab
 * signs as its own brain, and refuses when it holds no presence for it rather than speaking as
 * another. Outside any tab — a person at a terminal — the body's default brain speaks, as `connect`
 * set it up to.
 */
function sender(): { ref: string, name: string, credential: string } | { error: string } {
  const carrying = carried()
  if ('error' in carrying) return carrying
  const { ref, name } = carrying
  const credential = brainCredential(ref)
  if (!credential) return { error: `This machine holds no presence for ${name}. Run: subcortex use ${name}` }
  return { ref, name, credential }
}

/**
 * The brain this tab carries, by the same rule as `sender`: a tab speaks only as the brain it
 * chose, and only a terminal, which is no tab, acts as the body's default brain.
 */
function carried(): { endpoint: string, ref: string, name: string } | { error: string } {
  const credentials = readCredentials()
  if (!credentials) return { error: 'Not connected. Run: subcortex connect' }
  const pid = thisTab()
  // A Claude Code tab speaks only as the brain it chose, and a tab that never registered has chosen
  // none: handing it the machine's default brain would let it send as a brain it does not carry,
  // which is what af0703f stopped the SessionStart hook doing. Only a terminal, which is no tab at
  // all, speaks as the body's default brain, as the listener holds that brain's stream.
  const binding = pid === null ? null : read(pid)
  const ref = pid === null ? credentials.brainRef : binding?.brainRef ?? null
  const name = (pid === null ? credentials.brainName : binding?.brainName) ?? ref ?? 'this brain'
  if (!ref) return { error: 'This session carries no brain, so it has nobody to act as. Run: subcortex use <brain>' }
  return { endpoint: credentials.endpoint, ref, name }
}

/** The collaborations of the brain this tab carries, from the console. */
async function collaborationsOf(endpoint: string, ref: string): Promise<Collaboration[]> {
  const answer = await consoleTool(endpoint, ref, 'list_collaborations')
  if (!answer.ok) throw new Error(answer.text)
  return (answer.structured.collaborations as Collaboration[] | undefined) ?? []
}

export async function cmdSend(to: string | undefined, text: string, options: SendOptions = {}): Promise<number> {
  if (!to || !text.trim()) {
    process.stderr.write('Usage: subcortex send <brain> [--thread <thread>] <message | ->\n')
    return 1
  }
  const credentials = readCredentials()
  const from = sender()
  if (!credentials || 'error' in from) {
    process.stderr.write(`${'error' in from ? from.error : 'Not connected. Run: subcortex connect'}\n`)
    return 1
  }

  const brains = await listBrains(credentials.endpoint)
  // Recipients in the sender's own project: the engine routes within a tenant's project.
  const project = from.ref.split(':')[0]
  const eligible = brains.filter(brain => brain.ref.split(':')[0] === project)
  const matches = eligible.filter(brain => agentIdOf(brain.ref) === to)
  const resolution = matches.length === 1
    ? { kind: 'one' as const, brain: matches[0]! }
    : resolveBrain(eligible, to)
  // And brains in other accounts this one collaborates with, named by what the pairing shows (R8).
  // Both are looked at, so a name that fits a colleague and a collaborator is a question, never a
  // guess that sends to the wrong account.
  const active = (await collaborationsOf(credentials.endpoint, from.ref)).filter(item => item.state === 'active')
  const across = resolveCollaborator(active, to)

  const localOne = resolution.kind === 'one'
  const acrossOne = across.kind === 'one'
  if (acrossOne && resolution.kind === 'none') {
    return sendAcross(credentials.endpoint, from, across.collaboration, text, options)
  }
  if (!localOne || across.kind !== 'none') {
    const candidates = [
      ...(resolution.kind === 'one' ? [resolution.brain] : resolution.kind === 'ambiguous' ? resolution.candidates : []).map(describeCandidate),
      ...(across.kind === 'one' ? [across.collaboration] : across.kind === 'ambiguous' ? across.candidates : [])
        .map(item => `${describeCollaborator(item.other)}, another account: ${item.id}`)
    ]
    const detail = candidates.length > 0
      ? ` More than one brain answers to it. Choose one by its ref: ${candidates.join('; ')}.`
      : ' Choose a brain in the sender’s project, or a collaborator (`subcortex collaborate list`).'
    process.stderr.write(`Could not resolve recipient "${to}".${detail}\n`)
    return 1
  }

  const recipient = (resolution as { brain: { ref: string, name: string } }).brain
  const response = await fetch(`${credentials.endpoint}/api/v1/connective/body/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${from.credential}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      to: agentIdOf(recipient.ref),
      body: text,
      ...(options.thread ? { thread: options.thread } : {}),
    }),
  })
  if (!response.ok) {
    process.stderr.write(`Could not send (${response.status}): ${await response.text()}\n`)
    return 1
  }
  const receipt = await response.json() as { message?: { seq?: number, id?: string, thread?: string | null }, delivered_to?: number }
  if (receipt.message?.seq === undefined) {
    process.stderr.write('SubCortex did not return a send receipt. Check the log before retrying.\n')
    return 1
  }
  const thread = receipt.message.thread ?? receipt.message.id
  process.stdout.write(`Recorded message #${receipt.message.seq} from ${from.name} to ${recipient.name}`
    + `${thread ? `, thread ${thread}` : ''}.`
    + (receipt.delivered_to === 0
      ? ' No session carrying it is open; it arrives when one opens.'
      : receipt.delivered_to === undefined ? '' : ` Delivered to ${receipt.delivered_to} live Presence${receipt.delivered_to === 1 ? '' : 's'}.`)
    + '\n')
  return 0
}

/**
 * Send to a brain in another account, over the collaboration with it.
 *
 * Through the console, which resolves the other side from the collaboration and never from an id
 * this body names; the engine checks the link again on delivery. The message goes out as the brain
 * this tab carries, named by `X-Brain-Ref`.
 */
async function sendAcross(endpoint: string, from: { ref: string, name: string }, collaboration: Collaboration, text: string, options: SendOptions): Promise<number> {
  const answer = await consoleTool(endpoint, from.ref, 'send_message', {
    collaboration: collaboration.id,
    body: text,
    ...(options.thread ? { thread: options.thread } : {})
  })
  if (!answer.ok) {
    process.stderr.write(`Could not send to ${describeCollaborator(collaboration.other)}: ${answer.text}\n`)
    return 1
  }
  const seq = answer.structured.seq
  const delivered = answer.structured.deliveredTo as number | undefined
  process.stdout.write(`Recorded message #${seq} from ${from.name} to ${describeCollaborator(collaboration.other)}, another account.`
    + (delivered === 0
      ? ' No session carrying it is open; it arrives when one opens.'
      : delivered === undefined ? '' : ` Delivered to ${delivered} live Presence${delivered === 1 ? '' : 's'}.`)
    + '\n')
  return 0
}

/**
 * `collaborate new | start <key | -> | list | end <collaborator>`: collaboration with brains in
 * other accounts, for the brain this tab carries.
 *
 * Confirming a request and letting a brain accept collaboration are not here, and must never be:
 * each is a person's consent, given in the SubCortex console.
 */
export async function cmdCollaborate(sub: string | undefined, rest: string[], stdin: () => Promise<string> = readStdin): Promise<number> {
  const carrying = carried()
  if ('error' in carrying) {
    process.stderr.write(`${carrying.error}\n`)
    return 1
  }
  const { endpoint, ref, name } = carrying

  switch (sub) {
    case 'new': {
      const answer = await consoleTool(endpoint, ref, 'issue_collaboration_key')
      if (!answer.ok) {
        process.stderr.write(`${answer.text}\n`)
        return 1
      }
      process.stdout.write(
        `Pairing key for ${name}: ${String(answer.structured.key)}\n`
        + `It works once, until ${String(answer.structured.expiresAt)}. Hand it to the person you mean to collaborate with;\n`
        + 'they run /subcortex:collaborate-start with it. Nothing connects until both of you confirm in the SubCortex console.\n'
      )
      return 0
    }
    case 'start': {
      const key = (rest.length === 1 && rest[0] === '-' ? await stdin() : rest.join(' ')).trim()
      if (!key) {
        process.stderr.write('Usage: subcortex collaborate start <key | ->\n')
        return 1
      }
      const answer = await consoleTool(endpoint, ref, 'redeem_collaboration_key', { key })
      if (!answer.ok) {
        process.stderr.write(`${answer.text}\n`)
        return 1
      }
      const made = answer.structured.collaboration as Collaboration
      process.stdout.write(
        `Requested: ${name} asks to collaborate with ${describeCollaborator(made.other)}.\n`
        + `Nothing connects until you and ${made.other.accountName} both confirm in the SubCortex console. `
        + `The request lapses at ${String(made.requestExpiresAt)}.\n`
      )
      return 0
    }
    case 'list':
    case undefined: {
      const all = await collaborationsOf(endpoint, ref)
      process.stdout.write(all.length === 0
        ? `${name} has no collaborations.\n`
        : `${name}'s collaborations:\n${all.map(item => `  ${describeCollaboration(item)}\n`).join('')}`)
      return 0
    }
    case 'end': {
      const who = rest.join(' ').trim()
      if (!who) {
        process.stderr.write('Usage: subcortex collaborate end <collaborator>\n')
        return 1
      }
      const resolution = resolveCollaborator((await collaborationsOf(endpoint, ref)).filter(item => item.state !== 'ended'), who)
      if (resolution.kind === 'none') {
        process.stderr.write(`${name} has no collaboration with "${who}". See: subcortex collaborate list\n`)
        return 1
      }
      if (resolution.kind === 'ambiguous') {
        process.stderr.write(`More than one collaboration answers to "${who}", so none was ended. Name it by its id:\n`
          + resolution.candidates.map(item => `  ${describeCollaboration(item)}\n`).join(''))
        return 1
      }
      const answer = await consoleTool(endpoint, ref, 'end_collaboration', { collaboration: resolution.collaboration.id })
      if (!answer.ok) {
        process.stderr.write(`${answer.text}\n`)
        return 1
      }
      process.stdout.write(`Ended: ${name} and ${describeCollaborator(resolution.collaboration.other)} no longer message each other.\n`)
      return 0
    }
    default:
      process.stderr.write('Usage: subcortex collaborate new | start <key | -> | list | end <collaborator>\n')
      return 1
  }
}

/**
 * `send <brain> [--thread <thread>] <message | ->`.
 *
 * A message given as `-` is read from stdin. An agent composing a long message as one shell
 * argument has to escape every quote and parenthesis in it, and one stray character fails the
 * command before anything is sent (2026-12-07); a heredoc on stdin needs no escaping at all.
 */
export function parseSend(args: string[]): { to?: string, text: string, thread?: string, fromStdin: boolean } {
  const rest = [...args]
  const to = rest.shift()
  let thread: string | undefined
  const threadAt = rest.indexOf('--thread')
  if (threadAt !== -1) {
    thread = rest[threadAt + 1]
    rest.splice(threadAt, 2)
  }
  const fromStdin = rest.length === 1 && rest[0] === '-'
  return { to, text: fromStdin ? '' : rest.join(' '), thread, fromStdin }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf-8')
}

async function cmdInbox(): Promise<number> {
  // This tab's brain, as the delivery hook reads it: reading the inbox must not take another
  // window's messages, which is what an unscoped drain did.
  const pid = thisTab()
  const carrying = pid === null ? null : read(pid)
  if (!carrying?.brainAgentId) {
    process.stdout.write('This session is not carrying a brain, so nothing is addressed to it. Use `/subcortex use <brain>` first.\n')
    return 0
  }
  const messages = drain(carrying.brainAgentId, carrying.pid)
  if (messages.length === 0) {
    process.stdout.write(`Nothing waiting for ${carrying.brainName ?? carrying.brainAgentId}.\n`)
    return 0
  }
  for (const message of messages) {
    process.stdout.write(`${heading(message)}\n${message.body}\n\n`)
  }
  return 0
}

async function cmdDisconnect(): Promise<number> {
  // The credentials here are forgotten; the grant itself is ended from the console, which is also
  // what deletes the presence in the engine. Said plainly rather than implying this revokes.
  clearCredentials()
  process.stdout.write(
    'Forgot the credentials held on this machine.\n'
    + 'To end the grant itself, disconnect this body in the SubCortex console.\n'
  )
  return 0
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  let code = 0
  switch (command) {
    case 'connect': code = await cmdConnect(); break
    case 'status': code = await cmdStatus(); break
    case 'use': code = await cmdUse(rest.join(' ').trim() || undefined); break
    case 'leave': code = await cmdLeave(); break
    case 'send': {
      const parsed = parseSend(rest)
      const text = parsed.fromStdin ? await readStdin() : parsed.text
      code = await cmdSend(parsed.to, text, { thread: parsed.thread })
      break
    }
    case 'collaborate': code = await cmdCollaborate(rest[0], rest.slice(1)); break
    case 'inbox': code = await cmdInbox(); break
    case 'disconnect': code = await cmdDisconnect(); break
    case 'token': {
      // Deliberately absent as a convenience: there is no command that prints a credential.
      process.stderr.write('There is no command that prints a credential.\n')
      code = 1
      break
    }
    default:
      process.stdout.write(
        'subcortex connect | use <brain> | leave | status | send <brain> [--thread <thread>] <message | -> '
        + '| collaborate new | start <key> | list | end <collaborator> | inbox | disconnect\n'
      )
      code = command ? 1 : 0
  }
  process.exit(code)
}

// Run only when this file is the program. Importing it to exercise a command — which is the only
// way `use` can be run without a person at a browser — must not also run `main` and exit the
// process out from under the test.
const invokedDirectly = process.argv[1]?.includes('cli')
if (invokedDirectly) {
  main().catch((error: Error) => {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  })
}
