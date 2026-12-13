// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { TitlebarLeftControls } from '@/app-shell/chrome/TitlebarLeftControls'
import { AppRail } from '@/components/app-rail/AppRail'
import {
  isActivityPopoverOpen,
  setActivityPopoverOpen
} from '@/components/activity/activity-popover-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'

const initial = useAppStore.getState()

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  setActivityPopoverOpen(false)
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      experimentalAppRail: true,
      experimentalActivityCenter: true,
      showTitlebarAppName: true
    },
    activeView: 'terminal',
    sidebarOpen: true,
    sidebarBody: 'workspaces'
  })
})

afterEach(() => {
  cleanup()
  setActivityPopoverOpen(false)
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
})

function TitlebarHarness(): React.JSX.Element {
  const layout = useAppChromeLayout()
  return (
    <TooltipProvider>
      <TitlebarLeftControls layout={layout} />
    </TooltipProvider>
  )
}

it('omits the top-left Knotport titlebar text while keeping the sidebar toggle button', () => {
  const { container } = render(<TitlebarHarness />)
  expect(container.querySelector('.titlebar-app-name')).toBeNull()
  expect(container.textContent).not.toContain('Knotport')
  expect(screen.getByRole('button', { name: 'Toggle sidebar' })).toBeTruthy()
})

it('opens Activity as an anchored floating popover on the App Rail without replacing or collapsing the left sidebar', async () => {
  render(
    <TooltipProvider>
      <AppRail listVisible />
    </TooltipProvider>
  )

  const activityBtn = screen.getByRole('button', { name: 'Activity' })
  expect(isActivityPopoverOpen()).toBe(false)

  await act(async () => {
    fireEvent.click(activityBtn)
  })

  expect(isActivityPopoverOpen()).toBe(true)
  const popover = document.querySelector('[data-activity-floating-popover]')
  expect(popover).not.toBeNull()
  expect(popover?.className).toContain('w-[340px]')
  expect(useAppStore.getState().sidebarOpen).toBe(true)
  expect(useAppStore.getState().sidebarBody).toBe('workspaces')

  await act(async () => {
    fireEvent.keyDown(popover!, { key: 'Escape' })
  })
  expect(isActivityPopoverOpen()).toBe(false)
  expect(useAppStore.getState().sidebarOpen).toBe(true)
})
