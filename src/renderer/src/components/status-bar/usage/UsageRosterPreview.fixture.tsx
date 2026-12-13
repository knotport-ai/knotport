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
