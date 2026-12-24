// @vitest-environment happy-dom

import { useEffect } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { AppStatusBar } from './AppStatusBar'

const mounts = vi.hoisted(() => ({ count: 0 }))

vi.mock('../components/status-bar/StatusBar', () => ({
  StatusBar: () => {
    useEffect(() => {
      mounts.count += 1
    }, [])
    return <div data-testid="status-bar" />
  }
}))

const initial = useAppStore.getState()

beforeEach(() => {
  mounts.count = 0
  useAppStore.setState({
    activeView: 'terminal',
    sidebarOpen: true,
    sidebarWidth: 312,
    statusBarVisible: true
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

it('stays mounted at the list width while folded, out of reach until the list opens again', async () => {
  render(<AppStatusBar floatingTerminalOpen={false} />)
  const bar = await screen.findByTestId('status-bar')
  const strip = bar.closest<HTMLElement>('[data-status-strip]')!
  const width = strip.style.width
  expect(width).toContain('312px')
  expect(strip.hasAttribute('inert')).toBe(false)

  act(() => useAppStore.setState({ sidebarOpen: false }))
  expect(screen.getByTestId('status-bar')).toBe(bar)
  expect(strip.hasAttribute('inert')).toBe(true)
  expect(strip.style.width).toBe(width)

  act(() => useAppStore.setState({ sidebarOpen: true }))
  expect(strip.hasAttribute('inert')).toBe(false)
  expect(mounts.count).toBe(1)

  act(() => useAppStore.setState({ statusBarVisible: false }))
  expect(screen.queryByTestId('status-bar')).toBeNull()
})
