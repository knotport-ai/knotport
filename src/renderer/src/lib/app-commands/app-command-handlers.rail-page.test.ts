// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { APP_RAIL_DESTINATION_IDS } from '@/components/app-rail/app-rail-layout'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { createAppCommandHandlers, type AppShortcutState } from './app-command-handlers'

// Invariant: with the rail on, a rail page hides the workspace list, so the list commands must first return to
// Workspaces with the list showing, writing nothing else, and only then act.

const OPEN_PAGE: Record<(typeof APP_RAIL_DESTINATION_IDS)[number], (s: AppState) => void> = {
  tasks: (s) => s.openTaskPage(),
  automations: (s) => s.openAutomationsPage(),
  artifacts: (s) => s.openArtifactsPage(),
  skills: (s) => s.openSkillsPage()
}

const initial = useAppStore.getState()

function handlers(): Map<string, () => boolean> {
  const s = useAppStore.getState()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the list command under test reads only activeView/workspaceChromeActive and calls actions.toggleSidebar, which is the store's own; the rest of the shortcut actions are never reached.
  const state = {
    activeView: s.activeView,
    activeWorktreeId: s.activeWorktreeId,
    actions: { toggleSidebar: () => useAppStore.getState().toggleSidebar() },
    creationLayoutActive: false,
    floatingWorkspaceShortcutsActive: false,
    floatingTerminalOpen: false,
    floatingVisibleTabCount: 0,
    keybindings: s.keybindings,
    openFloatingWorkspaceMaximized: () => {},
    pluginCommands: [],
    setFloatingTerminalOpen: () => {},
    terminalShortcutPolicy: undefined,
    workspaceChromeActive: false
  } as unknown as AppShortcutState
  return createAppCommandHandlers(state, undefined, 'app', true)
}

function setUp(railOn: boolean, sidebarOpen: boolean): void {
  useAppStore.setState({
    settings: {
      ...(initial.settings ?? getDefaultSettings('/fixture-home')),
      experimentalAppRail: railOn
    },
    activeView: 'terminal',
    sidebarOpen,
    sidebarWidth: 312,
    sidebarBody: 'workspaces'
  })
}

beforeEach(() => {
  useAppStore.setState(initial, true)
})
afterEach(() => {
  useAppStore.setState(initial, true)
})

it('on a rail page the list commands return to Workspaces with the list showing before acting', () => {
  for (const id of APP_RAIL_DESTINATION_IDS) {
    for (const savedOpen of [true, false]) {
      setUp(true, savedOpen)
      OPEN_PAGE[id](useAppStore.getState())
      expect(useAppStore.getState().activeView).toBe(id)
      expect(handlers().get('sidebar.left.toggle')?.()).toBe(true)
      expect(useAppStore.getState()).toMatchObject({
        activeView: 'terminal',
        sidebarBody: 'workspaces',
        sidebarOpen: true,
        sidebarWidth: 312
      })
    }
  }
})

it('elsewhere the list commands keep their behavior', () => {
  // On a rail page, a legacy disabled preference cannot prevent returning to the list.
  setUp(true, true)
  handlers().get('sidebar.left.toggle')?.()
  expect(useAppStore.getState()).toMatchObject({ activeView: 'terminal', sidebarOpen: false })

  setUp(false, true)
  useAppStore.getState().openTaskPage()
  handlers().get('sidebar.left.toggle')?.()
  expect(useAppStore.getState()).toMatchObject({ activeView: 'terminal', sidebarOpen: true })

  // The Workspace board was removed, so nothing claims its command.
  expect(handlers().has('workspace.openBoard')).toBe(false)
})
