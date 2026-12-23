import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { GroupMessageRailItem } from './group-message-rail-types'
import type { GroupRailFilterKey, GroupRailSenderFilter } from './group-rail-filter'
import { getGroupSenderColor, type GroupRailSenderColor } from './group-rail-sender-color'

export function groupRailItemTitle(item: GroupMessageRailItem, fallback: string): string {
  return item.promptPreview.length > 0 ? item.promptPreview : fallback
}

export function groupRailRequestBadgeLabel(
  item: GroupMessageRailItem,
  botRequestFallback: string,
  delegationLabel: string
): string | null {
  if (item.requestKind === 'delegation') {
    return delegationLabel
  }
  if (item.requestKind === 'bot_request') {
    if (item.mentionedBotNames.length === 0) {
      return botRequestFallback
    }
    const primary = `@${item.mentionedBotNames[0]}`
    return item.mentionedBotNames.length > 1
      ? `${primary} +${item.mentionedBotNames.length - 1}`
      : primary
  }
  return null
}

export function GroupRailFilterChips({
  filterKey,
  totalCount,
  showBotRequests,
  botRequestCount,
  senderFilters,
  colorMap,
  onSelectFilter
}: {
  filterKey: GroupRailFilterKey
  totalCount: number
  showBotRequests: boolean
  botRequestCount: number
  senderFilters: readonly GroupRailSenderFilter[]
  colorMap: ReadonlyMap<string, GroupRailSenderColor>
  onSelectFilter: (next: GroupRailFilterKey) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      role="group"
      aria-label={t('bots.groups.rail.filterChipsLabel', 'Filter by sender or request type')}
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-2 py-2"
    >
      <button
        type="button"
        data-group-rail-filter="all"
        aria-pressed={filterKey === 'all'}
        onClick={() => onSelectFilter('all')}
        className={cn(
          'inline-flex h-5 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          filterKey === 'all'
            ? 'bg-status-wash font-medium text-foreground'
            : 'text-badge-neutral hover:bg-accent/60 hover:text-foreground'
        )}
      >
        <span>{t('bots.groups.rail.filterAll', 'All')}</span>
        <span className="text-3xs text-muted-foreground tabular-nums">{totalCount}</span>
      </button>

      {showBotRequests ? (
        <button
          type="button"
          data-group-rail-filter="bot_requests"
          aria-pressed={filterKey === 'bot_requests'}
          onClick={() => onSelectFilter('bot_requests')}
          className={cn(
            'inline-flex h-5 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            filterKey === 'bot_requests'
              ? 'bg-status-wash font-medium text-foreground'
              : 'text-badge-neutral hover:bg-accent/60 hover:text-foreground'
          )}
        >
          <span>{t('bots.groups.rail.filterBotRequests', 'Bot requests')}</span>
          <span className="text-3xs text-muted-foreground tabular-nums">{botRequestCount}</span>
        </button>
      ) : null}

      {senderFilters.map((sender) => {
        const key: GroupRailFilterKey = `sender:${sender.senderId}`
        const active = filterKey === key
        const color = getGroupSenderColor(sender.senderId, sender.senderRole, colorMap)
        const label = sender.isSelf ? t('people.chat.you', 'You') : sender.senderName
        return (
          <button
            key={sender.senderId}
            type="button"
            data-group-rail-filter={key}
            aria-pressed={active}
            onClick={() => onSelectFilter(key)}
            className={cn(
              'inline-flex h-5 max-w-32 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'bg-status-wash font-medium text-foreground'
                : 'text-badge-neutral hover:bg-accent/60 hover:text-foreground'
            )}
          >
            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', color.dotClass)} />
            <span className="truncate">{label}</span>
            <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
              {sender.count}
            </span>
          </button>
        )
      })}
    </div>
  )
}
