export function deliveryCallback({ verifyBrain, display, wake, reportWakeFailure }) {
  return async message => {
    await verifyBrain()
    await display(formatMessage(message))

    if (wake) {
      try {
        await wake(message)
      } catch {
        // The person already received the message. Avoid displaying it twice.
        reportWakeFailure()
      }
    }
  }
}

export function messageText(value) {
  // Render terminal control and directional override characters literally.
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, char => {
    return char === '\n' ? '\n' : `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
}

export function formatMessage({ from, body, seq }) {
  const label = messageText(from).replaceAll('\n', ' ')
  const text = messageText(body).split('\n').map(line => `  ${line}`).join('\n')
  return `\nSubCortex message #${seq} from ${label}\n${text}\n`
}
