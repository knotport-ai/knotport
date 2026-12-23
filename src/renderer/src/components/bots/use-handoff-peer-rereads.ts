import { useEffect, useMemo } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotHostRead } from './bot-host-read-contract'

/** Re-reads the bot's value when a bot holding a task handed from these chats changes: a notice names only the
 *  bot whose own work it was. */
export function useHandoffPeerRereads<T>(
  read: BotHostRead<T>,
  bot: Bot | null,
  chats: readonly BotChatTreeChat[] | undefined
): void {
  const hostId = bot?.hostId ?? null
  const botId = bot?.id ?? null
  const peers = useMemo(() => {
    const tasks = (chats ?? []).flatMap((chat) => chat.tasks ?? [])
    const holders = tasks.flatMap((task) =>
      (task.handoffs ?? []).map(({ bot: held }) => held.botId)
    )
    return JSON.stringify([...new Set(holders)].sort())
  }, [chats])
  useEffect(() => {
    if (!hostId || !botId) {
      return undefined
    }
    const ids: string[] = JSON.parse(peers)
    const stops = ids.map((peer) =>
      onBotsChanged(() => read.request({ hostId, id: botId }), hostId, {
        botId: peer,
        kinds: read.kinds
      })
    )
    return () => stops.forEach((stop) => stop())
  }, [read, hostId, botId, peers])
}
