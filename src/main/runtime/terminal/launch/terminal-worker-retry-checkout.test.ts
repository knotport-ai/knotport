import { describe, expect, it, vi } from 'vitest'
import type { ResolvedWorktree } from '../../workspaces/catalog/runtime-worktree-path-identity'
import {
  REPO,
  WORKTREE_ID,
  setupMainOwnedWorkspace
} from '../layout/main-owned-workspace-runtime-fixture'

vi.mock('../../../../shared/workspace-layout/layout-owner-switch', () => ({
  KNOTPORT_LAYOUT_OWNER_IS_MAIN: true
}))

describe('a terminal pinned to the original Setup checkout', () => {
  it('checks the instance again at provider spawn after asynchronous pane admission', async () => {
    const { runtime, session } = await setupMainOwnedWorkspace()
    const store = runtime.requireStore()
    const instanceId = 'original-checkout'
    let catalogInstance = instanceId
    store.peekWorktreeMetaForHost = () => ({ instanceId: catalogInstance }) as never
    const catalogueRow = () =>
      ({
        id: WORKTREE_ID,
        path: REPO.path,
        repoId: REPO.id,
        hostId: 'local',
        instanceId: catalogInstance
      }) as ResolvedWorktree
    // Only Git discovery is stubbed. The launch scope and terminal spawn request are real.
    const catalog = runtime as unknown as {
      resolveGitWorktreeSelector(): Promise<ResolvedWorktree>
    }
    vi.spyOn(catalog, 'resolveGitWorktreeSelector').mockImplementation(async () => catalogueRow())
    const addProvider = vi.fn()
    const spawn = vi.fn(async (request: { onBeforeProviderSpawn?: () => void }) => {
      catalogInstance = 'same-path-replacement'
      request.onBeforeProviderSpawn?.()
      addProvider()
      return { id: 'fixture-provider' }
    })
    runtime.setPtyController({
      spawn,
      write: () => true,
      kill: () => true,
      getForegroundProcess: async () => null
    })
    const before = session().tabsByWorktree[WORKTREE_ID]
    try {
      await expect(
        runtime.createTerminal(`id:${WORKTREE_ID}`, {
          workerRetryCheckout: { worktreeId: WORKTREE_ID, instanceId },
          surfaceOwner: false
        })
      ).rejects.toThrow(/replaced/)
      expect(spawn).toHaveBeenCalledTimes(1)
      expect(addProvider).not.toHaveBeenCalled()
      expect(session().tabsByWorktree[WORKTREE_ID]).toEqual(before)
    } finally {
      vi.restoreAllMocks()
    }
  })
})
