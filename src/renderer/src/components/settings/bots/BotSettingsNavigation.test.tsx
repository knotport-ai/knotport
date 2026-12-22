// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  getDefaultSettings,
  getDefaultUIState
} from '../../../../../shared/knotport-profiles/constants'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { useAppStore } from '@/store'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '../../ui/tooltip'
import { empty, stub, slackOnly } from '../../bots/bot-connectors-host-fixture'
import { openBotSettingsPage } from '../../bots/bot-settings-open'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import Settings from '../Settings'
import * as settingsModel from '../page/use-settings-store-model'
import BotConnectorsPanel from '../../bots/BotConnectorsPanel'
import * as workspace from '../../bots/bot-workspace'
import * as hostViews from '@/lib/bot-host-views'

beforeEach(() => {
  installWebPreloadApi()
  Reflect.deleteProperty(window, '__KNOTPORT_WEB_CLIENT__')
  useAppStore.setState({
    settings: getDefaultSettings('/test'),
    fetchSettings: vi.fn(),
    fetchKeybindings: vi.fn(),
    refreshModelStates: vi.fn(async () => {}),
    activeView: 'terminal'
  })
  stub({ bots: [empty], linearLinked: false, composio: false })
  stubPermissions()
})
afterEach(() => {
  cleanup()
  publishBots([])
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
})
function showSettings() {
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <Settings />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

it('renders General before preferences arrive and updates it in place when they do', () => {
  useAppStore.setState({ settings: null })
  useAppStore.getState().openSettingsPage()
  showSettings()

  const back = screen.getByRole('button', { name: 'Back to app' })
  const previewTabs = screen.getByRole('switch', { name: 'Preview tabs' })
  expect(screen.getByRole('heading', { name: 'General' })).toBeTruthy()
  expect(previewTabs.getAttribute('aria-checked')).toBe('true')
  expect(useAppStore.getState().settings).toBeNull()

  act(() => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/test'), editorPreviewTabsEnabled: false }
    })
  })

  expect(screen.getByRole('button', { name: 'Back to app' })).toBe(back)
  expect(screen.getByRole('switch', { name: 'Preview tabs' })).toBe(previewTabs)
  expect(previewTabs.getAttribute('aria-checked')).toBe('false')
})

it('keeps the sidebar exit and removes the redundant global close button', async () => {
  useAppStore.getState().openSettingsPage()
  showSettings()
  const back = await screen.findByRole('button', { name: 'Back to app' })
  expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull()
  fireEvent.click(back)
  await waitFor(() => expect(useAppStore.getState().activeView).toBe('terminal'))
})

it('keeps Settings open when startup restores its Back destination', () => {
  useAppStore.getState().openSettingsPage()
  useAppStore
    .getState()
    .hydratePersistedUI({ ...getDefaultUIState(), activeView: 'activity' }, 'startup')
  expect(useAppStore.getState().activeView).toBe('settings')

  useAppStore.getState().closeSettingsPage()
  expect(useAppStore.getState().activeView).toBe('activity')
})
it('requires a second Escape to leave Shortcuts', async () => {
  useAppStore.getState().openSettingsPage()
  useAppStore.getState().openSettingsTarget({ pane: 'shortcuts', repoId: null })
  showSettings()
  const search = await screen.findByRole('textbox', { name: 'Find shortcuts' })
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(useAppStore.getState().activeView).toBe('settings')
  fireEvent.keyDown(search, { key: 'Escape' })
  await waitFor(() => expect(useAppStore.getState().activeView).toBe('terminal'))
})

