import type { NativeChatStructuredComposerTransport } from './composer/submit/native-chat-structured-composer-transport'

/** Keep the host claim until the chat settles the submission. Only a definite refusal permits retry.
 * The card owns the text, so a failed send cannot overwrite the owner's draft. */
export function submitConnectorContinuation(
  transport: Pick<NativeChatStructuredComposerTransport, 'send' | 'onSubmitted'>,
  text: string
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const admission = transport.send(text, [], {
      callerKeepsText: true,
      onSettled: (outcome) => {
        if (outcome === 'unconfirmed') {
          reject(new Error('connector_delivery_unconfirmed'))
        } else {
          resolve(outcome === 'recorded')
        }
      }
    })
    if (admission !== false) {
      transport.onSubmitted?.()
    }
    void Promise.resolve(admission)
      .then((taken) => {
        if (!taken) {
          resolve(false)
        }
      })
      .catch(reject)
  })
}
