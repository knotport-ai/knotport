import { expect, it } from 'vitest'
import {
  APP_RAIL_WIDTH,
  APP_RAIL_DESTINATION_IDS,
  selectWorkspaceListOpen
} from './app-rail-layout'

it('reserves the docked rail whether the list is open or collapsed', () => {
  expect(APP_RAIL_WIDTH).toBe(56)
  expect(selectWorkspaceListOpen({ activeView: 'terminal', sidebarOpen: false })).toBe(false)
  expect(selectWorkspaceListOpen({ activeView: 'terminal', sidebarOpen: true })).toBe(true)
  for (const activeView of APP_RAIL_DESTINATION_IDS) {
    expect(selectWorkspaceListOpen({ activeView, sidebarOpen: true })).toBe(false)
  }
})