it('keeps unsaved changes when the sidebar exit is cancelled', async () => {
  const useModel = settingsModel.useSettingsStoreModel
  vi.spyOn(settingsModel, 'useSettingsStoreModel').mockImplementation(function useDirtyModel() {
    return { ...useModel(), hasUnsavedCommitPromptChanges: true }
  })
  useAppStore.getState().openSettingsPage()
  showSettings()
  fireEvent.click(await screen.findByRole('button', { name: 'Back to app' }))
  expect(await screen.findByText('Discard unsaved AI settings?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByText('Discard unsaved AI settings?')).toBeNull())
  expect(useAppStore.getState().activeView).toBe('settings')
})

function stubPermissions() {
  const runtime = window.api.runtime
  const call = runtime.call
  Reflect.set(runtime, 'call', async (request: Parameters<typeof call>[0]) => {
    if (request.method === 'bots.groups.list') {
      return { ok: true, result: { groups: [] } }
    }
    if (request.method === 'contextAdapters.listConnections') {
      return {
        ok: true,
        result: {
          connections: [
            {
              connectorId: 'gmail',
              displayName: 'Gmail',
              accountId: 'studio',
              accountLabel: 'Studio inbox',
              status: 'connected'
            }
          ]
        }
      }
    }
    if (request.method === 'contextAdapters.listAccountUsage') {
      const principals = [empty, slackOnly].map(({ id, name }) => ({
        id,
        type: 'bot',
        label: name,
        mode: 'read',
        isDefault: false
      }))
      return {
        ok: true,
        result: { accounts: [{ connectorId: 'gmail', accountId: 'studio', principals }] }
      }
    }
    return call(request)
  })
}

it.each([true, false])(
  'shows the shared menu in the inspector with offline=%s',
  async (offline) => {
    stub({ bots: [slackOnly], linearLinked: false, composio: false })
    stubPermissions()
    vi.spyOn(workspace, 'useBotForWorkspace').mockReturnValue(slackOnly)
    vi.spyOn(hostViews, 'useBotHostOffline').mockReturnValue(offline)
    render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <div style={{ width: 340 }}>
            <BotConnectorsPanel />
          </div>
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    const trigger = await screen.findByRole('button', { name: 'Bot access for Gmail, Read' })
    expect(trigger.hasAttribute('disabled')).toBe(offline)
    expect(trigger.closest('[data-page]')?.classList.contains('bg-surface-raised')).toBe(false)
    expect(Boolean(screen.queryByText('Add more'))).toBe(!offline)
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(offline ? 0 : 4)
  }
)

it('uses the shared 704 px column and dismisses menu, subpage and settings in order', async () => {
  openBotSettingsPage(empty.id, 'connectors')
  showSettings()
  const trigger = await screen.findByRole('button', { name: 'Bot access for Gmail, Read' })
  const region = screen.getByRole('region', { name: 'Connectors' })
  const column = region.closest('[data-settings-section]')?.parentElement
  expect(column?.classList.contains('max-w-[768px]')).toBe(true)
  expect(column?.classList.contains('px-8')).toBe(true)
  expect(region.parentElement?.classList.contains('w-full')).toBe(true)
  expect(screen.queryByRole('navigation', { name: 'Settings breadcrumb' })).toBeNull()
  const parents = region.parentElement?.querySelectorAll('[data-slot="breadcrumb-button"]')
  expect(parents).toHaveLength(1)
  expect(parents?.[0].textContent).toBe(empty.name)
  expect(
    screen.getByText(`Choose what ${empty.name} can read or change in your connected apps.`)
  ).toBeTruthy()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const menu = await screen.findByRole('menu')
  // The page capture listener uses layout to distinguish visible overlays in a real window.
  vi.spyOn(menu, 'getClientRects').mockReturnValue(
    Object.assign([new DOMRect(0, 0, 246, 212)], { item: () => null })
  )
  fireEvent.keyDown(menu, { key: 'Escape' })
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  fireEvent.keyDown(trigger, { key: 'Escape' })
  const root = await screen.findByRole('region', { name: 'Settings' })
  expect(root.parentElement?.classList.contains('max-w-[680px]')).toBe(false)
  expect(useAppStore.getState().activeView).toBe('settings')
  fireEvent.keyDown(root, { key: 'Escape' })
  await waitFor(() => expect(useAppStore.getState().activeView).toBe('terminal'))
})
