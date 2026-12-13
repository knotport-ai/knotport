import { it, expect } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/knotport-profiles/constants'
import { createInitialHomeWorkspaceState } from './initial-home-workspace'

it('opens Chat without activating the home folder or waiting for the retired setup wizard', () => {
  const state = getDefaultPersistedState('/home/test')
  const fresh = createInitialHomeWorkspaceState(state)
  expect(fresh.repos).toHaveLength(1)
  expect(fresh.workspaceSession.activeWorktreeId).toBeNull()
  expect(fresh.workspaceSession.activeRepoId).toBeNull()
  expect(fresh.workspaceSession.tabsByWorktree).toEqual({})
  expect(fresh.ui.rightSidebarOpen).toBe(false)
  expect(fresh.onboarding.closedAt).toEqual(expect.any(Number))
  expect(fresh.onboarding.outcome).toBe('dismissed')
  expect(state.onboarding.closedAt).toBeNull()
})

it('retains the folder workspace when bots are disabled', () => {
  const state = getDefaultPersistedState('/home/test')
  state.settings.botsEnabled = false
  const fresh = createInitialHomeWorkspaceState(state)
  expect(fresh.workspaceSession.activeRepoId).toBe(fresh.repos[0].id)
  expect(fresh.workspaceSession.activeWorktreeId).toBeTruthy()
  expect(fresh.onboarding).toEqual(state.onboarding)
})
