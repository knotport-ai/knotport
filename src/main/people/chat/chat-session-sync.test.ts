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
    onCollaborationChanged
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
  return onCollaborationChanged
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
