// Compact inline multi-suggestion controls: < 1 / N >, Show all N / Show one, and Dismiss all.
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function PrivateCopilotMultiControls({
  focusedIndex,
  totalCount,
  expanded,
  dismissingAll,
  onPrev,
  onNext,
  onToggleExpanded,
  onDismissAll
}: {
  focusedIndex: number
  totalCount: number
  expanded: boolean
  dismissingAll: boolean
  onPrev: () => void
  onNext: () => void
  onToggleExpanded: () => void
  onDismissAll: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      data-private-copilot-multi-controls=""
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border/35 py-1"
    >
      {expanded ? (
        <span
          data-private-copilot-counter=""
          className="text-2xs tabular-nums text-muted-foreground"
        >
          {t('privateCopilot.showingAllCount', 'Showing all {{count}} suggestions', {
            count: totalCount
          })}
        </span>
      ) : (
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            disabled={dismissingAll}
            aria-label={t('privateCopilot.previousSuggestion', 'Previous suggestion')}
            data-private-copilot-prev=""
            onClick={onPrev}
          >
            <ChevronLeft className="size-3.5" aria-hidden />
          </Button>
          <span
            data-private-copilot-counter=""
            className="px-1 text-2xs tabular-nums text-muted-foreground"
          >
            {focusedIndex + 1} / {totalCount}
          </span>
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            disabled={dismissingAll}
            aria-label={t('privateCopilot.nextSuggestion', 'Next suggestion')}
            data-private-copilot-next=""
            onClick={onNext}
          >
            <ChevronRight className="size-3.5" aria-hidden />
          </Button>
        </div>
      )}

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost-muted"
          size="xs-compact"
          disabled={dismissingAll}
          data-private-copilot-toggle-all=""
          onClick={onToggleExpanded}
        >
          {expanded
            ? t('privateCopilot.showOne', 'Show one')
            : t('privateCopilot.showAll', 'Show all {{count}}', { count: totalCount })}
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs-compact"
          busy={dismissingAll}
          busyShows="spinner"
          busyLabel={t('privateCopilot.dismissingAll', 'Dismissing…')}
          data-private-copilot-dismiss-all=""
          onClick={onDismissAll}
        >
          {t('privateCopilot.dismissAll', 'Dismiss all')}
        </Button>
      </div>
    </div>
  )
}
