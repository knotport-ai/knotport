import { expect, it, vi } from 'vitest'
import type { SyncEventSnapshot } from '../../../shared/conversations/chat-wire'
import type { ActiveChatSession, ChatSessionRunnerCallbacks } from './chat-session-state'
import type { ChatSyncClient } from './chat-sync-client'
import { applyRealtimeChatEvent } from './chat-session-sync'

vi.mock('./chat-session-state', () => ({
  callChatApi: vi.fn(),
  emitHydratedFromStoreIfNeeded: vi.fn()
}))
vi.mock('./chat-unread-history', () => ({ resumeUnreadHistory: vi.fn() }))

async function receive(type: string, payload: Record<string, unknown>) {
  const onCollaborationChanged = vi.fn()
  const onJoinRequestsChanged = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one realtime event reads only these session fields.
  const session = {
    accountId: 'acct_test_1',
    stopped: false,
    receipts: { flush: vi.fn() },
    store: {
      ready: async () => {},
      getSyncHead: () => ({ streamSeq: 1 }),
      applySyncBatch: async () => ({
        requiresBootstrap: false,
        touchedConversationIds: [],
        appliedMessages: []
      })
    }
  } as unknown as ActiveChatSession
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner calls only these for a membership event.
  const callbacks = {
    isCurrent: () => true,
    emit: vi.fn(),
    onCollaborationChanged,
    onJoinRequestsChanged
  } as unknown as ChatSessionRunnerCallbacks
  await applyRealtimeChatEvent(
    session,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an event in sequence never asks the service.
    {} as ChatSyncClient,
    async () => ({ status: 'off' }),
    callbacks,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the type and account ID matter here.
    { type, payload } as unknown as SyncEventSnapshot,
    'cursor',
    2
  )
  return Object.assign(onCollaborationChanged, { onJoinRequestsChanged })
}

it.each(['membership.removed', 'membership.left'])(
  'closes everything a group shared after this account’s own %s',
  async (type) => {
    const changed = await receive(type, { account_id: 'acct_test_1' })
    expect(changed).toHaveBeenCalledWith('acct_test_1', [
      'spaces',
      'files',
      'documents',
      'shares',
      'activity'
    ])
  }
)

it('changes nothing when someone else is removed', async () => {
  expect(await receive('membership.removed', { account_id: 'acct_test_2' })).not.toHaveBeenCalled()
})

it.each([
  ['conversation.join_request_created', true],
  ['conversation.join_request_decided', false]
])('passes on that the join requests of a group changed after %s', async (type, arrived) => {
  const conversationId = '0190d1a0-0000-7000-8000-000000000001'
  const { onJoinRequestsChanged } = await receive(type, {
    conversation_id: conversationId,
    request_id: 'r1'
  })
  expect(onJoinRequestsChanged.mock.calls).toEqual([[{ conversationId, arrived }]])
})
