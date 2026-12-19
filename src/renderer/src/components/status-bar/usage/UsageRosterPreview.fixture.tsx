import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { normalizeUsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { useAppStore } from '../../../store'
import { ProviderDetailsMenu } from './ProviderDetailsMenu'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageUnitLabel } from './usage-unit-label'
import { UsageRosterPanel } from './UsageRosterPanel'

const NOW = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function win(usedPercent: number, windowMinutes: number, resetsInMs: number): RateLimitWindow {
  return { usedPercent, windowMinutes, resetsAt: NOW + resetsInMs + 5_000, resetDescription: null }
}

function base(provider: ProviderRateLimits['provider']): ProviderRateLimits {
  return { provider, session: null, weekly: null, updatedAt: NOW, error: null, status: 'ok' }
}

// Preview 001's roster: Antigravity's Gemini pool used up, Codex Pro and Claude Ultra healthy.
const PREVIEW_001: ProviderRateLimits[] = [
  {
    ...base('antigravity'),
    weekly: win(100, 10_080, 3 * DAY + 19 * HOUR),
    buckets: [
      { ...win(100, 10_080, 3 * DAY + 19 * HOUR), name: 'Gemini models', group: 'Gemini models' },
      {
        ...win(28, 300, 4 * HOUR + 12 * MIN),
        name: 'Claude/GPT models',
        group: 'Claude/GPT models'
      }
    ]
  },
  {
    ...base('codex'),
    planType: 'pro',
    session: win(4, 300, 2 * HOUR + 41 * MIN),
    weekly: win(15, 10_080, 6 * DAY + 4 * HOUR)
  },
  {
    ...base('claude'),
    planType: 'max_20x',
    session: win(7, 300, 1 * HOUR + 5 * MIN),
    weekly: win(12, 10_080, 6 * DAY + 3 * HOUR),
    fableWeekly: win(39, 10_080, 6 * DAY + 3 * HOUR)
  }
]

const noop = (): void => {}

// Colorful stripes behind the popover, so its frosted glass is visible.
const BUSY_BACKDROP =
  'repeating-linear-gradient(135deg, #2563eb 0 28px, #db2777 28px 56px, #16a34a 56px 84px, #f59e0b 84px 112px)'

