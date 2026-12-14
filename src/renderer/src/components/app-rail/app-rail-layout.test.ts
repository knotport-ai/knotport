import { expect, it } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import {
  APP_RAIL_WIDTH,
  selectAppRailAutoHide,
  selectAppRailWidth,
  selectWorkspaceListOpen
} from './app-rail-layout'

it('makes the fresh profile explicitly docked', () => {
  const settings = getDefaultSettings('/fixture-home')
  expect(settings.appRailAutoHide).toBe(false)
  expect(selectAppRailWidth({ settings })).toBe(APP_RAIL_WIDTH)
})

it.each([
  [undefined, false],
  [false, false],
  [true, true]
])('lays out an enabled rail with saved auto-hide %s', (savedAutoHide, autoHide) => {
  const settings = { experimentalAppRail: true, appRailAutoHide: savedAutoHide }
  expect(selectAppRailAutoHide({ settings })).toBe(autoHide)
  expect(selectAppRailWidth({ settings })).toBe(autoHide ? 0 : APP_RAIL_WIDTH)
})

it('keeps the rail feature and the workspace list independently hideable', () => {
  const settings = getDefaultSettings('/fixture-home')
  expect(selectAppRailWidth({ settings: { ...settings, experimentalAppRail: false } })).toBe(0)
  expect(selectWorkspaceListOpen({ settings, activeView: 'terminal', sidebarOpen: false })).toBe(
    false
  )
  expect(selectWorkspaceListOpen({ settings, activeView: 'tasks', sidebarOpen: true })).toBe(false)
  expect(selectWorkspaceListOpen({ settings, activeView: 'terminal', sidebarOpen: true })).toBe(
    true
  )
})
