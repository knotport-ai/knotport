import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { UnreadChatTarget } from './message-counts'

/** One unread group holding `count` messages; none for 0. For tests that only read the totals. */
export function unreadTargetsOf(count: number): UnreadChatTarget[] {
  const conversationId = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445568')
  const accountId = AccountIdSchema.parse('acct_fixture_self')
  return count > 0
    ? [{ kind: 'group', key: `group:${conversationId}`, count, accountId, conversationId }]
    : []
}
