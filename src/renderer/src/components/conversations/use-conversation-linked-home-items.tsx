// The viewer's own bots' Home items that link back to this conversation. Home items are the owner's
// alone, so callers pass only bots the viewer owns on this computer (`useProjectionBots`).
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItemFilter } from '../../../../shared/bots/bot-item-groups'
import { isOpenBotItemStatus, type BotItem } from '../../../../shared/bots/bot-items'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import { useBotItems } from '../bots/items/use-bot-items'
import { botItemLinksToConversation } from './conversation-item-scoping'

export type LinkedHomeItem = { bot: Bot; item: BotItem }
type ProjectedBot = Bot & Pick<BotRef, 'itemsPeopleScope'>

const NONE: readonly BotItem[] = []

const LinkedHomeItemsReader = memo(function LinkedHomeItemsReader({
  bot,
  conversationId,
  report
}: {
  bot: Bot
  conversationId: string
  report: (botKey: string, items: readonly BotItem[] | null) => void
}): null {
  const { read } = useBotItems(bot)
  const items = read?.items ?? NONE
  const linked = useMemo(
    () =>
      items.filter(
        (item) =>
          isOpenBotItemStatus(item.status) && botItemLinksToConversation(item, conversationId)
      ),
    [items, conversationId]
  )
  const key = botRefKey(bot)
  useEffect(() => report(key, linked), [key, linked, report])
  useEffect(() => () => report(key, null), [key, report])
  return null
})

export function useConversationLinkedHomeItems({
  bots,
  conversationId,
  filter,
  listed
}: {
  bots: readonly ProjectedBot[]
  conversationId: string | undefined
  filter: BotItemFilter
  /** Items the panel already lists. */
  listed: readonly BotItem[]
}): { readers: React.ReactNode; rows: readonly LinkedHomeItem[] } {
  const [byBot, setByBot] = useState<ReadonlyMap<string, readonly BotItem[]>>(new Map())
  const report = useCallback((botKey: string, items: readonly BotItem[] | null) => {
    setByBot((current) => {
      if (current.get(botKey) === items || (!items?.length && !current.has(botKey))) {
        return current
      }
      const next = new Map(current)
      if (items?.length) {
        next.set(botKey, items)
      } else {
        next.delete(botKey)
      }
      return next
    })
  }, [])
  // The projection's scope reads the conversation's items; without it, the bot's own Home.
  const homeBots = useMemo(
    () => bots.map(({ itemsPeopleScope: _scope, ...bot }): Bot => bot),
    [bots]
  )
  const rows = useMemo(() => {
    const seen = new Set(listed.map((item) => item.uid))
    return homeBots
      .filter((bot) => filter.botIds === null || filter.botIds.includes(bot.id))
      .flatMap((bot) => (byBot.get(botRefKey(bot)) ?? NONE).map((item) => ({ bot, item })))
      .filter(({ item }) => !seen.has(item.uid))
      .filter(({ item }) => !filter.needsYou || item.status === 'needs_you')
      .sort((a, b) => b.item.lastActivityAt - a.item.lastActivityAt)
  }, [byBot, filter.botIds, filter.needsYou, homeBots, listed])
  return {
    readers: conversationId
      ? homeBots.map((bot) => (
          <LinkedHomeItemsReader
            key={botRefKey(bot)}
            bot={bot}
            conversationId={conversationId}
            report={report}
          />
        ))
      : null,
    rows
  }
}
