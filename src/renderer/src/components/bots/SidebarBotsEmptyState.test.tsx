// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { selectBotsEnabled, useBotsEnabled } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { BotsSettingsPane } from '../settings/bots/BotsSettingsPane'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../settings/host-scope/settings-host-scope'
import { SidebarBotsSection } from './SidebarBotsSection'
import { SidebarGroupsSection } from './SidebarGroupsSection'

vi.mock('../settings/bots/bot-settings-computers', () => ({
  useBotSettingsComputers: () => [],
  useBotSettingsAccounts: () => []
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async () => ({ bots: [], groups: [], threadReplies: true })
}))

let settings: GlobalSettings
const decline = async (): Promise<boolean> => false

beforeEach(() => {
  settings = { ...getDefaultSettings('/fixture'), botsEnabled: false }
  useAppStore.setState({ settings })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function BotsEnabledProbe(): React.JSX.Element {
  const enabled = useBotsEnabled()
  return <span data-bots-enabled={String(enabled)} />
}

it('keeps bots permanently enabled even when legacy settings.botsEnabled is false', () => {
  expect(selectBotsEnabled(useAppStore.getState())).toBe(true)
  const { container } = render(<BotsEnabledProbe />)
  expect(container.querySelector('[data-bots-enabled="true"]')).not.toBeNull()
})

it('renders the first-bot onboarding card without Skip or Hide from sidebar controls', async () => {
  const { container } = render(
    <ConfirmationDialogContext.Provider value={decline}>
      <TooltipProvider>
        <SidebarGroupsSection onOpenGroup={() => {}} />
        <SidebarBotsSection onOpenBot={() => {}} />
      </TooltipProvider>
    </ConfirmationDialogContext.Provider>
  )
  await screen.findByText('Your AI teammate')
  const card = container.querySelector<HTMLElement>('[data-bots-empty-card]')!
  expect(within(card).getByRole('button', { name: /^New bot$/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New group' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
  fireEvent.contextMenu(screen.getByText('Your AI teammate'))
  expect(screen.queryByRole('menuitem', { name: 'Hide from sidebar' })).toBeNull()

  const botsPlus = container.querySelector<HTMLElement>(
    '[data-sidebar-page-header] [aria-haspopup="menu"]:not([aria-label])'
  )!
  fireEvent.pointerDown(botsPlus, { button: 0, pointerType: 'mouse' })
  expect(await screen.findByRole('menuitem', { name: 'Start from scratch' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'New group' })).toBeNull()
})

it('omits the legacy Enable bots switch in BotsSettingsPane', () => {
  render(
    <TooltipProvider>
      <BotsSettingsPane
        settings={settings}
        updateSettings={() => {}}
        updateCleanupSettings={() => {}}
        cleanupHostScope={LOCAL_SETTINGS_HOST_SCOPE}
      />
    </TooltipProvider>
  )
  expect(screen.queryByRole('switch', { name: 'Enable bots' })).toBeNull()
})
