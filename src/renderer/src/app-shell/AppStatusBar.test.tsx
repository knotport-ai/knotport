// @vitest-environment happy-dom

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { AppStatusBar } from './AppStatusBar'

vi.mock('../components/status-bar/StatusBar', () => ({
  StatusBar: ({ docked }: { docked?: boolean }) => (
    <div data-testid="status-bar">{docked ? 'sidebar strip' : 'full-width row'}</div>
  )
}))

const initial = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState({ activeView: 'terminal', sidebarOpen: true, statusBarVisible: true })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

const homes = (): (string | null)[] =>
  screen.queryAllByTestId('status-bar').map((bar) => bar.textContent)

it('renders in exactly one of its two homes as the sidebar and the page change', async () => {
  render(
    <>
      <AppStatusBar floatingTerminalOpen={false} docked />
      <AppStatusBar floatingTerminalOpen={false} />
    </>
  )
  expect(await screen.findByTestId('status-bar')).toBeTruthy()
  expect(homes()).toEqual(['sidebar strip'])

  act(() => useAppStore.setState({ sidebarOpen: false }))
  expect(homes()).toEqual(['full-width row'])

  act(() => useAppStore.setState({ sidebarOpen: true, activeView: 'settings' }))
  expect(homes()).toEqual(['full-width row'])

  act(() => useAppStore.setState({ activeView: 'terminal' }))
  expect(homes()).toEqual(['sidebar strip'])

  act(() => useAppStore.setState({ statusBarVisible: false }))
  expect(homes()).toEqual([])
})
