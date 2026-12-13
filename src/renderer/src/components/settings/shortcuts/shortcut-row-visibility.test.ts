import { describe, expect, it } from 'vitest'
import { getKeybindingDefinition } from '../../../../../shared/keybindings/definitions'
import type {
  KeybindingActionId,
  KeybindingDefinition,
  KeybindingOverrides,
  TerminalShortcutPolicy
} from '../../../../../shared/keybindings/types'
import { buildShortcutRowVisibility } from './shortcut-row-visibility'

function requireDefinition(id: KeybindingActionId): KeybindingDefinition {
  const definition = getKeybindingDefinition(id)
  if (!definition) {
    throw new Error(`${id} must stay registered`)
  }
  return definition
}

const dashboard = requireDefinition('dashboard.toggle')
const quickOpen = requireDefinition('worktree.quickOpen')
const zoomIn = requireDefinition('zoom.in')
const terminalSearch = requireDefinition('terminal.search')
const terminalCopy = requireDefinition('terminal.copySelection')

function dashboardRow(agentDashboardEnabled: boolean, keybindings: KeybindingOverrides) {
  const { shortcutRows } = buildShortcutRowVisibility({
    groups: [{ title: 'Global', items: [dashboard] }],
    keybindings,
    conflictByAction: new Map(),
    terminalShortcutPolicy: 'knotport-first',
    platform: 'darwin',
    managedBrowserCreationEnabled: true,
    mobileEmulatorCreationEnabled: true,
    agentDashboardEnabled,
    settingsSearchQuery: '',
    shortcutQuery: '',
    shortcutFilter: 'all'
  })
  return shortcutRows.find((row) => row.item.id === 'dashboard.toggle')
}

function visibilityForPolicy(terminalShortcutPolicy: TerminalShortcutPolicy) {
  return buildShortcutRowVisibility({
    groups: [
      { title: 'Global', items: [quickOpen, dashboard] },
      { title: 'Terminal Panes', items: [terminalSearch, terminalCopy] }
    ],
    keybindings: {
      'worktree.quickOpen': ['Mod+Alt+P'],
      'dashboard.toggle': ['Mod+Alt+Shift+J']
    },
    conflictByAction: new Map([['dashboard.toggle', ['Conflicts with another shortcut.']]]),
    terminalShortcutPolicy,
    platform: 'darwin',
    managedBrowserCreationEnabled: true,
    mobileEmulatorCreationEnabled: true,
    agentDashboardEnabled: true,
    settingsSearchQuery: '',
    shortcutQuery: '',
    shortcutFilter: 'all'
  })
}

describe('buildShortcutRowVisibility for the Agent Dashboard row', () => {
  const saved = { 'dashboard.toggle': ['Mod+Alt+Shift+J'] }

  it('lists the editable row while the dashboard is on', () => {
    expect(dashboardRow(true, {})).toMatchObject({ clearOnly: false })
    expect(dashboardRow(true, saved)).toMatchObject({ clearOnly: false, modified: true })
  })

  it('hides the row while off when nothing is saved, so an inert action cannot be bound', () => {
    expect(dashboardRow(false, {})).toBeUndefined()
  })

  it('keeps a saved chord as a clear-only row while off, without a terminal status', () => {
    expect(dashboardRow(false, saved)).toMatchObject({
      clearOnly: true,
      modified: true,
      effective: ['Mod+Alt+Shift+J'],
      terminalStatus: undefined
    })
  })
})

describe('buildShortcutRowVisibility terminal status exceptions and filter counts', () => {
  it('omits redundant terminal status pills under knotport-first', () => {
    const { shortcutRows } = visibilityForPolicy('knotport-first')
    expect(shortcutRows.map((row) => row.terminalStatus)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined
    ])
  })

  it('surfaces terminal status pills only for policy exceptions under terminal-first', () => {
    const { shortcutRows } = visibilityForPolicy('terminal-first')
    const byId = new Map(shortcutRows.map((row) => [row.item.id, row.terminalStatus]))
    expect(byId.get('worktree.quickOpen')).toBeUndefined()
    expect(byId.get('terminal.copySelection')).toBeUndefined()
    expect(byId.get('dashboard.toggle')?.label).toBe('Terminal active')
    expect(byId.get('terminal.search')?.label).toBe('Terminal first')
  })

  it('computes accurate filter counts and narrows groups by local query and filter', () => {
    const base = buildShortcutRowVisibility({
      groups: [
        { title: 'Global', items: [quickOpen, zoomIn, dashboard] },
        { title: 'Terminal Panes', items: [terminalSearch] }
      ],
      keybindings: { 'worktree.quickOpen': ['Mod+Alt+P'] },
      conflictByAction: new Map([['zoom.in', ['Conflicts with another shortcut.']]]),
      terminalShortcutPolicy: 'knotport-first',
      platform: 'darwin',
      managedBrowserCreationEnabled: true,
      mobileEmulatorCreationEnabled: true,
      agentDashboardEnabled: true,
      settingsSearchQuery: '',
      shortcutQuery: '',
      shortcutFilter: 'modified'
    })
    expect(base.filterCounts).toEqual({ all: 4, modified: 1, unassigned: 1, conflicts: 1 })
    expect(base.visibleShortcutCount).toBe(1)
    expect(base.visibleShortcutGroups).toHaveLength(1)
    expect(base.visibleShortcutGroups[0]?.rows.map((row) => row.item.id)).toEqual([
      'worktree.quickOpen'
    ])
  })
})
