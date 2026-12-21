// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { ProviderDetailsMenu } from './ProviderDetailsMenu'

const openUrl = vi.fn(async () => undefined)
const LINK = 'Usage & free resets on claude.ai'

beforeEach(() => {
  openUrl.mockClear()
  Object.assign(window, { api: { shell: { openUrl } } })
})
afterEach(cleanup)

function limited(provider: ProviderRateLimits['provider']): ProviderRateLimits {
  return {
    provider,
    status: 'ok',
    error: null,
    session: null,
    weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: null, resetDescription: null },
    updatedAt: 1
  }
}

function openMenu(provider: ProviderRateLimits, accountStatus?: React.ReactNode): void {
  render(
    <TooltipProvider>
      <ProviderDetailsMenu
        provider={provider}
        ariaLabel="Usage details"
        variant="account"
        accountStatus={accountStatus}
        open
      />
    </TooltipProvider>
  )
}

it("opens Claude's usage page from the Claude details menu", () => {
  openMenu(limited('claude'))
  fireEvent.click(screen.getByRole('menuitem', { name: LINK }))
  expect(openUrl.mock.calls).toEqual([['https://claude.ai/settings/usage']])
})

it('offers it only for a signed-in Claude account', () => {
  openMenu(limited('codex'))
  expect(screen.queryByRole('menuitem', { name: LINK })).toBeNull()
  cleanup()
  openMenu(limited('claude'), <div>Signed out</div>)
  expect(screen.getByText('Signed out')).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: LINK })).toBeNull()
})
