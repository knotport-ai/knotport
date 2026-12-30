import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { TriangleAlert } from 'lucide-react'
import React, { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useAppStore } from '../../../store/index'
import { summarizeCodexRestartStatus } from '../accounts/codex-restart-status-summary'
import { useTranslate } from '@/i18n/use-translate'

export function CodexRestartStatusPrompt(): React.JSX.Element | null {
  const t = useTranslate()
  const tabsByWorktree = useAppStore((s) => s.tabsByWorktree)
  const ptyIdsByTabId = useAppStore((s) => s.ptyIdsByTabId)
  const codexRestartNoticeByPtyId = useAppStore((s) => s.codexRestartNoticeByPtyId)
  const queuePaneAccountRestarts = useAppStore((s) => s.queuePaneAccountRestarts)

  const staleCodexStatus = useMemo(
    () =>
      summarizeCodexRestartStatus({
        tabsByWorktree,
        ptyIdsByTabId,
        codexRestartNoticeByPtyId
      }),
    [codexRestartNoticeByPtyId, ptyIdsByTabId, tabsByWorktree]
  )

  if (staleCodexStatus.staleTabCount === 0) {
    return null
  }

  return (
    <div className="mb-2 flex items-center gap-2 rounded-lg bg-status-warning-background px-2 py-1.5">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-status-warning-text" />
      <div className="min-w-0 flex-1 text-xs font-medium text-status-warning-text">
        {/* Why: notices are per-PTY-session but restart is per-pane; show both counts so split panes don't look wrong. */}
        {t(
          'auto.components.status.bar.StatusBar.staleCodexSessions',
          '{{count}} Codex sessions are still on the old account.',
          {
            count: staleCodexStatus.staleSessionCount,
            defaultValue_one: '{{count}} Codex session is still on the old account.'
          }
        )}
        {staleCodexStatus.staleWorktreeCount > 1 ? (
          <span className="mt-0.5 block text-2xs font-normal text-muted-foreground">
            {t(
              'auto.components.status.bar.StatusBar.59c6e7b4e0',
              'Visible sessions restart now. Others restart when their worktree becomes active.'
            )}
          </span>
        ) : null}
      </div>
      <DropdownMenuItem
        asChild
        onSelect={(event) => {
          event.preventDefault()
          queuePaneAccountRestarts(staleCodexStatus.stalePtyIds, 'codex')
        }}
      >
        <Button type="button" variant="secondary" size="xs" className="shrink-0">
          {staleCodexStatus.staleSessionCount === 1
            ? t('auto.components.status.bar.StatusBar.6cd6650b4c', 'Restart Session')
            : t('auto.components.status.bar.StatusBar.cd9d7b40ff', 'Restart {{value0}} Sessions', {
                value0: staleCodexStatus.staleSessionCount
              })}
        </Button>
      </DropdownMenuItem>
    </div>
  )
}

export function AccountRuntimeToggle<TGroup extends { key: string; label: string }>({
  groups,
  value,
  onChange,
  ariaLabel
}: {
  groups: TGroup[]
  value: string
  onChange: (group: TGroup) => void
  ariaLabel: string
}): React.JSX.Element | null {
  if (groups.length <= 1) {
    return null
  }

  return (
    <div className="px-2 py-2">
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className="inline-flex w-full items-center rounded-lg bg-settings-control p-0.5"
      >
        {groups.map((group) => {
          const active = group.key === value
          return (
            <button
              key={group.key}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(group)}
              className={`min-w-0 flex-1 rounded-sm px-2 py-1 text-center text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${
                active
                  ? 'bg-settings-segment-active font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <WeightStableLabel weight={500} truncate className="max-w-full">
                {group.label}
              </WeightStableLabel>
            </button>
          )
        })}
      </div>
    </div>
  )
}
