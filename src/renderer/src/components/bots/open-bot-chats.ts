import { create } from 'zustand'
import { openBotHome } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botChatViewer } from './bot-chat-viewer'

export function historyKey(bot: Bot) {
  return JSON.stringify([botChatViewer(useAppStore.getState()), botRefKey(bot)])
}
export const useHistoryTarget = create<{ key: string; topic?: string }>(() => ({ key: '' }))

/** A new request also focuses a search field already on screen. */
export function openBotChats(bot: Bot, topic?: string): void {
  if (!openBotHome(bot)) {
    return
  }
  useHistoryTarget.setState({ key: historyKey(bot), topic })
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-chats')
  setRightSidebarOpen(true)
}
