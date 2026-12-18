// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CLAUDE_LIVE_SESSION_USAGE_MESSAGE } from '../../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../ui/dropdown-menu'
import { TooltipProvider } from '../../ui/tooltip'
import { ProviderSegment } from './StatusBarProviderSegment'
import { UsageRosterPanel } from './UsageRosterPanel'

vi.mock('./usage-meter', () => ({
  UsageDisplayToggle: () => null,
  UsageBar: () => null,
  UsageValue: () => null
}))
afterEach(cleanup)

it('does not mount account drill-ins while the owner cannot provide account actions', () => {
  function Panel({ available }: { available: boolean }) {
    return (
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
          <DropdownMenuContent>
            <UsageRosterPanel
              providers={[
                {
                  provider: 'claude',
                  status: 'error',
                  session: null,
                  weekly: null,
                  error: 'Unavailable',
                  updatedAt: 1,
                  usageMetadata: { unverifiableOwner: true }
                }
              ]}
              display="used"
              statusBarUsageMode="verbose"
              actionsAvailable={available}
              isRefreshing={false}
              onStatusBarUsageModeChange={() => {}}
              onRefresh={() => {}}
              onOpenProvider={() => {}}
              onSignIn={() => {}}
              canSignIn={() => false}
              onManageAccounts={() => {}}
              onUsageDetails={() => {}}
              renderRow={() => <button>Host account drill-in</button>}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )
  }
  const { rerender } = render(<Panel available={false} />)
  expect(screen.queryByRole('button', { name: 'Host account drill-in' })).toBeNull()
  rerender(<Panel available />)
  expect(screen.getByRole('button', { name: 'Host account drill-in' })).toBeTruthy()
})

it('shows installed Claude waiting for live statusLine with calm copy, clickable details, and no error alert chip', () => {
  const waitingClaude = {
    provider: 'claude' as const,
    status: 'unavailable' as const,
    session: null,
    weekly: null,
    error: CLAUDE_LIVE_SESSION_USAGE_MESSAGE,
    updatedAt: 1,
    usageMetadata: { failureKind: 'usage-unavailable' as const, attemptedSources: [] }
  }
  const onOpenProvider = vi.fn()
  const onUsageDetails = vi.fn()

  render(
    <TooltipProvider>
      <ProviderSegment p={waitingClaude} display="used" mode="compact" />
      <DropdownMenu open>
        <DropdownMenuTrigger>Usage</DropdownMenuTrigger>
        <DropdownMenuContent>
          <UsageRosterPanel
            providers={[waitingClaude]}
            display="used"
            statusBarUsageMode="verbose"
            isRefreshing={false}
            onStatusBarUsageModeChange={() => {}}
            onRefresh={() => {}}
            onOpenProvider={onOpenProvider}
            onSignIn={() => {}}
            canSignIn={() => true}
            onManageAccounts={() => {}}
            onUsageDetails={onUsageDetails}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  )

  expect(screen.getByText('Claude')).toBeTruthy()
  expect(screen.getByText('Updates on next session')).toBeTruthy()
  expect(screen.queryByText('Usage unavailable')).toBeNull()
  expect(screen.queryByText('Sign in')).toBeNull()
  // Compact bottom chip shows muted "--" without a warning/error alert icon.
  expect(screen.queryByRole('img')).toBeNull()

  fireEvent.click(screen.getByText('Updates on next session'))
  expect(onOpenProvider).toHaveBeenCalledWith('claude')

  const footer = screen.getByText('Usage details & history').closest('[role=menuitem]')
  expect(footer?.getAttribute('data-variant')).toBe('status-row')
  expect(footer?.classList.contains('h-[52px]')).toBe(false)
  expect(screen.queryByRole('separator')).toBeNull()
  fireEvent.click(screen.getByText('Usage details & history'))
  expect(onUsageDetails).toHaveBeenCalledTimes(1)
})
