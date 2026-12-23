import { RowAgeColumn } from '@/components/ui/row-age-column'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { botItemStatusName } from '../../../../shared/bots/bot-item-status-name'
import { BotAvatar } from '../bots/BotAvatar'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { openBotItem } from '../bots/items/bot-item-open'
import type { LinkedHomeItem } from './use-conversation-linked-home-items'

function openLinked({ bot, item }: LinkedHomeItem): void {
  void openBotHomeTab(bot).then(() => openBotItem(bot, item.uid))
}

/** Work the viewer's bots keep in their own Homes for this conversation; the header says who sees it. */
export function ConversationLinkedHomeItemsSection({
  rows,
  now
}: {
  rows: readonly LinkedHomeItem[]
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  if (rows.length === 0) {
    return null
  }
  return (
    <section className="flex flex-col gap-0.5" data-conversation-linked-home-items="">
      <BotPanelSectionHeader
        title={t('people.sidebar.privateFollowUps', 'Private follow-ups')}
        summary={t('people.sidebar.onlyYouSee', 'Only you can see these')}
      />
      <div className="flex flex-col">
        {rows.map((row) => {
          const { bot, item } = row
          const number = formatBotItemNumber(item.number)
          return (
            <button
              key={item.uid}
              type="button"
              data-conversation-linked-home-item={item.uid}
              data-single-line-row=""
              title={item.title}
              aria-label={[
                `${number} ${item.title}`,
                bot.name,
                botItemStatusName(item.status, t)
              ].join(' · ')}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => openLinked(row)}
            >
              <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                <BotItemStatusGlyph status={item.status} />
              </span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{number}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground">
                {item.title}
              </span>
              <BotAvatar bot={bot} className="size-4 rounded-[17%] text-3xs" />
              <RowAgeColumn className="@max-[284px]:hidden">
                {formatUiShortTimeAgo(item.lastActivityAt, locale, now)}
              </RowAgeColumn>
            </button>
          )
        })}
      </div>
    </section>
  )
}
