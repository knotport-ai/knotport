// Keeps a group a chat brought back to the sidebar back for good: the sidebar shows it again at once
// (`botChatGroupArchiveView`), and this writes that down once, so the group stays when the chat later
// goes quiet or moves to History again.
import { useEffect, useMemo, useRef } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { botChatGroupArchiveView } from '../../../../shared/bots/bot-chat-group-archive'
import { persistRevivedBotChatGroup } from './bot-chat-group-archive-actions'

export function usePersistRevivedBotChatGroups(
  bot: Bot,
  data: ChatTopics,
  listed: ReadonlySet<string>,
  enabled: boolean
): void {
  const revived = useMemo(() => botChatGroupArchiveView(data, listed).revived, [data, listed])
  // One write per group archive: a failed or slow write is not retried on every render.
  const written = useRef(new Set<string>())
  useEffect(() => {
    if (!enabled || data.groupArchive !== true) {
      return
    }
    for (const id of revived) {
      const archivedAt = data.groups.find((group) => group.id === id)?.archivedAt
      const key = JSON.stringify([bot.hostId, bot.id, id, archivedAt])
      if (!written.current.has(key)) {
        written.current.add(key)
        void persistRevivedBotChatGroup(bot, id)
      }
    }
  }, [bot, data, revived, enabled])
}
