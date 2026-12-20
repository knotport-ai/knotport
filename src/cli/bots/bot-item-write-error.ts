import { RuntimeClientError } from '../runtime/connection/types'

/** Only a proven pre-send failure is safe to reconcile as an unsent mutation. */
export function botItemWriteError(error: unknown, method: string): never {
  if (
    error instanceof RuntimeClientError &&
    error.code === 'runtime_unavailable' &&
    error.data &&
    typeof error.data === 'object' &&
    'requestSent' in error.data &&
    error.data.requestSent === false
  ) {
    const recovery =
      method === 'bots.items.add'
        ? 'After reconnecting, run knotport bot item list and reuse the matching item. Add it once only if absent.'
        : 'After reconnecting, run knotport bot item show <n> and apply only the missing change against its current version.'
    const prior =
      'nextSteps' in error.data && Array.isArray(error.data.nextSteps) ? error.data.nextSteps : []
    throw new RuntimeClientError(error.code, `Item tracking failed. ${error.message}`, {
      ...error.data,
      itemTracking: 'not-sent',
      nextSteps: [...prior, `Tell the owner the item change was not saved. ${recovery}`]
    })
  }
  throw error
}
