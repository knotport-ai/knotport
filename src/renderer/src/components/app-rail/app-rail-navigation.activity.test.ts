// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import {
  isActivityPopoverOpen,
  setActivityPopoverOpen
} from '@/components/activity/activity-popover-store'
import { useAppStore } from '@/store/index'
import { activateListRailItem, isListRailItemActive } from './app-rail-navigation'

const initial = useAppStore.getState()

afterEach(() => {
  setActivityPopoverOpen(false)
  useAppStore.setState(initial, true)
})

it('toggles the floating Activity popover without replacing or expanding the left sidebar', () => {
  useAppStore.getState().openAutomationsPage()
  useAppStore.getState().setSidebarOpen(false)
  activateListRailItem(useAppStore, 'activity')

  const state = useAppStore.getState()
  expect(isActivityPopoverOpen()).toBe(true)
  expect(state.activeView).toBe('automations')
  expect(state.sidebarBody).toBe('workspaces')
  expect(state.sidebarOpen).toBe(false)
  expect(isListRailItemActive(state, 'activity')).toBe(true)

  activateListRailItem(useAppStore, 'activity')
  expect(isActivityPopoverOpen()).toBe(false)
  expect(isListRailItemActive(useAppStore.getState(), 'activity')).toBe(false)
})

it('keeps the left sidebar untouched when activating Workspaces alongside the floating Activity popover', () => {
  useAppStore.getState().setSidebarOpen(true)
  activateListRailItem(useAppStore, 'activity')
  expect(isActivityPopoverOpen()).toBe(true)
  expect(useAppStore.getState().sidebarOpen).toBe(true)
  expect(useAppStore.getState().sidebarBody).toBe('workspaces')

  activateListRailItem(useAppStore, 'workspaces')
  expect(useAppStore.getState().sidebarOpen).toBe(false)
})
