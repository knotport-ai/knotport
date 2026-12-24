import React from 'react'
import { AlertTriangle, GitBranch, X } from 'lucide-react'
import { getTabRootStateClasses } from '@/components/tab-bar/strip/drop-indicator'
import { TAB_CONTAINER_WIDTH_CLASSES } from '@/components/tab-bar/strip/tab-width-rules'
import { useTranslate } from '@/i18n/use-translate'
import { useCollapsedSidebarHeaderWidth } from '@/app-shell/chrome/collapsed-sidebar-header-width'
import { trackFirstTabCardJoin } from '@/components/tab-bar/strip/first-tab-card-join'

/** Match real tab chrome for same-frame creation handoff; name/cancel live here, status in the body. */
export default function WorktreeCreationTabStrip({
  title,
  isError,
  reserveCollapsedSidebarHeaderSpace,
  onCancel
}: {
  title: string
  isError: boolean
  reserveCollapsedSidebarHeaderSpace: boolean
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const collapsedHeaderWidth = useCollapsedSidebarHeaderWidth()
  return (
    <div
      data-tab-strip-band="glass"
      className="flex h-(--app-header-height) shrink-0 items-stretch"
    >
      {reserveCollapsedSidebarHeaderSpace ? (
        // Reserve the real tab strip’s measured width; no app-region, so the floating header's drag area survives.
        <div className="shrink-0" style={{ width: collapsedHeaderWidth }} />
      ) : null}
      <div
        ref={trackFirstTabCardJoin}
        data-tab-strip-row=""
        data-tab-strip-flush={reserveCollapsedSidebarHeaderSpace ? undefined : ''}
        className="flex min-w-0 flex-1"
      >
        <div className="terminal-tab-strip flex min-w-0 pr-tab-strip-shoulder pl-tab-strip-inset">
          <div
            data-tab-strip-slot=""
            data-active-tab-slot=""
            className={`flex h-full items-center ${TAB_CONTAINER_WIDTH_CLASSES}`}
          >
            <div
              className={`flex h-pill w-full items-center gap-1.5 px-2 text-xs ${getTabRootStateClasses(true)}`}
            >
              {isError ? (
                <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
              ) : (
                // Keep the tab glyph static; the body owns the single loading spinner.
                <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate font-medium text-foreground">{title}</span>
              <button
                type="button"
                title={t(
                  'auto.components.worktree.creation.WorktreeCreationPanel.532aea14ce',
                  'Cancel'
                )}
                aria-label={t(
                  'auto.components.worktree.creation.WorktreeCreationPanel.a3346fc6ed',
                  'Cancel worktree creation'
                )}
                onClick={onCancel}
                className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