function Preview001({
  mode,
  busy = false
}: {
  mode: StatusBarUsageMode
  busy?: boolean
}): React.JSX.Element {
  // Why read the store: the header toggle flips the persisted setting, like the real status bar.
  const display = normalizeUsagePercentageDisplay(useAppStore((s) => s.usagePercentageDisplay))
  return (
    <div
      className="h-[460px] bg-background p-3"
      style={busy ? { background: BUSY_BACKDROP } : undefined}
    >
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          variant="picker"
          className="w-[328px] max-w-[calc(100vw-1rem)]"
        >
          <UsageRosterPanel
            providers={PREVIEW_001}
            display={display}
            statusBarUsageMode={mode}
            onStatusBarUsageModeChange={noop}
            isRefreshing={false}
            onRefresh={noop}
            onOpenProvider={noop}
            onSignIn={noop}
            canSignIn={() => false}
            onManageAccounts={noop}
            onUsageDetails={noop}
            renderRow={(p, row) => (
              <ProviderDetailsMenu
                provider={p}
                asSubmenu
                triggerContent={row}
                ariaLabel="Open usage details"
              />
            )}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function preview001Fixture(mode: StatusBarUsageMode, busy = false) {
  return defineFixture({
    width: 400,
    store: { usagePercentageDisplay: 'remaining', statusBarUsageMode: mode },
    render: () => <Preview001 mode={mode} busy={busy} />
  })
}

export const compact = preview001Fixture('compact')
export const detailed = preview001Fixture('verbose')
export const compactOverContent = preview001Fixture('compact', true)

// Overall-total verification: Antigravity's local Claude/GPT 5h bucket is 100% while weekly pools have headroom.
const LOCAL_FIVE_HOUR_CAPPED_PROVIDERS: ProviderRateLimits[] = [
  {
    ...base('codex'),
    planType: 'pro',
    session: win(18, 300, 1 * HOUR + 45 * MIN),
    weekly: win(100, 10_080, 2 * DAY + 4 * HOUR),
    extraUsage: {
      unit: 'credits',
      enabled: true,
      disabledReason: null,
      resetsAt: null,
      balance: 25,
      unlimited: false
    }
  },
  {
    ...base('antigravity'),
    session: win(100, 300, 4 * HOUR + 11 * MIN),
    weekly: win(36, 10_080, 5 * DAY + 3 * HOUR),
    buckets: [
      {
        ...win(24, 10_080, 5 * DAY + 10 * HOUR),
        id: 'gemini-weekly',
        name: 'Gemini models',
        group: 'Gemini models'
      },
      {
        ...win(36, 10_080, 5 * DAY + 3 * HOUR),
        id: '3p-weekly',
        name: 'Claude/GPT models · Weekly',
        group: 'Claude/GPT models'
      },
      {
        ...win(100, 300, 4 * HOUR + 11 * MIN),
        id: '3p-5h',
        name: 'Claude/GPT models · 5h',
        group: 'Claude/GPT models'
      }
    ]
  },
  {
    ...base('claude'),
    planType: 'max_20x',
    session: win(100, 300, 2 * HOUR + 15 * MIN),
    weekly: win(86, 10_080, 4 * DAY + 13 * HOUR),
    fableWeekly: win(39, 10_080, 4 * DAY + 13 * HOUR)
  }
]

function OverallTotalFixtureView({ mode }: { mode: StatusBarUsageMode }): React.JSX.Element {
  const display = normalizeUsagePercentageDisplay(useAppStore((s) => s.usagePercentageDisplay))
  return (
    <div
      className={
        mode === 'compact'
          ? 'flex h-[356px] flex-col justify-between bg-background p-4'
          : 'flex h-[524px] flex-col justify-between bg-background p-4'
      }
    >
      <div className="flex flex-1 flex-col justify-end">
        <DropdownMenu defaultOpen modal={false}>
          <DropdownMenuTrigger asChild>
            <div
              data-knotport-status-bar=""
              className="flex h-7 items-center gap-3.5 rounded-lg bg-muted/40 px-3 text-[11px]"
            >
              <UsageUnitLabel display={display} />
              {LOCAL_FIVE_HOUR_CAPPED_PROVIDERS.map((p) => (
                <ProviderSegment
                  key={p.provider}
                  p={p}
                  display={display}
                  mode="compact"
                  barMode="compact"
                />
              ))}
            </div>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            sideOffset={8}
            variant="picker"
            surface="status"
            className="w-[352px] max-w-[calc(100vw-1rem)]"
          >
            <UsageRosterPanel
              providers={LOCAL_FIVE_HOUR_CAPPED_PROVIDERS}
              display={display}
              statusBarUsageMode={mode}
              onStatusBarUsageModeChange={noop}
              isRefreshing={false}
              onRefresh={noop}
              onOpenProvider={noop}
              onSignIn={noop}
              canSignIn={() => false}
              onManageAccounts={noop}
              onUsageDetails={noop}
              renderRow={(p, row) => (
                <ProviderDetailsMenu
                  provider={p}
                  asSubmenu
                  triggerContent={row}
                  ariaLabel="Open usage details"
                />
              )}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

export const overallTotalCompact = defineFixture({
  width: 400,
  store: { usagePercentageDisplay: 'used', statusBarUsageMode: 'compact' },
  render: () => <OverallTotalFixtureView mode="compact" />
})

export const overallTotalDetailed = defineFixture({
  width: 400,
  store: { usagePercentageDisplay: 'used', statusBarUsageMode: 'verbose' },
  render: () => <OverallTotalFixtureView mode="verbose" />
})
