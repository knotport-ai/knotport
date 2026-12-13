// A bot's chats in the sidebar by side: the owner's own first, then, under a Negotiations header, the
// chats whose other side is someone else's.
import { useTranslate } from '@/i18n/use-translate'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'

/** Not a chat id: chat ids are session ids. */
const NEGOTIATIONS_KEY = '\u0000negotiations'

function NegotiationsHeader(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-w-0 items-center pt-1 pr-2 pl-1 text-2xs font-semibold text-muted-foreground">
      {t('bots.negotiations.heading', 'Negotiations')}
    </div>
  )
}

/** The rows of `views` by side, with `between` after the owner's own; the header shows only over
 *  negotiations. */
export function botSidebarRowsBySide<V extends { chat: BotChatTreeChat }>(
  views: readonly V[],
  row: (view: V) => React.JSX.Element,
  between: readonly React.JSX.Element[] = []
): React.JSX.Element[] {
  const negotiations = views.filter((view) => view.chat.negotiation)
  return [
    ...views.filter((view) => !view.chat.negotiation).map(row),
    ...between,
    ...(negotiations.length > 0
      ? [<NegotiationsHeader key={NEGOTIATIONS_KEY} />, ...negotiations.map(row)]
      : [])
  ]
}
