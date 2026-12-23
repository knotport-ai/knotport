// The Home panel's filter: which of the conversation's bots, and only what needs the viewer.
import { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { BOT_ITEM_NO_FILTER, type BotItemFilter } from '../../../../shared/bots/bot-item-groups'

export function useConversationHomeFilter(
  candidateBots: readonly Bot[],
  onChange: () => void
): {
  filter: BotItemFilter
  setFilter: (next: BotItemFilter) => void
  clearFilter: () => void
  /** What the filter leaves, in words; empty while it is off. */
  named: string
} {
  const t = useTranslate()
  const [botIds, setBotIds] = useState<readonly string[] | null>(null)
  const [needsYou, setNeedsYou] = useState(false)
  const filter: BotItemFilter = useMemo(() => {
    const shown = botIds?.filter((id) => candidateBots.some((bot) => bot.id === id)) ?? []
    return { chatIds: null, botIds: shown.length > 0 ? shown : null, needsYou }
  }, [botIds, candidateBots, needsYou])
  const setFilter = (next: BotItemFilter): void => {
    onChange()
    setBotIds(next.botIds)
    setNeedsYou(next.needsYou)
  }
  const filteredBots = candidateBots.filter((bot) => filter.botIds?.includes(bot.id))
  const named = [
    ...(filteredBots.length > 0 ? [filteredBots.map((bot) => bot.name).join(', ')] : []),
    ...(needsYou ? [t('bots.items.filter.needsYou', 'Needs you only')] : [])
  ].join(' · ')
  return { filter, setFilter, clearFilter: () => setFilter(BOT_ITEM_NO_FILTER), named }
}
