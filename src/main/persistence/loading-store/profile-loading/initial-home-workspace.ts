import { homedir } from 'node:os'
import { isBotsEnabled } from '../../../../shared/bots-switch'
import { createInitialFolderWorkspaceState } from '../../../../shared/folder-workspaces/initial-folder-workspace-state'
import type { PersistedState } from '../../../../shared/knotport-profiles/persisted-state-types'
import { createLocalProjectRecord } from '../../../workspaces/catalog/local-project-record'

export function createInitialHomeWorkspaceState(state: PersistedState): PersistedState {
  const home = createLocalProjectRecord({ path: homedir(), kind: 'folder', displayName: '~' })
  const initial = createInitialFolderWorkspaceState(state, home)
  if (!isBotsEnabled(state.settings)) {
    return initial
  }
  // Keep the home folder in Projects. With no active workspace the desktop opens Chat.
  // The retired setup wizard used to release default bot creation when it closed.
  return {
    ...initial,
    workspaceSession: state.workspaceSession,
    ui: { ...state.ui, rightSidebarOpen: false },
    onboarding: {
      ...state.onboarding,
      closedAt: Date.now(),
      outcome: 'dismissed',
      checklist: { ...state.onboarding.checklist, dismissed: true }
    }
  }
}
