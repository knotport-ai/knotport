import {
  isHumanRequestMessage,
  type AgentSessionConversationOutline
} from '../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import { isAdmissibleAgentJournalMessageBody } from '../../../shared/agent-session/journal/agent-session-journal-schemas'
import { nativeChatMessageSenderFields } from '../../../shared/native-chat-message-sender-fields'
import type { JournalSqlScope } from './journal-sql-scope'

/** What one outline read may look up in stored messages. An outline is built again on every change,
 *  so a long chat an older build saved is never read through for it. */
export const OUTLINE_LOOKUP_MAX_ROWS = 512
export const OUTLINE_LOOKUP_MAX_BYTES = 2 * 1024 * 1024

/** Projects who sent a stored message as a new row does, so both agree on every mark. Another
 *  message's words say nothing about this one. */
function storedMessageIsHumanRequest(
  scope: JournalSqlScope,
  itemId: string,
  payload: string
): boolean {
  try {
    const stored = scope.parse(payload)
    if (typeof stored !== 'object' || !stored || !('itemId' in stored) || !('body' in stored)) {
      return false
    }
    const { body } = stored
    return (
      stored.itemId === itemId &&
      isAdmissibleAgentJournalMessageBody(body) &&
      body.role === 'user' &&
      isHumanRequestMessage({ role: 'user', ...nativeChatMessageSenderFields(body, 'user') })
    )
  } catch {
    return false
  }
}

/** Keeps the mark only on what a person is known to have written. A source an older build saved lost
 *  that no person wrote its message, and the stored message still says. One that is missing, damaged
 *  or past the limits stays listed without the mark: unknown is not a person's. */
export function withVerifiedHumanRequests(
  scope: JournalSqlScope,
  outline: AgentSessionConversationOutline,
  originRead: (itemId: string) => boolean
): AgentSessionConversationOutline {
  // The size is read from the row's header, so a message past the limit is never loaded.
  const readMessage = scope.db.prepare(`SELECT octet_length(payload_json) AS bytes,
    CASE WHEN octet_length(payload_json)<=? THEN payload_json END AS payload
    FROM journal_items WHERE session_id=? AND epoch=? AND item_id=?`)
  let rowsLeft = OUTLINE_LOOKUP_MAX_ROWS
  let bytesLeft = OUTLINE_LOOKUP_MAX_BYTES
  const isHumanRequest = (itemId: string): boolean => {
    if (originRead(itemId)) {
      return true
    }
    if (rowsLeft === 0) {
      return false
    }
    rowsLeft -= 1
    const row = readMessage.get(bytesLeft, ...scope.prefix, itemId)
    if (typeof row?.payload !== 'string') {
      return false
    }
    bytesLeft -= Number(row.bytes)
    return storedMessageIsHumanRequest(scope, itemId, row.payload)
  }
  const entries = [...outline.entries]
  // Newest first: the likeliest jump targets.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const { humanRequest, ...entry } = entries[index]
    if (humanRequest && !isHumanRequest(entry.itemId)) {
      entries[index] = entry
    }
  }
  return { ...outline, entries }
}
