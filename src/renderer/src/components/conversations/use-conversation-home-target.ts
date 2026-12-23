// Shows in the Home panel the run or delegation the sidebar asked for.
import { useState } from 'react'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import { useConversationPanelTarget } from './conversation-open-target'

export function useConversationHomeTarget({
  conversationId,
  workingItems,
  clearFilter,
  openItem,
  closeItem,
  openDelegation
}: {
  conversationId: ConversationId | undefined
  workingItems: readonly BotItem[]
  clearFilter: () => void
  openItem: (uid: string) => void
  closeItem: () => void
  /** With null, back to the list. */
  openDelegation: (id: string | null) => void
}): { revealedBotId: string | null; onRevealed: () => void } {
  const [revealedBotId, setRevealedBotId] = useState<string | null>(null)
  useConversationPanelTarget(conversationId, (target) => {
    clearFilter()
    if (target.kind === 'delegation') {
      closeItem()
      openDelegation(target.id)
      return
    }
    openDelegation(null)
    // A bot at work on an item has no row of its own: the item stands for its run.
    const item = workingItems.find(({ owner }) => owner.botId === target.botId)
    if (item) {
      openItem(item.uid)
    } else {
      closeItem()
      setRevealedBotId(target.botId)
    }
  })
  return { revealedBotId, onRevealed: () => setRevealedBotId(null) }
}
