// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ComputerAwakeStatus } from '../../../../shared/app-lifecycle/computer-awake-mode'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { TooltipProvider } from '../ui/tooltip'
import { CaffeinateStatusSegment } from './CaffeinateStatusSegment'

const state = vi.hoisted(() => ({
  settings: { computerAwakeMode: 'auto', keepComputerAwakeWhileAgentsRun: true },
  updateSettings: vi.fn()
}))

vi.mock('@/store/index', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state)
}))
vi.mock('@/lib/knotport-team-policy', () => ({ useKnotportTeamFeatureBlocked: () => false }))

let notify: (status: ComputerAwakeStatus) => void
beforeEach(() => {
  state.updateSettings.mockClear()
  state.settings = { computerAwakeMode: 'auto', keepComputerAwakeWhileAgentsRun: true }
  vi.stubGlobal('api', {
    agentAwake: {
      getStatus: async () => ({ mode: 'auto', active: false }),
      onChanged: (callback: typeof notify) => {
        notify = callback
        return () => {}
      }
    }
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderTrigger() {
  render(
    <TooltipProvider>
      <CaffeinateStatusSegment />
    </TooltipProvider>
  )
  return screen.getByRole('button', { name: /Keep computer awake/ })
}

it('keeps the antenna in idle and active Agent mode and updates the accessible status', async () => {
  const trigger = renderTrigger()
  expect(trigger.querySelector('[data-awake-face="idle"]')).toBeTruthy()
  await act(async () => {
    await Promise.resolve()
  })
  act(() => notify({ mode: 'auto', active: true }))
  expect(trigger.getAttribute('aria-label')).toContain('Agent · Active')
  expect(trigger.querySelector('[data-awake-face="auto"]')).toBeTruthy()
})

it('uses a borderless surface with three equal face rows and a single selected mode', async () => {
  const trigger = renderTrigger()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const menu = await screen.findByRole('menu')
  expect(menu.classList.contains('status-popover')).toBe(true)
  expect(menu.classList.contains('w-[304px]')).toBe(true)
  expect(screen.queryByRole('separator')).toBeNull()
  const rows = screen.getAllByRole('menuitemradio')
  expect(rows.map((row) => row.querySelector('svg')?.getAttribute('data-awake-face'))).toEqual([
    'on',
    'auto',
    'off'
  ])
  expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
  expect(rows.every((row) => row.classList.contains('h-[52px]'))).toBe(true)
  expect(screen.getByText('Stay awake all the time')).toBeTruthy()
  expect(screen.getByText('Stay awake while an agent works')).toBeTruthy()
  expect(screen.getByText('Use system sleep settings')).toBeTruthy()
  fireEvent.click(rows[2])
  expect(state.updateSettings).toHaveBeenCalledWith({
    computerAwakeMode: 'off',
    keepComputerAwakeWhileAgentsRun: false
  })
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

it('lets the keyboard select On without losing the legacy setting', async () => {
  const trigger = renderTrigger()
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const on = await screen.findByRole('menuitemradio', { name: /^On/ })
  await waitFor(() => expect(document.activeElement).toBe(on))
  fireEvent.keyDown(on, { key: 'Enter' })
  expect(state.updateSettings).toHaveBeenCalledWith({
    computerAwakeMode: 'on',
    keepComputerAwakeWhileAgentsRun: true
  })
})

it.each(['on', 'off'])(
  'shows the configured %s face before the service catches up',
  async (mode) => {
    state.settings = { computerAwakeMode: mode, keepComputerAwakeWhileAgentsRun: mode === 'on' }
    const trigger = renderTrigger()
    await waitFor(() =>
      expect(trigger.querySelector('svg')?.getAttribute('data-awake-face')).toBe(mode)
    )
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Agent/ }))
    expect(state.updateSettings).toHaveBeenCalledWith({
      computerAwakeMode: 'auto',
      keepComputerAwakeWhileAgentsRun: true
    })
  }
)

it('keeps ordinary menu rows outside the status choice layout', () => {
  render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Open</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  expect(screen.getByRole('menu').classList.contains('status-popover')).toBe(false)
  expect(screen.getByRole('menuitem').classList.contains('h-[52px]')).toBe(false)
})
