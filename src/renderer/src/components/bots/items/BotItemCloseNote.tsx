import { useTranslate } from '@/i18n/use-translate'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { BotItemMarkdown } from './BotItemMarkdown'

/** A done or canceled item's closing note, above its fields. */
export function BotItemCloseNote({ item }: { item: BotItem }): React.JSX.Element | null {
  const t = useTranslate()
  if (!item.closeNote) {
    return null
  }
  return (
    <div className="rounded-md bg-muted px-2.5 py-2 text-xs leading-[1.45] text-muted-foreground [overflow-wrap:anywhere]">
      <span>
        {item.status === 'canceled'
          ? t('bots.items.view.canceledNote', 'Canceled:')
          : t('bots.items.view.doneNote', 'Done:')}
      </span>{' '}
      <BotItemMarkdown
        text={item.closeNote}
        className="inline text-xs leading-[1.45] text-foreground [&>p:first-child]:inline [&>p]:my-1"
      />
    </div>
  )
}
