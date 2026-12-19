// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../ui/dropdown-menu'
import { TooltipProvider } from '../../ui/tooltip'
import { AccountUsageGauge } from '../accounts/AccountUsageGauge'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageRosterPanel } from './UsageRosterPanel'

afterEach(cleanup)

const NOW = Date.now()
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function win(usedPercent: number, windowMinutes: number, resetsInMs: number): RateLimitWindow {
  return {
    usedPercent,
    windowMinutes,
    resetsAt: NOW + resetsInMs + 5_000,
    resetDescription: null
  }
}

function bucket(
  name: string,
  group: string,
  usedPercent: number,
  windowMinutes: number,
  resetsInMs: number,
  id?: string
): RateLimitBucket {
  return { ...win(usedPercent, windowMinutes, resetsInMs), name, group, ...(id ? { id } : {}) }
}

const ANTIGRAVITY_LOCAL_5H_CAPPED: ProviderRateLimits = {
  provider: 'antigravity',
  status: 'ok',
  updatedAt: NOW,
  error: null,
  // Mirrors parseAntigravityUsageEnvelope: session rollup is 100% because 3p-5h hit 100%.
  session: win(100, 300, 4 * HOUR + 11 * MIN),
  weekly: win(36, 10_080, 5 * DAY + 3 * HOUR),
  buckets: [
    bucket('Gemini models', 'Gemini models', 24, 10_080, 5 * DAY + 10 * HOUR, 'gemini-weekly'),
    bucket(
      'Claude/GPT models · Weekly',
      'Claude/GPT models',
      36,
      10_080,
      5 * DAY + 3 * HOUR,
      '3p-weekly'
    ),
    bucket('Claude/GPT models · 5h', 'Claude/GPT models', 100, 300, 4 * HOUR + 11 * MIN, '3p-5h')
  ]
}

const CODEX_5H_CAPPED: ProviderRateLimits = {
  provider: 'codex',
  planType: 'pro',
  status: 'ok',
  updatedAt: NOW,
  error: null,
  session: win(100, 300, 1 * HOUR + 45 * MIN),
  weekly: win(42, 10_080, 2 * DAY + 4 * HOUR)
}

const CLAUDE_5H_CAPPED: ProviderRateLimits = {
  provider: 'claude',
  planType: 'max_20x',
  status: 'ok',
  updatedAt: NOW,
  error: null,
  session: win(100, 300, 2 * HOUR + 15 * MIN),
  weekly: win(86, 10_080, 4 * DAY + 13 * HOUR),
  fableWeekly: win(50, 10_080, 4 * DAY + 13 * HOUR)
}

function renderRoster(providers: ProviderRateLimits[], mode: 'compact' | 'verbose') {
  return render(
    <TooltipProvider>
      <DropdownMenu open>
        <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
        <DropdownMenuContent>
          <UsageRosterPanel
            providers={providers}
            display="used"
            statusBarUsageMode={mode}
            isRefreshing={false}
            onStatusBarUsageModeChange={() => {}}
            onRefresh={() => {}}
            onOpenProvider={() => {}}
            onSignIn={() => {}}
            canSignIn={() => false}
            onManageAccounts={() => {}}
            onUsageDetails={() => {}}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  )
}

