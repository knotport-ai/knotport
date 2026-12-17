import { expect, it } from 'vitest'
import { mobileStructuredSendQueues } from './mobile-structured-send-queue-rule'

it.each([true, false])(
  'suppresses the hold choice on a Bot chat while preserving workspace actions (%s)',
  (alternate) => {
    const state = { items: [], queuedMessages: [], currentRequests: [] }
    const send = { alternate, isWorking: true, stopping: false }
    expect(mobileStructuredSendQueues(true, false, state, { ...send, botChat: true })).toBe(false)
    expect(mobileStructuredSendQueues(true, true, state, { ...send, botChat: true })).toBe(true)
    expect(
      mobileStructuredSendQueues(true, false, state, { ...send, botChat: true, deferred: true })
    ).toBe(true)
    expect(
      mobileStructuredSendQueues(true, false, state, { ...send, botChat: true, stopping: true })
    ).toBe(true)
    expect(mobileStructuredSendQueues(true, true, state, send)).toBe(!alternate)
  }
)
