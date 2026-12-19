// Whether the other people in a chat may mention one of the owner's bots. The chat snapshot drives
// the switch and mention resolution, including changes made on other devices.
import { useState } from 'react'
import type {
  ConversationId,
  GroupBotMemberView
} from '../../../../../shared/conversations/chat-view'
import { getChatClientStore } from '../../people/chat-client-store'

export type BotMentionAccess = {
  saving: boolean
  failed: boolean
  change: (allow: boolean) => Promise<void>
}

export function useBotMentionAccess(
  conversationId: ConversationId,
  botId: GroupBotMemberView['botId']
): BotMentionAccess {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const change = async (allow: boolean): Promise<void> => {
    if (saving) {
      return
    }
    setSaving(true)
    setFailed(false)
    try {
      const result = await getChatClientStore().api?.updateGroupBot({
        conversationId,
        botId,
        mentionableBy: allow ? 'members' : 'owner'
      })
      setFailed(!result?.ok)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return { saving, failed, change }
}
