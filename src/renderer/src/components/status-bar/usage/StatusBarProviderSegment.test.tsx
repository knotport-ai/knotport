// @vitest-environment happy-dom
import { UsageLimitHint } from './UsageLimitHint'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import * as usageSections from '../composition/status-bar-usage-sections'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageOverflowChip } from './usage-overflow-chip'

vi.mock('../composition/status-bar-usage-sections', async (importOriginal) => {
  const actual = await importOriginal<typeof usageSections>()
  return { ...actual, getStatusBarUsageSections: vi.fn(actual.getStatusBarUsageSections) }
})

const FABLE: ProviderRateLimits = {
  provider: 'claude',
  status: 'ok',
  session: null,
  weekly: null,
  fableWeekly: { usedPercent: 96, windowMinutes: 10_080, resetsAt: null, resetDescription: null },
  updatedAt: 1,
  error: null
}

beforeEach(() => vi.mocked(usageSections.getStatusBarUsageSections).mockClear())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const full: ProviderRateLimits = {
  ...FABLE,
  fableWeekly: null,
  session: { usedPercent: 100, resetsAt: null, resetDescription: null, windowMinutes: 300 }
}
const healthy: ProviderRateLimits = {
  ...full,
  provider: 'codex',
  session: { ...full.session!, usedPercent: 46 }
}

it('marks only the exact provider and settles the hint without losing the indicator', () => {
  vi.useFakeTimers()
  const { container, getByRole, queryByRole } = render(
    <>
      <ProviderSegment p={full} mode="compact" display="used" />
      <ProviderSegment p={healthy} mode="compact" display="used" />
      <UsageLimitHint providers={[full, healthy]} onOpen={vi.fn()} />
    </>
  )
  expect(container.querySelector('[data-provider-at-limit="claude"]')?.textContent).toContain(
    '100%'
  )
  expect(container.querySelector('[data-provider-at-limit="codex"]')).toBeNull()
  expect(getByRole('status').textContent).toContain('Claude at limit')
  act(() => vi.advanceTimersByTime(6001))
  expect(queryByRole('status')).toBeNull()
  expect(container.querySelector('[data-provider-at-limit="claude"]')).not.toBeNull()
})

it('opens Usage when every provider is limited and dismisses the hint', () => {
  const onOpen = vi.fn()
  const { getByRole, queryByRole } = render(
    <UsageLimitHint
      providers={[full, { ...healthy, liveLimit: { until: Date.now() + 60000 } }]}
      onOpen={onOpen}
    />
  )
  expect(getByRole('status').textContent).toContain('All providers at limit')
  fireEvent.click(getByRole('button'))
  expect(onOpen).toHaveBeenCalledOnce()
  expect(queryByRole('status')).toBeNull()
})

function chipTitle(container: HTMLElement): string | null {
  return container.firstElementChild?.getAttribute('title') ?? null
}

it('titles a compact chip from the sections it already derived', () => {
  const { container } = render(
    <ProviderSegment p={FABLE} mode="compact" display="used" hostLabel="build-box" />
  )
  expect(chipTitle(container)).toBe('Claude Fable 96% used\nbuild-box')
  expect(usageSections.getStatusBarUsageSections).toHaveBeenCalledTimes(1)
})

it('builds no tooltip for an off-layout measuring chip', () => {
  const { container } = render(
    <ProviderSegment p={FABLE} mode="compact" display="used" measuring countdownActive={false} />
  )
  expect(chipTitle(container)).toBeNull()
  expect(usageSections.getStatusBarUsageSections).toHaveBeenCalledTimes(1)
})

it('keeps naming hidden providers in the overflow chip tooltip', () => {
  const { container } = render(
    <UsageOverflowChip hidden={[FABLE]} providerCount={2} display="used" />
  )
  expect(chipTitle(container)).toBe('Also: Claude Fable 96% used')
})
