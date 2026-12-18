import { describe, expect, it, vi } from 'vitest'
import type { HostAccessRequest } from '@/lib/bot-access-requests'

vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBots: () => [],
  readBotHostState: () => 'live',
  readBotItemsNeedingOwner: () => 0,
  subscribeToBotChanges: () => () => {}
}))

const { nextAccessRequestExpiry } = await import('./activity-inbox')

describe('nextAccessRequestExpiry', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reads only expiresAt.
  const request = (expiresAt: number) => ({ expiresAt }) as HostAccessRequest
  it('is the first expiry still ahead', () => {
    expect(nextAccessRequestExpiry([request(50), request(30), request(5)], 10)).toBe(30)
    expect(nextAccessRequestExpiry([request(5)], 10)).toBeNull()
  })
})
