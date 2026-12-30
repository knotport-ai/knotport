import React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  getAutomationRunListedAt,
  type AutomationRun
} from '../../../../../shared/automations/history/automation-run'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ContentCard } from '@/components/ui/content-card'
import { formatAutomationDateTime, getAutomationRunStatusLabel } from '../automation-page-parts'
import { AutomationOwnerConflictNotice } from '../hosts/AutomationOwnerConflictNotice'
import type { AutomationActionNotice } from '../hosts/automation-row-action-dispatch'
import type { AutomationHostRecoveryAction } from '../hosts/automation-host-status-descriptors'
import { formatAutomationRunLabel } from '../runs/automation-run-identity-label'
import { AutomationRunStatusDot } from '../runs/AutomationRunStatusDot'
import { LIST_TABLE_ROW_HIGHLIGHT_CLASS } from '@/lib/list-interaction/list-table-layout'

const RECENT_RUN_LIMIT = 8

/** The newest runs, or a window around `currentRunId` once it falls past them. */
function visibleRuns(
  runs: readonly AutomationRun[],
  limit: number,
  currentRunId: string | null
): readonly AutomationRun[] {
  const index = currentRunId ? runs.findIndex((run) => run.id === currentRunId) : -1
  if (index < limit) {
    return runs.slice(0, limit)
  }
  const start = Math.min(index - Math.floor(limit / 2), Math.max(0, runs.length - limit))
  return runs.slice(start, start + limit)
}

/** Recent runs in the right-hand column of the detail and run pages; each opens its run page. */
export function AutomationRecentRunsRail({
  runs,
  notice,
  onRecoverHistory,
  onOpenRun,
  onShowAllRuns,
  title,
  currentRunId = null,
  limit = RECENT_RUN_LIMIT,
  className
}: {
  /** Newest first. */
  runs: readonly AutomationRun[]
  /** Set when the history read failed; the runs are unknown, not zero. */
  notice: AutomationActionNotice | null
  onRecoverHistory: (action: AutomationHostRecoveryAction) => void
  onOpenRun: (run: AutomationRun) => void
  onShowAllRuns: () => void
  title?: string
  /** The run page's run: highlighted, and kept in view. */
  currentRunId?: string | null
  limit?: number
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const recent = visibleRuns(runs, limit, currentRunId)
  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      <ContentCard
        label={title ?? t('auto.components.automations.recentRuns.title', 'Recent runs')}
        actions={
          notice ? null : (
            <span className="text-[11px] tabular-nums text-muted-foreground">{runs.length}</span>
          )
        }
        flush
      >
        {notice ? (
          <div className="grid gap-2 px-3 py-2.5" data-testid="automation-run-history-failure">
            <p className="text-xs text-foreground">
              {t(
                'auto.components.automations.AutomationRunHistory.historyUnavailable',
                'Run history is unavailable from this host. This does not mean the automation failed or has no runs.'
              )}
            </p>
            <AutomationOwnerConflictNotice notice={notice} onRecover={onRecoverHistory} />
          </div>
        ) : recent.length === 0 ? (
          <p className="flex h-7 items-center px-3 text-xs text-muted-foreground">
            {t('auto.components.automations.AutomationRunHistory.402651bfb6', 'No runs yet.')}
          </p>
        ) : (
          <>
            <ul className="pt-[3px]">
              {recent.map((run) => {
                const showStatus = run.status !== 'completed'
                const current = run.id === currentRunId
                return (
                  <li key={run.id} className="h-7 border-b border-border/50 last:border-b-0">
                    <button
                      type="button"
                      data-automation-run-id={run.id}
                      data-current={current ? 'true' : undefined}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => onOpenRun(run)}
                      className={cn(
                        'flex h-full w-full min-w-0 items-center gap-2 px-3 text-left text-sm transition-colors [--list-table-gutter:0.75rem] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50',
                        LIST_TABLE_ROW_HIGHLIGHT_CLASS,
                        current && 'before:bg-accent'
                      )}
                    >
                      <AutomationRunStatusDot status={run.status} />
                      <span className={cn('min-w-0 flex-1 truncate', current && 'font-medium')}>
                        {formatAutomationRunLabel(run, t, intlLocale)}
                        {showStatus ? (
                          <span
                            className={cn(
                              'ml-1.5 font-normal',
                              run.status === 'dispatch_failed'
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                            )}
                          >
                            {getAutomationRunStatusLabel(run.status, t)}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                        {formatAutomationDateTime(getAutomationRunListedAt(run), t, intlLocale)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <button
              type="button"
              data-automation-all-runs=""
              onClick={onShowAllRuns}
              className="mb-[3px] flex h-7 w-full items-center gap-1 border-t border-border/50 px-3 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
            >
              {t('auto.components.automations.recentRuns.allRuns', 'All {{count}} runs', {
                count: runs.length,
                defaultValue_one: 'All {{count}} run'
              })}
              <ChevronRight aria-hidden="true" className="size-3" />
            </button>
          </>
        )}
      </ContentCard>
      {/* Why: the card ends at its runs; this tail keeps the column's bottom edge on the other
          column's (main.css hides it without room for two rows). */}
      <div
        aria-hidden="true"
        data-automation-column-tail=""
        className="min-h-0 flex-1 @max-4xl:hidden"
      >
        <div className="mt-3 h-[calc(100%-0.75rem)] rounded-lg bg-surface-inner" />
      </div>
    </div>
  )
}
