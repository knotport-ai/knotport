// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CLAUDE_LIVE_SESSION_USAGE_MESSAGE } from '../../../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../ui/dropdown-menu'
import { TooltipProvider } from '../../ui/tooltip'
import { ProviderSegment } from './StatusBarProviderSegment'
import { ClaudeUsageHistory } from './ClaudeUsageHistory'
import { getUsageRosterRowState } from './usage-roster-row-state'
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
  expect(screen.getByText('No reading yet')).toBeTruthy()
  expect(
    screen.getByText('No Claude session has reported usage for this account yet.')
  ).toBeTruthy()
  expect(screen.queryByText('Usage unavailable')).toBeNull()
  expect(screen.queryByText('Sign in')).toBeNull()
  // Compact bottom chip shows muted "--" without a warning/error alert icon.
  expect(screen.queryByRole('img')).toBeNull()

  fireEvent.click(screen.getByText('No Claude session has reported usage for this account yet.'))
  expect(onOpenProvider).toHaveBeenCalledWith('claude')

  const footer = screen.getByText('Usage details & history').closest('[role=menuitem]')
  expect(footer?.getAttribute('data-variant')).toBe('status-row')
  expect(footer?.classList.contains('h-[52px]')).toBe(false)
  expect(screen.queryByRole('separator')).toBeNull()
  fireEvent.click(screen.getByText('Usage details & history'))
  expect(onUsageDetails).toHaveBeenCalledTimes(1)
})

it('keeps an expired reading out of the meter and explains it in Claude details', () => {
  const provider = {
    provider: 'claude' as const,
    status: 'unavailable' as const,
    session: null,
    weekly: null,
    error: CLAUDE_LIVE_SESSION_USAGE_MESSAGE,
    updatedAt: 1,
    usageMetadata: {
      failureKind: 'usage-unavailable' as const,
      claudeSessionReason: 'expired' as const,
      claudeLastReading: {
        weekly: {
          observedAt: Date.UTC(2026, 11, 15),
          resetsAt: Date.UTC(2026, 11, 17),
          usedPercent: 37
        }
      }
    }
  }
  expect(getUsageRosterRowState(provider, false)).toMatchObject({
    statusLabel: 'Window reset',
    statusTitle: 'The quota window reset. A live Claude session can report new usage.'
  })
  const meter = render(
    <TooltipProvider>
      <ProviderSegment p={provider} display="used" mode="compact" />
    </TooltipProvider>
  )
  expect(meter.container.textContent).toContain('--')
  expect(meter.container.textContent).not.toContain('37%')
  render(<ClaudeUsageHistory provider={provider} />)
  expect(screen.getByText('Last weekly reading · 37% used')).toBeTruthy()
  expect(screen.getByText(/Observed .*2026/)).toBeTruthy()
  expect(screen.getByText(/Reset .*2026/)).toBeTruthy()
  expect(screen.getByText(/Refresh only checks saved readings/)).toBeTruthy()
})

it('keeps account errors distinct from session history and sign-in prompts', () => {
  const provider = {
    provider: 'claude' as const,
    status: 'error' as const,
    session: null,
    weekly: null,
    updatedAt: 1,
    error: 'Claude account unavailable.',
    usageMetadata: {
      failureKind: 'usage-unavailable' as const,
      claudeSessionReason: 'account-error' as const
    }
  }
  expect(getUsageRosterRowState(provider, false)).toMatchObject({
    kind: 'error',
    statusLabel: 'Account unavailable',
    statusTitle: 'Check the selected Claude account in Settings.'
  })
  expect(
    getUsageRosterRowState(
      {
        ...provider,
        usageMetadata: { ...provider.usageMetadata, failureKind: 'missing-credentials' }
      },
      false
    ).kind
  ).toBe('sign-in')
  const { container } = render(<ClaudeUsageHistory provider={provider} />)
  expect(container.textContent).toBe('')
})
