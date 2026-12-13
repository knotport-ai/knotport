import { expect, it } from 'vitest'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { sanitizeHydratedActiveView } from '@/store/slices/ui/ui-slice-hydration-sanitizers'
import { APP_RAIL_DESTINATION_IDS, selectShownRailDestinationsKey } from './app-rail-destinations'

const shownWith = (overrides: Partial<NonNullable<AppState['settings']>>): string[] =>
  selectShownRailDestinationsKey({
    settings: { ...getDefaultSettings('/fixture-home'), ...overrides }
  }).split(',')

it('never includes Plugins on the rail even when legacy showPluginsButton is enabled', () => {
  expect(APP_RAIL_DESTINATION_IDS).not.toContain('plugins')
  expect(shownWith({})).not.toContain('plugins')
  expect(shownWith({ showPluginsButton: undefined })).not.toContain('plugins')
  expect(shownWith({ showPluginsButton: true })).not.toContain('plugins')
})

it('sanitizes persisted activeView === plugins to terminal and guards openPluginsPage', () => {
  expect(sanitizeHydratedActiveView('plugins', true)).toBe('terminal')
  expect(sanitizeHydratedActiveView('plugins', false)).toBe('terminal')

  useAppStore.setState({ activeView: 'terminal' })
  useAppStore.getState().openPluginsPage()
  expect(useAppStore.getState().activeView).toBe('terminal')
})
