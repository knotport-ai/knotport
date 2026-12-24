import { Hand, Paperclip, Star } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { TIMELINE_FILTERS, type TimelineFilter } from './timeline-item'

const ICONS = { all: null, files: Paperclip, decisions: Hand, starred: Star } as const

export function TimelineFilterChips({
  filter,
  onFilter
}: {
  filter: TimelineFilter
  onFilter: (filter: TimelineFilter) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels: Record<TimelineFilter, string> = {
    all: t('components.native-chat.timeline.filterAll', 'All'),
    files: t('components.native-chat.timeline.filterFiles', 'Files'),
    decisions: t('components.native-chat.timeline.filterDecisions', 'Decisions'),
    starred: t('components.native-chat.timeline.filterStarred', 'Starred')
  }
  return (
    <div
      role="group"
      aria-label={t('components.native-chat.timeline.filters', 'Show on the timeline')}
      className="flex flex-wrap gap-1.5 px-0.5 pt-2"
    >
      {TIMELINE_FILTERS.map((name) => {
        const Icon = ICONS[name]
        return (
          <button
            key={name}
            type="button"
            data-timeline-filter={name}
            aria-pressed={filter === name}
            onClick={() => onFilter(name)}
            className="flex h-6.5 items-center gap-1 rounded-full bg-foreground/6 px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-primary aria-pressed:text-primary-foreground motion-reduce:transition-none"
          >
            {Icon ? <Icon className="size-3 opacity-70" /> : null}
            {labels[name]}
          </button>
        )
      })}
    </div>
  )
}
