// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { FloatingWorkspacePane } from './FloatingWorkspacePane'

const updateSettings = vi.fn()
const recordFeatureInteraction = vi.fn()

beforeEach(() => {
  Reflect.set(window, 'api', { app: { getFloatingTerminalCwd: async () => '/home/me' } })
  useAppStore.setState({ settingsSearchQuery: '', recordFeatureInteraction })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('picks where the toggle button goes, and a press on the current place changes nothing', () => {
  const settings = getDefaultSettings('/home/me')
  render(
    <FloatingWorkspacePane
      settings={{ ...settings, floatingTerminalTriggerLocation: 'floating-button' }}
      updateSettings={updateSettings}
    />
  )
  const group = screen.getByRole('radiogroup', { name: 'Toggle button location' })
  const [button, bar] = screen.getAllByRole('radio')
  expect([...group.children]).toEqual([button, bar])
  expect(button.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(button)
  expect(updateSettings).not.toHaveBeenCalled()
  expect(recordFeatureInteraction).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('radio', { name: 'Status bar' }))
  expect(updateSettings.mock.calls).toEqual([[{ floatingTerminalTriggerLocation: 'status-bar' }]])
  expect(recordFeatureInteraction.mock.calls).toEqual([['floating-workspace']])
})
