import { describe, expect, it, vi } from 'vitest'
import { runAllCleanups } from './run-all-cleanups.test-support'

describe('runAllCleanups', () => {
  it('runs the cleanups after a failed one and reports every failure', async () => {
    const closed = new Error('already closed')
    const refused = new Error('refused')
    const removeDirectory = vi.fn()

    const outcome = runAllCleanups(
      [
        () => {
          throw closed
        },
        () => Promise.reject(refused),
        removeDirectory
      ],
      'Fixture disposal failed'
    )

    await expect(outcome).rejects.toMatchObject({
      message: 'Fixture disposal failed',
      errors: [closed, refused]
    })
    expect(removeDirectory).toHaveBeenCalledOnce()
  })

  it('waits for each cleanup before the next and resolves when all succeed', async () => {
    const order: string[] = []
    await runAllCleanups(
      [
        async () => {
          await Promise.resolve()
          order.push('chat')
        },
        () => void order.push('directory')
      ],
      'Fixture disposal failed'
    )
    expect(order).toEqual(['chat', 'directory'])
  })
})
