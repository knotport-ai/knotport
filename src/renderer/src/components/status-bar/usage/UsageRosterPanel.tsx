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
import { createPoolGroupLabelIndex } from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import { formatPlanLabel } from './usage-roster-formatting'
import { getUsageRosterRowState, type UsageRosterRowState } from './usage-roster-row-state'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { providerPrimaryMaxUsed, shortUsageLabel, usedSections } from './usage-headline-sections'
import { formatScopedUsageTitle } from './usage-percentage-label'
import { UsageDisplayToggle } from './usage-meter'
import { DetailMetric } from './usage-roster-metrics'
import { PrepaidBalanceRosterSummary } from './PrepaidBalanceDetails'
import { renderUsageRosterCompactContext, UsageRosterRowSummary } from './UsageRosterRowSummary'
import { UsageNoteInfo } from './UsageNoteInfo'
import { USAGE_ROSTER_GRID, USAGE_ROSTER_NAME_INDENT } from './usage-roster-layout'
import {
  STATUS_POPOVER_META_TEXT,
  STATUS_POPOVER_ROW_TEXT,
  StatusPopoverHeader,
  StatusPopoverMenuAction,
  StatusPopoverSection,
  StatusPopoverSegmented,
  StatusPopoverSeparator
} from '../popover/status-popover-parts'

type ProviderId = ProviderRateLimits['provider']

export function UsageRow({
  p,
  display,
  state,
  showSignInAction,
  now,
  mode = 'verbose',
  noteId
}: {
  p: ProviderRateLimits
  display: UsagePercentageDisplay
  noteId?: string
  state: UsageRosterRowState
  showSignInAction: boolean
  now: number
  mode?: StatusBarUsageMode
}): React.JSX.Element {
  const t = useTranslate()
  const sections = usedSections(p, t)
  const hasUsage = sections.length > 0 || Boolean(p.prepaidBalance)
  const name = getProviderDisplayName(p.provider)
  const limit = usageLimitTitle(p, now, t)
  const plan = formatPlanLabel(p.planType, p.provider)
  // Why: Detailed lists every window below, so the name line carries no summary of its own.
  const showDetails = hasUsage && mode === 'verbose'
  const poolContext = showDetails
    ? {
        poolLabels: createPoolGroupLabelIndex(p.buckets ?? []),
        bucketNames: p.buckets?.length ? new Set(p.buckets.map((bucket) => bucket.name)) : undefined
      }
    : undefined
  const compactContext =
    hasUsage && !showDetails ? renderUsageRosterCompactContext(p, display, t) : null
  const showPoolBelowName = p.provider === 'antigravity' && compactContext !== null
  const inlineContext = showPoolBelowName ? null : compactContext

  const identity = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-[5px] bg-foreground/[0.06] [&_svg]:size-3">
        <ProviderIcon provider={p.provider} size={12} />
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
      data-usage-mode={mode}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-0.5',
        (state.detail || showDetails) && 'py-2'
      )}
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
      ) : showDetails ? (
        <div className="flex min-h-4 items-center">{identity}</div>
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
      {showDetails && sections.length > 0 ? (
        <div className="flex flex-col pt-0.5">
          {sections.map((section) => {
            const label = shortUsageLabel(p, section, false, t, poolContext)
            return (
              <DetailMetric
                key={section.label}
                section={section}
                label={label}
                display={display}
                now={now}
                title={formatScopedUsageTitle(p, { ...section, label }, display, t)}
              />
            )
          })}
        </div>
      ) : showDetails && p.prepaidBalance ? (
        <PrepaidBalanceRosterSummary balance={p.prepaidBalance} />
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
  statusBarUsageMode,
  onStatusBarUsageModeChange,
  isRefreshing,
  onRefresh,
  onOpenProvider,
  onSignIn,
  canSignIn,
  onManageAccounts,
  onUsageDetails,
  actionsAvailable = true,
  renderRow
}: {
  providers: ProviderRateLimits[]
  display: UsagePercentageDisplay
  statusBarUsageMode: StatusBarUsageMode
  onStatusBarUsageModeChange: (mode: StatusBarUsageMode) => void
  isRefreshing: boolean
  onRefresh: () => void
  onOpenProvider: (provider: ProviderId) => void
  onSignIn: (provider: ProviderId) => void
  canSignIn: (provider: ProviderId) => boolean
  onManageAccounts: () => void
  actionsAvailable?: boolean
  onUsageDetails: () => void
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
        {/* Keep the density picker in the popover so both usage modes are discoverable. */}
        <StatusPopoverSegmented<StatusBarUsageMode>
          inMenu
          value={statusBarUsageMode}
          onChange={onStatusBarUsageModeChange}
          ariaLabel={t(
            'auto.components.status.bar.UsageRosterPanel.footerDetailAria',
            'Usage footer detail'
          )}
          options={[
            {
              value: 'compact',
              label: t('auto.components.status.bar.UsageRosterPanel.compact', 'Compact'),
              tooltip: t(
                'auto.components.status.bar.UsageRosterPanel.compactTooltip',
                'Condensed usage: one summary per provider'
              )
            },
            {
              value: 'verbose',
              label: t('auto.components.status.bar.UsageRosterPanel.detailed', 'Detailed'),
              tooltip: t(
                'auto.components.status.bar.UsageRosterPanel.detailedTooltip',
                'Full usage with bars, labels, and percentages'
              )
            }
          ]}
        />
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
        {/* Column header: names what the cells count; its % label flips Used/Left. */}
        <div className="flex h-6 items-center gap-2 px-2.5">
          <div className={cn(USAGE_ROSTER_GRID, 'min-w-0 flex-1 text-2xs text-muted-foreground')}>
            <span className="truncate">
              {t('auto.components.status.bar.UsageRosterPanel.agentColumn', 'Agent')}
            </span>
            <span className="truncate text-end">
              {t('auto.components.status.bar.UsageRosterPanel.resetsInColumn', 'Resets in')}
            </span>
            <span className="col-span-2 -me-1 flex justify-end">
              <UsageDisplayToggle asMenuItem />
            </span>
          </div>
          {/* Same width as the rows' trailing chevron, so the columns line up. */}
          <RosterChevronSpace />
        </div>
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
              mode={statusBarUsageMode}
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
      <StatusPopoverSeparator />
      <StatusPopoverSection>
        <StatusPopoverMenuAction disabled={!actionsAvailable} onSelect={onUsageDetails}>
          {t('auto.components.status.bar.UsageRosterPanel.usageDetails', 'Usage details & history')}
        </StatusPopoverMenuAction>
        <StatusPopoverMenuAction disabled={!actionsAvailable} onSelect={onManageAccounts}>
          {t('auto.components.status.bar.StatusBar.75ded02687', 'Manage Accounts…')}
        </StatusPopoverMenuAction>
      </StatusPopoverSection>
    </div>
  )
}
