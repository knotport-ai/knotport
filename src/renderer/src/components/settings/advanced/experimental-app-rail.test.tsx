// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { getAppearancePaneSearchEntries } from '../appearance/appearance-search'
import { matchesSettingsSearch } from '../search/settings-search'
import { ExperimentalPane } from './ExperimentalPane'
import { getExperimentalPaneSearchEntries } from './experimental-search'

const { state } = vi.hoisted(() => ({ state: { settingsSearchQuery: '' } }))
vi.mock('@/store/index', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state)
}))
vi.mock('@/store/retained-views/app-state-view', () => ({
  useAppStateValue: (select: (value: typeof state) => unknown) => select(state)
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('../host-scope/use-host-setting', () => ({
  useSettingsHostLabel: () => 'This device',
  getHostSettingUpdateFailedMessage: () => '',
  useHostSetting: () => ({ setting: { state: 'ready', value: false }, update: vi.fn() })
}))
vi.mock('./HiddenExperimentalGroup', () => ({ HiddenExperimentalGroup: () => null }))
vi.mock('../../dashboard/settings/AgentDashboardExperimentalSetting', () => ({
  AgentDashboardExperimentalSetting: () => null
}))
vi.mock('../virtual-machines/recipes/EphemeralVmsExperimentalSetting', () => ({
  EphemeralVmsExperimentalSetting: () => null
}))

const experimentVisibility = { agentDashboard: false }

afterEach(() => {
  cleanup()
  state.settingsSearchQuery = ''
})

it('keeps the independent App rail visibility switch and exposes no Auto-hide rail switch', () => {
  const settings = { ...getDefaultSettings('/fixture-home'), appRailAutoHide: true }
  const updateSettings = vi.fn()
  render(
    <ExperimentalPane
      settings={settings}
      updateSettings={updateSettings}
      optInOnlyExperimentRows={experimentVisibility}
    />
  )

  expect(screen.queryByText('Auto-hide rail')).toBeNull()
  const visibility = screen.getByRole('switch', { name: 'Toggle app rail' })
  expect(visibility.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(visibility)
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({
    experimentalAppRail: false,
    experimentalActivityCenter: false
  })
})

it('keeps the general visibility setting searchable and omits the menu-only action', () => {
  const experimentalEntries = getExperimentalPaneSearchEntries(experimentVisibility)
  const entries = [...experimentalEntries, ...getAppearancePaneSearchEntries()]
  expect(matchesSettingsSearch('app rail', experimentalEntries)).toBe(true)
  expect(matchesSettingsSearch('auto-hide rail', entries)).toBe(false)
  expect(matchesSettingsSearch('auto hide rail', entries)).toBe(false)

  state.settingsSearchQuery = 'auto-hide rail'
  render(
    <ExperimentalPane
      settings={getDefaultSettings('/fixture-home')}
      updateSettings={vi.fn()}
      optInOnlyExperimentRows={experimentVisibility}
    />
  )
  expect(screen.queryByRole('switch', { name: /rail/i })).toBeNull()
})
