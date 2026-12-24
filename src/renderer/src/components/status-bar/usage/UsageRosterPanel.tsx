import { usageLimitTitle, limitDeadlines } from './usage-limit-status'
import { GaugeMaxIcon } from '@/components/icons/GaugeMaxIcon'
import React from 'react'
import { RefreshCw } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import { useTranslate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { ProviderIcon } from './provider-usage-panel'
import {
  getProviderDisplayName,
  hasUsageData
} from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { formatPlanLabel } from './usage-roster-formatting'
import { getUsageRosterRowState, type UsageRosterRowState } from './usage-roster-row-state'
import { providerPrimaryMaxUsed, usedSections } from './usage-headline-sections'
import { renderUsageRosterCompactContext, UsageRosterRowSummary } from './UsageRosterRowSummary'
import { UsageNoteInfo } from './UsageNoteInfo'
import { USAGE_ROSTER_GRID, USAGE_ROSTER_NAME_INDENT } from './usage-roster-layout'
import {
  STATUS_POPOVER_META_TEXT,
  STATUS_POPOVER_ROW_TEXT,
  StatusPopoverHeader,
  StatusPopoverSection
} from '../popover/status-popover-parts'

type ProviderId = ProviderRateLimits['provider']

export function UsageRow({
  p,
  display,
  state,
  showSignInAction,
  now,
  noteId
}: {
  p: ProviderRateLimits
  display: UsagePercentageDisplay
  noteId?: string
  state: UsageRosterRowState
  showSignInAction: boolean
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const hasUsage = usedSections(p, t).length > 0 || Boolean(p.prepaidBalance)
  const name = getProviderDisplayName(p.provider)
  const limit = usageLimitTitle(p, now, t)
  const plan = formatPlanLabel(p.planType, p.provider)
  const compactContext = hasUsage ? renderUsageRosterCompactContext(p, display, t) : null
  const showPoolBelowName = p.provider === 'antigravity' && compactContext !== null
  const inlineContext = showPoolBelowName ? null : compactContext

  const identity = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-foreground/[0.06] [&_svg]:size-3.5">
        <ProviderIcon provider={p.provider} size={14} />
      </span>
      <span className={cn('shrink-0 font-medium text-foreground', STATUS_POPOVER_ROW_TEXT)}>
        {name}
      </span>
      {limit ? (
        <span title={limit} className="text-status-warning-text">
          <GaugeMaxIcon className="size-3" />
          <span className="sr-only">{limit}</span>
        </span>
      ) : null}
      {plan || inlineContext ? (
        <span className={cn('min-w-0 truncate text-muted-foreground', STATUS_POPOVER_META_TEXT)}>
          {plan}
          {plan && inlineContext ? <span aria-hidden> · </span> : null}
          {inlineContext}
        </span>
      ) : null}
    </span>
  )

  return (
    <div
      data-usage-row={p.provider}
      className={cn('flex min-w-0 flex-1 flex-col gap-0.5', state.detail && 'py-2')}
    >
      {!hasUsage ? (
        <div className="flex min-h-4 items-center gap-2">
          {identity}
          {/* Why truncate: the popover keeps its width; the full message is in the tooltip and for screen readers. */}
          <span
            title={state.statusTitle ?? state.statusLabel ?? undefined}
            className={cn(
              'ms-auto min-w-0 truncate text-end text-muted-foreground',
              STATUS_POPOVER_META_TEXT
            )}
          >
            {state.statusTitle ? (
              <>
                <span aria-hidden>{state.statusLabel}</span>
                <span className="sr-only">{state.statusTitle}</span>
              </>
            ) : (
              state.statusLabel
            )}
          </span>
          {state.note ? (
            <>
              <UsageNoteInfo note={state.note} />
              <span id={noteId} hidden>
                {state.note}
              </span>
            </>
          ) : null}
          {showSignInAction ? (
            <span className="shrink-0 rounded-[5px] bg-foreground/[0.08] px-2 text-2xs leading-5 font-medium text-foreground">
              {t('auto.components.status.bar.StatusBar.c35af53b73', 'Sign in')}
            </span>
          ) : null}
        </div>
      ) : (
        <div className={cn(USAGE_ROSTER_GRID, 'min-h-4')}>
          {showPoolBelowName ? (
            <span className="min-w-0 py-0.5">
              {identity}
              <span
                className={cn(
                  'block truncate text-muted-foreground',
                  USAGE_ROSTER_NAME_INDENT,
                  STATUS_POPOVER_META_TEXT
                )}
              >
                {compactContext}
              </span>
            </span>
          ) : (
            identity
          )}
          <UsageRosterRowSummary p={p} display={display} now={now} />
        </div>
      )}
      {state.detail ? (
        <span
          className={cn(
            'break-words text-muted-foreground',
            USAGE_ROSTER_NAME_INDENT,
            STATUS_POPOVER_META_TEXT
          )}
        >
          {state.detail}
        </span>
      ) : null}
    </div>
  )
}

/** Keeps a chevron-less row's columns aligned with the submenu rows above and below it. */
function RosterChevronSpace(): React.JSX.Element {
  return <span aria-hidden className="w-3.5 shrink-0" />
}

/** Render one usage row per provider; hosts can wrap rows with account controls or detail menus. */
export function UsageRosterPanel({
  providers,
  display,
  isRefreshing,
  onRefresh,
  onOpenProvider,
  onSignIn,
  canSignIn,
  actionsAvailable = true,
  empty = null,
  renderRow
}: {
  providers: ProviderRateLimits[]
  display: UsagePercentageDisplay
  isRefreshing: boolean
  onRefresh: () => void
  onOpenProvider: (provider: ProviderId) => void
  onSignIn: (provider: ProviderId) => void
  canSignIn: (provider: ProviderId) => boolean
  actionsAvailable?: boolean
  /** Shown instead of rows when no agent reports usage. */
  empty?: React.ReactNode
  // Return null to use the default row instead of a host-supplied detail/account wrapper.
  renderRow?: (p: ProviderRateLimits, row: React.ReactNode) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const panelId = React.useId()
  // Why: one boundary-scheduled clock keeps every open row current without per-provider timers.
  const now = useResetCountdownClock(
    providers.flatMap((provider) => [...limitDeadlines(provider), provider.fableWeekly?.resetsAt])
  )
  // Why primary-only: a spent Fable/MCP window must not push a healthy provider to the top.
  const maxUsedByProvider = new Map(
    providers.map((provider) => [provider, providerPrimaryMaxUsed(provider, t)])
  )
  const sorted = [...providers].sort(
    (a, b) => (maxUsedByProvider.get(b) ?? -1) - (maxUsedByProvider.get(a) ?? -1)
  )
  const refreshLabel = t('auto.components.status.bar.StatusBar.3325d996cb', 'Refresh rate limits')

  return (
    <div className="@container w-full text-xs">
      <StatusPopoverHeader title={t('auto.components.status.bar.UsageRosterPanel.title', 'Usage')}>
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault()
            onRefresh()
          }}
          disabled={!actionsAvailable}
          variant="status-icon"
          aria-label={refreshLabel}
          title={refreshLabel}
        >
          <RefreshCw className={cn('size-3 text-current', isRefreshing && 'animate-spin')} />
        </DropdownMenuItem>
      </StatusPopoverHeader>
      <StatusPopoverSection>
        {sorted.length === 0 ? empty : null}
        {sorted.map((p) => {
          const hasAnyWindow = hasUsageData(p)
          const state = getUsageRosterRowState(p, hasAnyWindow, t)
          const showSignInAction =
            actionsAvailable && state.kind === 'sign-in' && canSignIn(p.provider)
          const noteId = state.note ? `${panelId}-note-${p.provider}` : undefined
          const rowNode = (
            <UsageRow
              noteId={noteId}
              p={p}
              display={display}
              state={state}
              showSignInAction={showSignInAction}
              now={now}
            />
          )
          if (showSignInAction) {
            return (
              <DropdownMenuItem
                key={p.provider}
                onSelect={() => onSignIn(p.provider)}
                variant="status-roster"
                className="w-full"
              >
                {rowNode}
                <RosterChevronSpace />
              </DropdownMenuItem>
            )
          }
          const custom = actionsAvailable ? renderRow?.(p, rowNode) : null
          if (custom) {
            return <React.Fragment key={p.provider}>{custom}</React.Fragment>
          }
          return (
            <DropdownMenuItem
              key={p.provider}
              aria-describedby={noteId}
              disabled={!actionsAvailable}
              onSelect={() => onOpenProvider(p.provider)}
              variant="status-roster"
              className="w-full"
            >
              {rowNode}
              <RosterChevronSpace />
            </DropdownMenuItem>
          )
        })}
      </StatusPopoverSection>
    </div>
  )
}
