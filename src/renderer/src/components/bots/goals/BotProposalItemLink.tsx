// "Open ↗", beside how a proposal ended: to the item its work is in, or the one already about the same.
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import { openBotItem } from '../items/bot-item-open'

export function BotProposalItemLink({
  bot,
  itemUid,
  besideBotId
}: {
  /** Whose item it is. */
  bot: Bot
  itemUid: string
  /** The bot whose chat or panel this is: its own items open beside it. */
  besideBotId: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      className="rounded-xs underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onClick={() =>
        bot.id === besideBotId
          ? openBotItem(bot, itemUid)
          : void openBotHomeTab(bot).then(() => openBotItem(bot, itemUid))
      }
    >
      {t('bots.goals.rollup.open', 'Open')}
      <span aria-hidden>{'\u00a0↗'}</span>
    </button>
  )
}