describe('Usage Compact, Detailed, Bottom Status Bar, and Account Gauge overall total consistency', () => {
  it('shows overall totals in Usage Compact without local 5h sub-window hijacking across Antigravity, Claude, and Codex', () => {
    renderRoster([ANTIGRAVITY_LOCAL_5H_CAPPED, CODEX_5H_CAPPED, CLAUDE_5H_CAPPED], 'compact')

    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-usage-mode="compact"]'))
    expect(rows).toHaveLength(3)

    // Sorted by overall total descending: Claude (86%) -> Codex (42%) -> Antigravity (30%).
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Claude'),
      expect.stringContaining('Codex'),
      expect.stringContaining('Antigravity')
    ])

    const [claudeRow, codexRow, agyRow] = rows

    // Antigravity: overall 30% + 5d 3h, NO 100%, NO 4h 11m, NO Claude/GPT pool label, NO limit icon.
    expect(agyRow.textContent).toContain('30%')
    expect(agyRow.textContent).toContain('5d 3h')
    expect(agyRow.textContent).not.toContain('100%')
    expect(agyRow.textContent).not.toContain('4h 11m')
    expect(agyRow.textContent).not.toContain('Claude/GPT')
    expect(agyRow.textContent).not.toContain('Clau')
    expect(within(agyRow).queryByText(/hit its usage limit|at limit/i)).toBeNull()

    // Claude: overall weekly 86% + 4d 13h, NOT 5h 100% / 2h 15m.
    expect(claudeRow.textContent).toContain('Ultra')
    expect(claudeRow.textContent).toContain('86%')
    expect(claudeRow.textContent).toContain('4d 13h')
    expect(claudeRow.textContent).not.toContain('100%')
    expect(claudeRow.textContent).not.toContain('2h 15m')

    // Codex: overall weekly 42% + 2d 4h, NOT 5h 100% / 1h 45m.
    expect(codexRow.textContent).toContain('Pro')
    expect(codexRow.textContent).toContain('42%')
    expect(codexRow.textContent).toContain('2d 4h')
    expect(codexRow.textContent).not.toContain('100%')
    expect(codexRow.textContent).not.toContain('1h 45m')
  })

  it('keeps all granular 5h and per-model buckets visible in Usage Detailed', () => {
    renderRoster([ANTIGRAVITY_LOCAL_5H_CAPPED, CODEX_5H_CAPPED, CLAUDE_5H_CAPPED], 'verbose')

    const agyRow = Array.from(
      document.querySelectorAll<HTMLElement>('[data-usage-mode="verbose"]')
    ).find((row) => row.textContent?.includes('Antigravity'))
    expect(agyRow).toBeTruthy()
    expect(agyRow!.textContent).toContain('Gemini wk')
    expect(agyRow!.textContent).toContain('24%')
    expect(agyRow!.textContent).toContain('Claude/GPT wk')
    expect(agyRow!.textContent).toContain('36%')
    expect(agyRow!.textContent).toContain('Claude/GPT 5h')
    expect(agyRow!.textContent).toContain('4h 11m')
    expect(agyRow!.textContent).toContain('100%')

    const claudeRow = Array.from(
      document.querySelectorAll<HTMLElement>('[data-usage-mode="verbose"]')
    ).find((row) => row.textContent?.includes('Claude'))
    expect(claudeRow!.textContent).toContain('5h')
    expect(claudeRow!.textContent).toContain('100%')
    expect(claudeRow!.textContent).toContain('wk')
    expect(claudeRow!.textContent).toContain('86%')

    const codexRow = Array.from(
      document.querySelectorAll<HTMLElement>('[data-usage-mode="verbose"]')
    ).find((row) => row.textContent?.includes('Codex'))
    expect(codexRow!.textContent).toContain('5h')
    expect(codexRow!.textContent).toContain('100%')
    expect(codexRow!.textContent).toContain('wk')
    expect(codexRow!.textContent).toContain('42%')
  })

  it('shows overall totals in the compact bottom status bar and account switcher gauges', () => {
    const { container } = render(
      <TooltipProvider>
        <div data-testid="bar">
          <ProviderSegment p={ANTIGRAVITY_LOCAL_5H_CAPPED} display="used" mode="compact" />
          <ProviderSegment p={CLAUDE_5H_CAPPED} display="used" mode="compact" />
          <ProviderSegment p={CODEX_5H_CAPPED} display="used" mode="compact" />
        </div>
        <div data-testid="gauges">
          <AccountUsageGauge limits={ANTIGRAVITY_LOCAL_5H_CAPPED} isFetching={false} />
          <AccountUsageGauge limits={CLAUDE_5H_CAPPED} isFetching={false} />
          <AccountUsageGauge limits={CODEX_5H_CAPPED} isFetching={false} />
        </div>
      </TooltipProvider>
    )

    const bar = screen.getByTestId('bar')
    expect(bar.textContent).toContain('30%')
    expect(bar.textContent).toContain('86%')
    expect(bar.textContent).toContain('42%')
    expect(bar.textContent).not.toContain('100%')
    expect(bar.textContent).not.toContain('Claude/GPT')
    expect(container.querySelector('[data-provider-at-limit="antigravity"]')).toBeNull()

    const gauges = screen.getByTestId('gauges')
    expect(gauges.textContent).toContain('30%')
    expect(gauges.textContent).toContain('86%')
    expect(gauges.textContent).toContain('42%')
    expect(gauges.textContent).not.toContain('100%')
    expect(gauges.textContent).not.toContain('Claude/GPT')
  })
})
