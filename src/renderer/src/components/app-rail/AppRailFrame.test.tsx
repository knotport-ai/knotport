// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { AppRailFrame } from './AppRailFrame'
import { selectAppRailAutoHide } from './app-rail-layout'
import { PEEK_OPEN_DELAY_MS } from './use-app-rail-auto-hide'

const { updateSettings } = vi.hoisted(() => ({ updateSettings: vi.fn() }))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => ({ updateSettings }) } }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('./app-rail-telemetry', () => ({ trackAppRailAutoHideToggled: vi.fn() }))

function rail(settings: GlobalSettings): React.JSX.Element {
  return (
    <TooltipProvider>
      <AppRailFrame autoHide={selectAppRailAutoHide({ settings })} label="Navigation">
        <button type="button">Workspaces</button>
      </AppRailFrame>
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('can float manually, reopen with that choice, then pin without remounting the rail', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let settings = getDefaultSettings('/fixture-home')
  updateSettings.mockImplementation((patch: Pick<GlobalSettings, 'appRailAutoHide'>) => {
    settings = { ...settings, ...patch }
  })
  const original = render(rail(settings))
  const initialNav = screen.getByRole('navigation')
  expect(initialNav.parentElement?.hasAttribute('data-app-rail-auto-hide')).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Hide rail' }))
  expect(updateSettings).toHaveBeenLastCalledWith({ appRailAutoHide: true })
  original.rerender(rail(settings))
  expect(initialNav.parentElement?.getAttribute('data-app-rail-auto-hide')).toBe('peeking')
  expect(screen.getByRole('navigation')).toBe(initialNav)
  original.unmount()

  // A new rail instance starts hidden in the saved floating mode.
  const reopened = render(rail(settings))
  const nav = screen.getByRole('navigation')
  expect(nav.parentElement?.getAttribute('data-app-rail-auto-hide')).toBe('hidden')
  const lip = reopened.container.querySelector('[data-app-rail-edge-lip]')
  expect(lip).not.toBeNull()
  if (!lip) {
    throw new Error('Missing edge target for auto-hidden rail')
  }
  // A resize crossing the edge must not trigger a peek.
  fireEvent.pointerEnter(lip, { buttons: 1 })
  act(() => vi.advanceTimersByTime(PEEK_OPEN_DELAY_MS))
  expect(nav.parentElement?.getAttribute('data-app-rail-auto-hide')).toBe('hidden')
  fireEvent.pointerLeave(lip)
  fireEvent.pointerEnter(lip, { buttons: 0 })
  act(() => vi.advanceTimersByTime(PEEK_OPEN_DELAY_MS))
  expect(nav.parentElement?.getAttribute('data-app-rail-auto-hide')).toBe('peeking')

  fireEvent.click(screen.getByRole('button', { name: 'Keep rail open' }))
  expect(updateSettings).toHaveBeenLastCalledWith({ appRailAutoHide: false })
  reopened.rerender(rail(settings))
  expect(screen.getByRole('navigation')).toBe(nav)
  expect(nav.parentElement?.hasAttribute('data-app-rail-auto-hide')).toBe(false)
  reopened.unmount()

  render(rail(settings))
  expect(screen.getByRole('button', { name: 'Hide rail' })).toBeTruthy()
})
