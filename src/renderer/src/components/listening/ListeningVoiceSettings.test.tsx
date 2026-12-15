// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { Toaster } from '@/components/ui/sonner'
import { VoicePane } from '@/components/settings/voice/VoicePane'
import { useAppStore } from '@/store'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { ListeningMenuItem } from './ListeningMenuItem'

const confirm = vi.hoisted(() => vi.fn(async () => false))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => confirm
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [makeTestBot({ hostId: 'local' })]
}))

function openMenu(): void {
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuContent>
        <ListeningMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

afterEach(() => {
  cleanup()
  confirm.mockClear()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState())
})

it('opens Listening confirmation on a fresh profile without changing Voice settings', async () => {
  const settings = getDefaultSettings('/test')
  expect(settings.voice?.enabled).toBe(true)
  vi.stubGlobal('api', {
    speech: {
      listening: {
        sources: async () => ({ sources: [], generation: 0 }),
        models: async () => ({ models: [], selected: null })
      }
    }
  })
  useAppStore.setState({ settings })
  openMenu()
  fireEvent.click(screen.getByText('New Listening Copilot'))
  await waitFor(() =>
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Start Listening Copilot?' })
    )
  )
})

it('opens Voice settings from the disabled Listening toast and accepts a retry after enabling Voice', async () => {
  const settings = getDefaultSettings('/test')
  const sources = vi.fn(async () => ({ sources: [], generation: 0 }))
  vi.stubGlobal('api', {
    settings: { set: async (updates: Partial<typeof settings>) => ({ ...settings, ...updates }) },
    speech: { listening: { sources, models: async () => ({ models: [], selected: null }) } }
  })
  useAppStore.setState({ settings, activeView: 'terminal', settingsSearchInputQuery: 'unrelated' })
  const pane = render(
    <VoicePane settings={settings} updateSettings={useAppStore.getState().updateSettings} />
  )
  fireEvent.click(screen.getByRole('switch', { name: 'Enable Voice' }))
  await waitFor(() => expect(useAppStore.getState().settings?.voice?.enabled).toBe(false))
  pane.unmount()
  render(<Toaster />)
  openMenu()
  fireEvent.click(screen.getByText('New Listening Copilot'))
  await screen.findByText('Enable Voice to use Listening Copilot.')
  expect(sources).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Voice settings' }))
  expect(useAppStore.getState()).toMatchObject({
    activeView: 'settings',
    settingsSearchInputQuery: '',
    settingsNavigationTarget: { pane: 'voice', repoId: null }
  })

  render(
    <VoicePane
      settings={useAppStore.getState().settings!}
      updateSettings={useAppStore.getState().updateSettings}
    />
  )
  fireEvent.click(screen.getByRole('switch', { name: 'Enable Voice' }))
  await waitFor(() =>
    expect(useAppStore.getState().settings?.voice).toEqual({
      ...settings.voice,
      enabled: true
    })
  )
  useAppStore.getState().closeSettingsPage()
  openMenu()
  fireEvent.click(screen.getByText('New Listening Copilot'))
  await waitFor(() =>
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Start Listening Copilot?' })
    )
  )
})
