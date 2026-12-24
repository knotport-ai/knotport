// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type * as AppRailMoreMenu from './AppRailMoreMenu'

const rail = vi.hoisted(() => ({ capacity: Number.POSITIVE_INFINITY }))

// happy-dom lays nothing out, so the measured slot count is driven directly.
vi.mock('./AppRailMoreMenu', async (importActual) => ({
  ...(await importActual<typeof AppRailMoreMenu>()),
  useAppRailSlotCapacity: () => rail.capacity
}))

import { AppRail } from './AppRail'

beforeEach(() => {
  // Focus recovery runs in a requestAnimationFrame; fake timers drive it without waiting on the clock.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']
  })
  rail.capacity = Number.POSITIVE_INFINITY
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/home/test'),
      experimentalAppRail: true,
      workspaceBoardAvailable: true
    },
    activeView: 'terminal',
    sidebarBody: 'workspaces',
    sidebarOpen: true
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function renderRail(): void {
  render(
    <TooltipProvider>
      <AppRail listVisible />
    </TooltipProvider>
  )
}

const item = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-app-rail-item="${id}"]`)
const railItemCount = (): number => document.querySelectorAll('[data-app-rail-item]').length

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
}

it('shows Activity, Chats, Tasks, Automations and "…", then the control center and account buttons, on every page', () => {
  act(() =>
    useAppStore.setState((state) => ({
      settings: state.settings ? { ...state.settings, experimentalActivityCenter: true } : null
    }))
  )
  renderRail()
  const ids = (): (string | undefined)[] =>
    Array.from(
      document.querySelectorAll<HTMLElement>('[data-app-rail-item]'),
      (button) => button.dataset.appRailItem
    )
  // The profile in this file was saved with the removed Workspace board on; it must not come back.
  for (const activeView of [
    'terminal',
    'group-chat',
    'tasks',
    'automations',
    'settings'
  ] as const) {
    act(() => useAppStore.setState({ activeView }))
    expect(ids()).toEqual([
      'activity',
      'workspaces',
      'tasks',
      'automations',
      'customize',
      'control-center',
      'account'
    ])
  }
})

it('slides the highlight to the current page and drops it where no top button is current', () => {
  renderRail()
  const highlight = (): string | undefined =>
    document.querySelector<HTMLElement>('[data-app-rail-highlight]')?.dataset.appRailHighlight
  const indexOf = (id: string): string =>
    String(
      Array.from(document.querySelectorAll<HTMLElement>('[data-app-rail-item]'), (button) =>
        button.getAttribute('data-app-rail-item')
      ).indexOf(id)
    )
  expect(highlight()).toBe(indexOf('workspaces'))
  act(() => useAppStore.setState({ activeView: 'automations' }))
  expect(highlight()).toBe(indexOf('automations'))
  act(() => useAppStore.setState({ activeView: 'settings' }))
  expect(highlight()).toBeUndefined()
})

it('does not keep a focus sample from a list-state change that moved nothing on the rail', async () => {
  // Leaving Workspaces changes the list state but no rail item.
  const { rerender } = render(
    <TooltipProvider>
      <AppRail listVisible={false} />
    </TooltipProvider>
  )
  const itemsBefore = railItemCount()
  act(() => item('tasks')?.focus())
  act(() => useAppStore.setState({ activeView: 'tasks' }))
  await settle()
  expect(railItemCount()).toBe(itemsBefore)

  // Focus leaves the rail (e.g. a click into the page) ...
  act(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      active.blur()
    }
  })
  expect(document.activeElement).toBe(document.body)
  // ... and a later, unrelated fold must not pull it back onto the rail with that old sample.
  rail.capacity = 3
  rerender(
    <TooltipProvider>
      <AppRail listVisible={false} />
    </TooltipProvider>
  )
  await settle()
  expect(item('more')).not.toBeNull()
  expect(document.activeElement).toBe(document.body)
})

it('does not keep a focus sample from a list toggle off Workspaces', async () => {
  // On Settings the list column is hidden, so Mod+B flips the saved list state but moves nothing on the rail.
  act(() => useAppStore.setState({ activeView: 'settings' }))
  const railOnSettings = (): React.JSX.Element => (
    <TooltipProvider>
      <AppRail listVisible={false} />
    </TooltipProvider>
  )
  const { rerender } = render(railOnSettings())
  const itemsBefore = railItemCount()
  act(() => item('tasks')?.focus())
  act(() => useAppStore.setState({ sidebarOpen: false }))
  await settle()
  expect(railItemCount()).toBe(itemsBefore)

  // Focus leaves the rail, and a later, unrelated fold must not pull it back with a sample from the toggle.
  act(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      active.blur()
    }
  })
  rail.capacity = 3
  rerender(railOnSettings())
  await settle()
  expect(item('more')).not.toBeNull()
  expect(document.activeElement).toBe(document.body)
})
