// The words of an item's fold: its title once, where the item stands now, how many updates it holds
// and, once the item is closed, what came of it.
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { botItemStatusName } from '@/components/bots/items/bot-item-status-name'
import { isOpenBotItemStatus } from '../../../../../../shared/bots/bot-items'
import type { BotItemNoteItem } from '../../../../../../shared/bots/bot-item-note'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  botItemNoteSummary,
  botStatusLine
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-update'
import { openChipItem } from '../../bot-items/NativeChatBotItemNoteRow'
import { nativeChatBotUpdateLine } from './native-chat-bot-update-line'

/** The newest words that came with an update, without the item's title; empty when none did. */
export function nativeChatBotItemResult(
  updates: readonly NativeChatMessage[],
  title: string,
  t: Translate
): string {
  for (const message of updates.toReversed()) {
    const said = message.botItemNote
      ? botItemNoteSummary(message.botItemNote).text
      : message.agentStart
        ? ''
        : botStatusLine(nativeChatBotUpdateLine(message, t).line, title)
    if (said) {
      return said
    }
  }
  return ''
}

export function NativeChatBotItemFoldHead({
  item,
  countText,
  result
}: {
  item: BotItemNoteItem
  countText: string
  result: string
}): React.JSX.Element {
  const t = useTranslate()
  const status = botItemStatusName(item.status, t)
  return (
    <span className="pointer-events-none relative flex min-w-0 grow items-center gap-1.5">
      <button
        type="button"
        data-native-chat-bot-fold-title=""
        aria-label={t('bots.items.chat.chipLabel', '{{title}}, {{status}}', {
          title: item.title,
          status
        })}
        title={item.title}
        className="pointer-events-auto min-w-0 max-w-fit shrink grow-[999] basis-24 cursor-pointer truncate rounded-sm text-left font-medium text-chat-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => openChipItem(item.uid)}
      >
        {item.title}
      </button>
      <span
        key={item.status}
        aria-hidden
        data-native-chat-bot-fold-status={item.status}
        className="flex shrink-0 items-center gap-1 whitespace-nowrap text-chat-foreground duration-240 animate-in fade-in-25 motion-reduce:animate-none"
      >
        <BotItemStatusGlyph status={item.status} size="sidebar" />
        {status}
      </span>
      <span aria-hidden className="shrink-0">
        ·
      </span>
      <span
        key={countText}
        aria-hidden
        data-native-chat-bot-fold-count=""
        className="shrink-0 whitespace-nowrap duration-120 animate-in fade-in-25 motion-reduce:animate-none"
      >
        {countText}
      </span>
      {result && !isOpenBotItemStatus(item.status) ? (
        <span
          aria-hidden
          data-native-chat-bot-fold-line=""
          className="min-w-0 max-w-fit shrink grow basis-0 truncate duration-240 animate-in fade-in-0 motion-reduce:animate-none @max-[400px]/agent-row:hidden"
        >
          {result}
        </span>
      ) : null}
    </span>
  )
}
