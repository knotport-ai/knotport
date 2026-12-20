import { expect, it, vi } from 'vitest'
import { submitConnectorContinuation } from './connector-continuation-send'

it.each(['returned', 'dropped', 'recorded', 'unconfirmed'] as const)(
  'waits for a %s outcome after admission',
  async (outcome) => {
    const reveal = vi.fn()
    const result = submitConnectorContinuation(
      {
        onSubmitted: reveal,
        send: (text, attachments, request) => {
          expect(text).toBe('Plan the release')
          expect(attachments).toEqual([])
          expect(request?.callerKeepsText).toBe(true)
          queueMicrotask(() => request?.onSettled?.(outcome))
          return 'queued'
        }
      },
      'Plan the release'
    )
    await (outcome === 'unconfirmed'
      ? expect(result).rejects.toThrow('connector_delivery_unconfirmed')
      : expect(result).resolves.toBe(outcome === 'recorded'))
    expect(reveal).toHaveBeenCalledOnce()
  }
)

it('returns a rejected admission without waiting for a callback', async () => {
  await expect(submitConnectorContinuation({ send: () => false }, 'Plan')).resolves.toBe(false)
})
