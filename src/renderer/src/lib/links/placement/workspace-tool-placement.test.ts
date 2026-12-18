import { it, expect } from 'vitest'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { workspaceToolPlacement } from './workspace-tool-placement'

function fixture() {
  const chat: Tab = {
    id: 'chat',
    groupId: 'main',
    entityId: 's',
    contentType: 'agent-session',
    worktreeId: 'w',
    label: 'Home',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 0
  }
  const group: TabGroup = { id: 'main', worktreeId: 'w', activeTabId: 'chat', tabOrder: ['chat'] }
  return {
    groupsByWorktree: { w: [group] },
    unifiedTabsByWorktree: { w: [chat] },
    activeGroupIdByWorktree: { w: 'main' },
    layoutByWorktree: { w: { type: 'leaf', groupId: 'main' } as const }
  }
}

it('plans a side tool without allocating a group or changing the selected chat', () => {
  const state = fixture()
  expect(workspaceToolPlacement(state, 'w')).toEqual({
    split: { sourceGroupId: 'main', splitDirection: 'right' }
  })
  expect(workspaceToolPlacement(state, 'w', 'main', 'down')).toEqual({
    split: { sourceGroupId: 'main', splitDirection: 'down' }
  })
  expect(state).toEqual(fixture())
})

it('keeps an existing dock on the right, including new tools requested from the dock itself', () => {
  const base = fixture()
  const state = {
    ...base,
    layoutByWorktree: {
      w: {
        type: 'split',
        direction: 'horizontal',
        first: base.layoutByWorktree.w,
        second: { type: 'leaf', groupId: 'tools' }
      } as const
    }
  }
  state.groupsByWorktree.w.push({
    id: 'tools',
    activeTabId: 'web',
    tabOrder: ['web'],
    worktreeId: 'w'
  })
  state.unifiedTabsByWorktree.w.push({
    ...state.unifiedTabsByWorktree.w[0],
    id: 'web',
    groupId: 'tools',
    contentType: 'browser'
  })
  expect(workspaceToolPlacement(state, 'w', 'main')).toEqual({ targetGroupId: 'tools' })
  expect(workspaceToolPlacement(state, 'w', 'tools', 'right')).toEqual({ targetGroupId: 'tools' })
})

it('leaves a normal shell in its own group and never creates an orphan from a stale id', () => {
  const state = fixture()
  state.unifiedTabsByWorktree.w[0].contentType = 'terminal'
  expect(workspaceToolPlacement(state, 'w', 'main')).toEqual({ targetGroupId: 'main' })
  expect(workspaceToolPlacement(state, 'w', 'stale', 'right').split).toBeUndefined()
})
