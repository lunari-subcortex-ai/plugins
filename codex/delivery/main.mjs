import { parseArgs } from 'node:util'
import { ConnectiveBody } from '@subcortex-ai/sdk'
import { authorize } from './authorize.mjs'
import { activeBrain, openCodex, wakeCodex } from './codex.mjs'
import { deliveryCallback } from './listener.mjs'

const endpoint = 'https://api.subcortex.app'

async function main() {
  const { values } = parseArgs({ options: { thread: { type: 'string' }, wake: { type: 'boolean' } } })
  if (!values.thread) throw new Error('Usage: npm run delivery -- --thread <Codex session ID> [--wake]')
  const codex = await openCodex()
  const threadId = values.thread
  let body
  let finish
  const stopped = new Promise(resolve => { finish = resolve })
  const signals = ['SIGINT', 'SIGTERM']

  try {
    const expected = await activeBrain(codex, threadId)
    const enrollment = await authorize(endpoint)
    if (enrollment.brain.ref !== expected) {
      throw new Error('Choose the same Brain for delivery that is active in the Codex session.')
    }

    body = new ConnectiveBody({
      endpoint,
      credential: enrollment.credential,
      canStream: true,
      onMessage: deliveryCallback({
        async verifyBrain() {
          try {
            if (await activeBrain(codex, threadId) === expected) return
          } catch {
            // A missing or unverifiable thread is also an unsafe target.
          }
          finish('Delivery stopped because the active Brain or Codex session could no longer be verified.')
          throw new Error('The target Brain could not be verified.')
        },
        display: text => new Promise((resolve, reject) => {
          process.stdout.write(text, error => error ? reject(error) : resolve())
        }),
        wake: values.wake ? message => wakeCodex(codex, threadId, message) : undefined,
        reportWakeFailure: () => process.stderr.write('Message displayed. Codex did not confirm the wake request.\n'),
      }),
      onStateChange: state => {
        if (state === 'revoked' || state === 'unauthorized') {
          finish('The delivery Presence was refused. Run delivery again to reconnect.')
        }
      },
      onError: () => process.stderr.write('SubCortex delivery interrupted. The SDK will retry.\n'),
    })

    for (const signal of signals) process.once(signal, finish)
    await body.start()
    console.log(`SubCortex delivery connected to ${enrollment.brain.name.replace(/[\p{C}]/gu, '')}.`)
    const reason = await stopped
    if (reason && !signals.includes(reason)) throw new Error(reason)
  } finally {
    for (const signal of signals) process.removeListener(signal, finish)
    try {
      await body?.stop()
    } finally {
      codex.close()
    }
  }
}

main().catch(error => {
  process.stderr.write(`SubCortex delivery: ${error.message}\n`)
  process.exitCode = 1
})
