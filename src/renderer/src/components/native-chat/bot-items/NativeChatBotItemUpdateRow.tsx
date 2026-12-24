import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { botItemStatusName } from '@/components/bots/items/bot-item-status-name'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotItemNoteView } from '../../../../../shared/bots/bot-item-note'
import { botItemNoteSummary } from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-status-update'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { NATIVE_CHAT_ROW_SHARE } from '../messages/events/native-chat-inline-chip'

/** One change to an item, under a fold headed by that item: its new status and the words that came
 *  with it. */
export function NativeChatBotItemUpdateRow({
  note,
  timestamp
}: {
  note: BotItemNoteView
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const { created, status, text } = botItemNoteSummary(note)
  return (
    <NativeChatEventRow
      icon={<BotItemStatusGlyph status={status} />}
      timestamp={note.at ?? timestamp}
      controlsShown
      // The worker rows beside it keep a chevron after their time.
      className="pe-5"
    >
      {created ? (
        <>
          <span className="shrink-0">{t('components.native-chat.botFold.created', 'Created')}</span>
          <span aria-hidden className="shrink-0">
            ·
          </span>
        </>
      ) : null}
      <span className="shrink-0 font-medium text-chat-foreground">
        {botItemStatusName(status, t)}
      </span>
      {text ? (
        <span className={cn(NATIVE_CHAT_ROW_SHARE, 'ms-0.5')} title={text}>
          {text}
        </span>
      ) : null}
    </NativeChatEventRow>
  )
}
