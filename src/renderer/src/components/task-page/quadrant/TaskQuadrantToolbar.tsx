import { useTranslate } from '@/i18n/use-translate'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function TaskQuadrantToolbar({
  total,
  preview,
  offline,
  loading,
  current,
  pages,
  setPage,
  more,
  after,
  conflicts,
  onToggleAfter,
  onToggleConflicts
}: {
  total: number
  preview: boolean
  offline: boolean
  loading: boolean
  current: number
  pages: number
  setPage: (page: number) => void
  more: ReactNode
  after: boolean
  conflicts: boolean
  onToggleAfter: () => void
  onToggleConflicts: () => void
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/60 px-(--rail-page-gutter) py-1.5 text-2xs text-muted-foreground">
      <span className="font-medium text-foreground">
        {t('taskQuadrant.open', '{{total}} open', { total })}
      </span>
      <span>
        {preview
          ? t('taskQuadrant.simulated', 'Simulated schedule')
          : offline
            ? t('taskQuadrant.unavailable', 'Schedule unavailable')
            : loading
              ? t('taskQuadrant.connecting', 'Connecting…')
              : t('taskQuadrant.liveSchedule', 'Live schedule')}
      </span>
      <span className="hidden @min-[1150px]:inline">
        {t('taskQuadrant.drag', 'Drag to reschedule')}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            aria-label={t('taskQuadrant.previous', 'Previous tasks')}
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft />
          </Button>
          {current + 1} / {pages}
          <Button
            size="xs"
            variant="ghost"
            aria-label={t('taskQuadrant.next', 'Next tasks')}
            disabled={current === pages - 1}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
      {more}
      <div className="ml-auto flex items-center gap-1">
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={after}
          className="aria-pressed:bg-muted"
          onClick={onToggleAfter}
        >
          <span className="w-5 border-t-2 border-slate-500/65 dark:border-slate-400/65" />
          {t('taskQuadrant.dependencies', 'Dependencies')}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={conflicts}
          className="aria-pressed:bg-muted"
          onClick={onToggleConflicts}
        >
          <span className="w-5 border-t-2 border-dashed border-amber-700/65 dark:border-amber-300/60" />
          {t('taskQuadrant.conflicts', 'Conflicts')}
        </Button>
      </div>
    </div>
  )
}
