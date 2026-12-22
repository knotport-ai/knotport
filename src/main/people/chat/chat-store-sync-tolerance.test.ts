import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatStore } from './chat-store'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotDelegation,
  makeConversation,
  makeDelegationEvent,
  makeServerMessage,
  makeSyncEvent
} from './chat-store-test-fixtures'

describe('sync batches with payloads this build cannot read', () => {
  let store: ChatStore
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    store = new ChatStore(AVA, ':memory:')
    store.upsertConversation(makeConversation())
  })

  afterEach(() => {
    store.close()
    warn.mockRestore()
  })

  const unreadableDelegation = (critical: boolean) => {
    const delegation = makeBotDelegation({ subject: 'Private subject' })
    return makeSyncEvent(
      1,
      'delegation.updated',
      { delegation, event: { ...makeDelegationEvent(delegation), event_kind: 'from_the_future' } },
      critical
    )
  }

  it('skips a non-critical event with an unknown event kind and applies the rest', () => {
    const outcome = store.applySyncBatch(
      [
        unreadableDelegation(false),
        makeSyncEvent(2, 'message.created', {
          message: makeServerMessage(1, BEN, 'Still delivered'),
          conversation: makeConversation({ latestSeq: 1 })
        })
      ],
      'v2.cursor.2',
      2
    )

    expect(outcome.requiresBootstrap).toBe(false)
    expect(store.readHistoryPage(CONV_ID)?.view.messages.map((m) => m.body)).toEqual([
      'Still delivered'
    ])
    expect(store.getSyncHead()).toMatchObject({ cursor: 'v2.cursor.2', streamSeq: 2 })
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]?.[1]).toEqual({
      type: 'delegation.updated',
      critical: false,
      issuePaths: ['event.event_kind']
    })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Private subject')
  })

  it('asks for a bootstrap when the unreadable event is critical', () => {
    const outcome = store.applySyncBatch([unreadableDelegation(true)], 'v2.cursor.1', 1)

    expect(outcome.requiresBootstrap).toBe(true)
    expect(store.getSyncHead()?.cursor ?? null).not.toBe('v2.cursor.1')
  })
})
