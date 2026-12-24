// Opens the chat a delegated task runs in, when its Bot is one of yours on this computer.
import { useCallback } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import { openBotSession } from './bot-session-open'

export function useOpenBotThread(bots: readonly Bot[]): (botId: string, sessionId: string) => void {
  return useCallback(
    (botId: string, sessionId: string) => {
      const bot = bots.find((entry) => entry.id === botId)
      if (bot) {
        openBotSession(bot, sessionId)
      }
    },
    [bots]
  )
}
