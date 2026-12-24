import { expect, it, vi } from 'vitest'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import { chatSyncPreferenceRoutes } from './chat-sync-preference-routes'

const conversationId = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')
const auth = { baseUrl: 'https://account.example.test', accessToken: 'fixture' }

it('sends only the preference that changed, and null to unmute', async () => {
  const call = vi.fn().mockResolvedValue({
    preferences: {
      conversation_id: conversationId,
      account_id: 'acct_e4874ae8546e43cb89a730d57f5b614d',
      version: 1,
      pinned_at: null,
      muted_until: null,
      marked_unread_at: null
    }
  })
  const routes = chatSyncPreferenceRoutes(call)
  const path = `/v2/chat/conversations/${conversationId}/preferences`
  await routes.updateConversationPreferences(auth, {
    conversationId,
    clientOperationId: 'one',
    mutedUntil: null
  })
  expect(call).toHaveBeenLastCalledWith(auth, 'PATCH', path, {
    client_operation_id: 'one',
    muted_until: null
  })
  await routes.updateConversationPreferences(auth, {
    conversationId,
    clientOperationId: 'two',
    markedUnreadAt: null
  })
  expect(call).toHaveBeenLastCalledWith(auth, 'PATCH', path, {
    client_operation_id: 'two',
    marked_unread_at: null
  })
})
