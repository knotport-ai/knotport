import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GroupMessageRailItem } from './group-message-rail-types'
import { getGroupSenderColor, type GroupRailSenderColor } from './group-rail-sender-color'
import { groupRailItemTitle, groupRailRequestBadgeLabel } from './GroupRailFilterChips'

export function GroupRailHoverPreview({
  item,
  colorMap
}: {
  item: GroupMessageRailItem
  colorMap: ReadonlyMap<string, GroupRailSenderColor>
}): React.JSX.Element {
  const t = useTranslate()
  const color = getGroupSenderColor(item.senderId, item.senderRole, colorMap)
  const you = t('people.chat.you', 'You')
  const emptyMessageLabel = t('components.native-chat.railEmptyMessage', 'Message')
  const botRequestBadge = t('bots.groups.rail.botRequestBadge', 'Bot request')
  const delegationBadge = t('bots.groups.rail.delegationBadge', 'Delegation')
  const badge = groupRailRequestBadgeLabel(item, botRequestBadge, delegationBadge)

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', color.dotClass)} />
        <span className="truncate text-xs font-medium text-muted-foreground">
          {item.senderName}
        </span>
        {item.isSelf && item.senderName !== you ? (
          <Badge variant="compactMuted">{you}</Badge>
        ) : null}
        {badge ? (
          <Badge variant="compactOutline" className="ml-auto max-w-28 shrink-0">
            <span className="truncate">{badge}</span>
          </Badge>
        ) : null}
      </div>
      <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
        {groupRailItemTitle(item, emptyMessageLabel)}
      </p>
      {item.replyPreview ? (
        <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
          {item.replyPreview}
        </p>
      ) : null}
    </div>
  )
}
