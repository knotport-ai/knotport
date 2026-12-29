// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearAsyncCache } from '@/hooks/use-cached-async'
import { useAppStore } from '@/store'
import { makeRepo } from '../../../activity/threads/activity-thread-projection.test-fixture'
import { EphemeralVmsPane, recipeCatalog } from './EphemeralVmsPane'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('../../../skills/setup/AgentSkillSetupPanel', () => ({ AgentSkillSetupPanel: () => null }))
vi.mock('@/hooks/skills/discovery/useInstalledAgentSkills', () => ({
  GLOBAL_AGENT_SKILL_SOURCE_KINDS: [],
  useInstalledAgentSkill: () => ({
    installed: true,
    loading: false,
    error: null,
    refresh: () => {}
  })
}))
vi.mock('@/hooks/skills/runtime/useActiveProjectSkillRuntime', () => ({
  useActiveProjectSkillRuntime: () => ({ discoveryTarget: undefined })
}))

const initial = useAppStore.getState()
const openModal = vi.fn()
const listRecipeCatalog = vi.fn(async () => [
  {
    repoId: 'app',
    repoName: 'app',
    repoPath: '/repos/app',
    recipes: [{ id: 'cloud-dev', name: 'Cloud dev', create: './create.sh' }],
    diagnostics: []
  }
])

beforeEach(async () => {
  clearAsyncCache(recipeCatalog)
  vi.stubGlobal('api', {
    ephemeralVm: { listRecipeCatalog, listCredentialEnvNames: async () => [] }
  })
  useAppStore.setState({ openModal, repos: [makeRepo('app', 'app')] })
  render(<EphemeralVmsPane />)
  await act(async () => {})
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const use = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'Use in workspace' }))
  await act(async () => {})
}

it('starts a workspace on a recipe', async () => {
  await use()
  expect(openModal).toHaveBeenCalledWith('new-workspace-composer', {
    initialRepoId: 'app',
    initialEphemeralVmRecipeId: 'cloud-dev',
    telemetrySource: 'settings'
  })
})

it('opens nothing for a recipe whose project was removed since it was listed', async () => {
  // Removed elsewhere, with the list from before still on the page.
  act(() => useAppStore.setState({ repos: [] }))
  listRecipeCatalog.mockResolvedValueOnce([])
  await use()
  expect(openModal).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith('This project is no longer in Knotport.')
  expect(screen.queryByRole('button', { name: 'Use in workspace' })).toBeNull()
})
