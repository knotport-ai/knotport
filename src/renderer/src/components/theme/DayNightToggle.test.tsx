// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { useAppStore } from '@/store/index'
import { DayNightMenuItem, DayNightToggle } from './DayNightToggle'

const updateSettings = vi.fn(async () => {})
beforeEach(() => {
  updateSettings.mockClear()
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), theme: 'light' },
    updateSettings
  })
})
afterEach(() => {
  cleanup()
  document.documentElement.className = ''
})

const night = (): boolean => document.querySelector('.day-night-toggle[data-night]') !== null

it('paints and saves the other mode in one press', () => {
  render(<DayNightToggle />)
  const toggle = screen.getByRole('switch', { name: 'Dark mode' })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(night()).toBe(false)
  fireEvent.click(toggle)
  expect(updateSettings).toHaveBeenCalledWith({ theme: 'dark' })
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  act(() =>
    useAppStore.setState((s) => ({ settings: s.settings && { ...s.settings, theme: 'dark' } }))
  )
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  expect(night()).toBe(true)
  fireEvent.click(toggle)
  expect(updateSettings).toHaveBeenLastCalledWith({ theme: 'light' })
})

it('switches from a menu row and leaves the menu open', async () => {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DayNightMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  )
  fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
  const row = await screen.findByRole('menuitemcheckbox', { name: 'Dark mode' })
  fireEvent.click(row)
  expect(updateSettings).toHaveBeenCalledWith({ theme: 'dark' })
  expect(screen.getByRole('menuitemcheckbox', { name: 'Dark mode' })).toBe(row)
})

it('moves only when motion is welcome, and never on its own', () => {
  const css = readFileSync(resolve(__dirname, 'day-night-toggle.css'), 'utf8')
  expect(css).not.toMatch(/animation|@keyframes/)
  expect(css.split('@media (prefers-reduced-motion: no-preference)')[0]).not.toContain(
    'transition:'
  )
})
