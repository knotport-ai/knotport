// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitBucket,
  RateLimitWindow
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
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
  id: string
): RateLimitBucket {
  return { ...win(usedPercent, windowMinutes, resetsInMs), name, group, id }
}

const ANTIGRAVITY_USAGE = {
  provider: 'antigravity',
  status: 'ok',
  updatedAt: NOW,
  error: null,
  session: win(2, 300, 4 * HOUR + 11 * MIN),
  weekly: win(100, 10_080, 5 * DAY + 19 * HOUR),
  buckets: [
    bucket('Gemini models · Weekly', 'Gemini models', 60, 10_080, DAY + HOUR, 'gemini-weekly'),
    bucket('Gemini models · 5h', 'Gemini models', 2, 300, 4 * HOUR + 11 * MIN, 'gemini-5h'),
    bucket('Claude/GPT models', 'Claude/GPT models', 100, 10_080, 5 * DAY + 19 * HOUR, '3p-weekly')
  ]
} satisfies ProviderRateLimits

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

function renderRoster(
  providers: ProviderRateLimits[],
  mode: 'compact' | 'verbose',
  display: UsagePercentageDisplay = 'used'
) {
  return render(
    <TooltipProvider>
      <DropdownMenu open>
        <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
        <DropdownMenuContent>
          <UsageRosterPanel
            providers={providers}
            display={display}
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

describe('Usage summary consistency', () => {
  it('shows Gemini weekly and its reset alongside Claude and Codex weekly windows in Compact', () => {
    renderRoster([ANTIGRAVITY_USAGE, CODEX_5H_CAPPED, CLAUDE_5H_CAPPED], 'compact')

    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-usage-mode="compact"]'))
    expect(rows).toHaveLength(3)

    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Claude'),
      expect.stringContaining('Antigravity'),
      expect.stringContaining('Codex')
    ])

    const [claudeRow, agyRow, codexRow] = rows

    expect(within(agyRow).getByTitle('Gemini · Weekly').textContent).toBe('Gemini · Weekly')
    expect(within(agyRow).getByText('60%')).toBeTruthy()
    expect(within(agyRow).getByLabelText('resets in 1d 1h').textContent).toBe('1d 1h')
    expect(agyRow.textContent).not.toContain('80%')
    expect(agyRow.textContent).not.toContain('100%')
    expect(agyRow.textContent).not.toContain('4h 11m')
    expect(agyRow.textContent).not.toContain('Claude/GPT')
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

  it('shows 40% left for Gemini weekly with the same reset', () => {
    renderRoster([ANTIGRAVITY_USAGE], 'compact', 'remaining')

    expect(screen.getByText('40%')).toBeTruthy()
    expect(screen.getByLabelText('resets in 1d 1h').textContent).toBe('1d 1h')
  })

  it('uses the first available pool and its reset when Gemini weekly is missing', () => {
    const [, ...availableBuckets] = ANTIGRAVITY_USAGE.buckets
    renderRoster([{ ...ANTIGRAVITY_USAGE, buckets: availableBuckets }], 'compact')

    expect(screen.getByText('Gemini · 5h')).toBeTruthy()
    expect(screen.getByText('2%')).toBeTruthy()
    expect(screen.getByLabelText('resets in 4h 11m').textContent).toBe('4h 11m')
  })

  it('keeps all granular 5h and per-model buckets visible in Usage Detailed', () => {
    renderRoster([ANTIGRAVITY_USAGE, CODEX_5H_CAPPED, CLAUDE_5H_CAPPED], 'verbose')

    const agyRow = Array.from(
      document.querySelectorAll<HTMLElement>('[data-usage-mode="verbose"]')
    ).find((row) => row.textContent?.includes('Antigravity'))
    expect(agyRow).toBeTruthy()
    expect(agyRow!.querySelector('[data-usage-window="Gemini · Weekly"]')?.textContent).toBe(
      'Gemini wk1d 1h60%'
    )
    expect(agyRow!.querySelector('[data-usage-window="Gemini · 5h"]')?.textContent).toBe(
      'Gemini 5h4h 11m2%'
    )
    expect(agyRow!.querySelector('[data-usage-window="Claude/GPT · Weekly"]')?.textContent).toBe(
      'Claude/GPT wk5d 19h100%'
    )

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

  it('shows the same reading in the compact bottom status bar and account switcher gauges', () => {
    const { container } = render(
      <TooltipProvider>
        <div data-testid="bar">
          <ProviderSegment p={ANTIGRAVITY_USAGE} display="used" mode="compact" />
          <ProviderSegment p={CLAUDE_5H_CAPPED} display="used" mode="compact" />
          <ProviderSegment p={CODEX_5H_CAPPED} display="used" mode="compact" />
        </div>
        <div data-testid="gauges">
          <AccountUsageGauge limits={ANTIGRAVITY_USAGE} isFetching={false} />
          <AccountUsageGauge limits={CLAUDE_5H_CAPPED} isFetching={false} />
          <AccountUsageGauge limits={CODEX_5H_CAPPED} isFetching={false} />
        </div>
      </TooltipProvider>
    )

    const bar = screen.getByTestId('bar')
    expect(within(bar).getByTitle('Antigravity Gemini · Weekly 60% used')).toBeTruthy()
    expect(bar.textContent).toContain('86%')
    expect(bar.textContent).toContain('42%')
    expect(bar.textContent).not.toContain('100%')
    expect(bar.textContent).not.toContain('Claude/GPT')
    expect(container.querySelector('[data-provider-at-limit="antigravity"]')).toBeNull()

    const gauges = screen.getByTestId('gauges')
    expect(within(gauges).getByRole('img', { name: 'Gemini 60% used' })).toBeTruthy()
    expect(gauges.textContent).toContain('86%')
    expect(gauges.textContent).toContain('42%')
    expect(gauges.textContent).not.toContain('100%')
    expect(gauges.textContent).not.toContain('Claude/GPT')
  })
})
