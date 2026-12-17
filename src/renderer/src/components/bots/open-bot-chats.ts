import { openBotHome } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'

/** Open the existing Chats panel even when the bot's list is folded. */
export function openBotChats(bot: Bot): void {
  if (!openBotHome(bot)) {
    return
  }
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-chats')
  setRightSidebarOpen(true)
}
