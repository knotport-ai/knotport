import { useTranslate } from '@/i18n/use-translate'
import {
  botItemRefNumbers,
  botItemSupersedesOf
} from '../../../../../shared/bots/bot-item-supersedes'

/** "· Replaces #12", after the event that closed those items; nothing for any other. */
export function BotItemReplacesNote({
  data
}: {
  data: Record<string, unknown>
}): React.JSX.Element | null {
  const t = useTranslate()
  const replaced = botItemSupersedesOf(data)
  return replaced.length === 0 ? null : (
    <span className="text-2xs whitespace-nowrap text-muted-foreground">
      {' · '}
      {t('bots.items.activity.replaces', 'Replaces {{items}}', {
        items: botItemRefNumbers(replaced)
      })}
    </span>
  )
}
