// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { BotsSettingsPane } from './BotsSettingsPane'

vi.mock('./bot-settings-computers', () => ({
  useBotSettingsComputers: () => [
    { hostId: LOCAL_EXECUTION_HOST_ID, name: 'This Mac', local: true, state: 'live' as const }
  ],
  useBotSettingsAccounts: () => []
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ bots: [], groups: [], threadReplies: true }))
}))

beforeEach(() => {
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    settings: getDefaultSettings('/Users/test')
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('BotsSettingsPane', () => {
  it('removes duplicated Connectors/Google/Composio blocks and shows the Open Connections cross-link', () => {
    const openSettingsTarget = vi.fn()
    useAppStore.setState({ openSettingsTarget })

    const settings = getDefaultSettings('/Users/test')
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotsSettingsPane
            settings={settings}
            updateSettings={() => {}}
            updateCleanupSettings={() => {}}
            cleanupHostScope={LOCAL_SETTINGS_HOST_SCOPE}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    // Pure Bot settings remain intact.
    expect(screen.getByText('Auto-switch provider on usage limit')).toBeTruthy()
    expect(screen.getByText('Ask before a new Home Chat')).toBeTruthy()
    expect(screen.getByText('Agents in conversations')).toBeTruthy()

    // Duplicated connection blocks are gone.
    expect(container.textContent).not.toContain('Coming soon')
    expect(screen.queryByRole('button', { name: 'Connect Google' })).toBeNull()
    expect(container.textContent).not.toContain('Composio key')
    expect(screen.queryByText('Connectors')).toBeNull()

    // Clean App connections cross-link opens Settings -> Integrations.
    expect(screen.getByText('App connections')).toBeTruthy()
    expect(
      screen.getByText(
        "Sign in to Google, GitHub, and Linear once on this computer, then set each bot's access in its panel. A bot's own Slack app is set up there too."
      )
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Open Connections/ }))
    expect(openSettingsTarget).toHaveBeenCalledWith({ pane: 'integrations', repoId: null })
  })

  it('switches worker agents for every bot, and counts as having heard of them', () => {
    const updateSettings = vi.fn()
    const pane = (botCodeWork?: 'self' | 'workers') => (
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotsSettingsPane
            settings={{ ...getDefaultSettings('/Users/test'), botCodeWork }}
            updateSettings={updateSettings}
            updateCleanupSettings={() => {}}
            cleanupHostScope={LOCAL_SETTINGS_HOST_SCOPE}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const { rerender } = render(pane())
    const control = screen.getByRole('switch', { name: 'Use worker agents' })
    expect(control.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(control)
    expect(updateSettings).toHaveBeenLastCalledWith({
      botCodeWork: 'self',
      botWorkersIntro: 'told'
    })
    rerender(pane('self'))
    fireEvent.click(screen.getByRole('switch', { name: 'Use worker agents' }))
    expect(updateSettings).toHaveBeenLastCalledWith({
      botCodeWork: 'workers',
      botWorkersIntro: 'told'
    })
  })
})
