import { toast } from 'sonner'
import { conversationUnreadMark } from '@/attention/unread/message-counts'
import { useNow } from '@/lib/window-activity/use-now'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import {
  isMutedUntil,
  UNREAD_NOTHING,
  type UnreadRowMark
} from '../../../../shared/unread/unread-contract'
import { chatErrorSentence, getChatClientStore } from './chat-client-store'

export type ConversationMute = { muted: boolean; mark: UnreadRowMark; toggle: () => void }

/** What a People or Groups row shows for its chat, and its mute, which the account keeps for every device. */
export function useConversationMute(
  conversation: { id: ConversationId; unreadCount: number; mutedUntil?: string } | null
): ConversationMute {
  const now = useNow(60_000, Boolean(conversation?.mutedUntil))
  const muted = isMutedUntil(conversation?.mutedUntil, now)
  return {
    muted,
    mark: conversation ? conversationUnreadMark(conversation, now) : UNREAD_NOTHING,
    toggle: () => {
      const api = getChatClientStore().api
      if (!api || !conversation) {
        return
      }
      void api
        .setConversationMuted({ conversationId: conversation.id, muted: !muted })
        .then((result) => {
          if (!result.ok) {
            toast.error(chatErrorSentence(result.error))
          }
        })
    }
  }
}
