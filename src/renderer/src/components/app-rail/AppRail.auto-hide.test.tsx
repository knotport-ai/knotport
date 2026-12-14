// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { AppRail } from './AppRail'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  type RailStore = Pick<
    AppState,
    'settings' | 'activeView' | 'sidebarBody' | 'sidebarOpen' | 'updateSettings'
  >
  return {
    useAppStore: create<RailStore>(() => ({
      settings: null,
      activeView: 'terminal',
      sidebarBody: 'workspaces',
      sidebarOpen: true,
      updateSettings: vi.fn()
    }))
  }
})
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/app-shell/preload-rail-pages', () => ({ preloadAppPage: vi.fn() }))
vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => null
}))
vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))
vi.mock('@/components/sidebar/chrome/SidebarNav', () => ({
  shouldShowArtifactsButton: () => false,
  shouldShowAutomationsButton: () => false,
  shouldShowMobileButton: () => false,
  shouldShowSkillsButton: () => false
}))
vi.mock('./ActivityRailButton', () => ({ ActivityRailButton: () => null }))
vi.mock('./WorkspaceBoardRailButton', () => ({ WorkspaceBoardRailButton: () => null }))
vi.mock('./AppRailAccountMenu', () => ({ AppRailAccountMenu: () => null }))
vi.mock('./app-rail-telemetry', () => ({ trackAppRailAutoHideToggled: vi.fn() }))
vi.mock('./AppRailMoreMenu', () => ({
  AppRailMoreMenu: () => null,
  useAppRailSlotCapacity: () => Number.POSITIVE_INFINITY
}))

afterEach(cleanup)

function mountRail(settings: GlobalSettings): ReturnType<typeof render> {
  useAppStore.setState({ settings })
  return render(
    <TooltipProvider>
      <AppRail listVisible />
    </TooltipProvider>
  )
}

async function openAutoHideRow(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Customize' }), {
    button: 0,
    ctrlKey: false
  })
  return screen.findByRole('menuitemcheckbox', { name: 'Auto-hide rail' })
}

it.each([
  { profile: 'fresh', expected: false },
  { profile: 'legacy without auto-hide', expected: false, savedAutoHide: undefined },
  { profile: 'explicitly floating', expected: true, savedAutoHide: true },
  { profile: 'explicitly docked', expected: false, savedAutoHide: false }
])('renders the auto-hide checkbox for a $profile profile', async (testCase) => {
  const settings = getDefaultSettings('/fixture-home')
  if ('savedAutoHide' in testCase) {
    if (testCase.savedAutoHide === undefined) {
      delete settings.appRailAutoHide
    } else {
      settings.appRailAutoHide = testCase.savedAutoHide
    }
  }
  mountRail(settings)
  const row = await openAutoHideRow()
  expect(row.getAttribute('aria-checked')).toBe(String(testCase.expected))
  expect(row.querySelector('svg.lucide-panel-left-dashed')).not.toBeNull()
})

it('toggles from the menu and keeps each saved choice after reopening', async () => {
  let snapshot = ''
  const updateSettings = vi.fn((updates: Partial<GlobalSettings>) => {
    const current = useAppStore.getState().settings
    if (!current) {
      throw new Error('Expected synthetic settings')
    }
    const settings = { ...current, ...updates }
    snapshot = JSON.stringify(settings)
    useAppStore.setState({ settings })
    return Promise.resolve()
  })
  useAppStore.setState({ updateSettings })

  let rail = mountRail(getDefaultSettings('/fixture-home'))
  let row = await openAutoHideRow()
  expect(row.getAttribute('aria-checked')).toBe('false')

  for (const autoHide of [true, false]) {
    fireEvent.click(row)
    expect(updateSettings).toHaveBeenLastCalledWith({ appRailAutoHide: autoHide })
    expect(row.getAttribute('aria-checked')).toBe(String(autoHide))
    rail.unmount()

    const saved: GlobalSettings = JSON.parse(snapshot)
    rail = mountRail(saved)
    row = await openAutoHideRow()
    expect(row.getAttribute('aria-checked')).toBe(String(autoHide))
  }
})
