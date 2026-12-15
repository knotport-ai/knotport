import { afterEach, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import { WorkerStartParams } from '../../../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'
import { workerSessionSandbox } from '../../../../../terminal/launch/terminal-create-options'
import { startWorker } from '../worker-start-method'
import { createWorkerReleaseFixture, isStartReceipt } from '../release/worker-release.test-fixture'

const repo: Repo = {
  id: 'repo',
  path: '/fixture/repo',
  displayName: 'Fixture',
  badgeColor: '',
  addedAt: 0,
  gitRemoteIdentity: {
    canonicalKey: 'github.com/fixture/repo',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/fixture/repo'
  }
}

afterEach(() => vi.restoreAllMocks())

it.each([true, false])('checks host authorization at worker start (owner: %s)', async (owner) => {
  const { db, runtime } = createWorkerReleaseFixture()
  try {
    vi.mocked(runtime.showManagedTerminalWorkspace).mockResolvedValue(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: launch consumes the workspace ID and repo ID from this fixture.
      { id: 'repo::worktree', repoId: repo.id } as never
    )
    vi.spyOn(runtime, 'requireStore').mockReturnValue(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker scope only reads getRepoForHost from this fixture.
      { getRepoForHost: (id: string) => (id === repo.id ? repo : undefined) } as never
    )
    const params = WorkerStartParams.parse({
      from: 'term_coord',
      worktree: 'id:repo::worktree',
      spec: 'fixture worker',
      agent: 'claude',
      githubWorkerScope: { source: 'desktop', repoId: repo.id }
    })
    const receipt = await startWorker(
      params,
      owner ? { runtime, caller: { kind: 'desktop' }, callerScope: { kind: 'owner' } } : { runtime }
    )
    expect(isStartReceipt(receipt)).toBe(true)
    if (!isStartReceipt(receipt)) {
      throw new Error('Missing worker start receipt')
    }
    expect(receipt.state).toBe('ready')
    const options = vi.mocked(runtime.createTerminal).mock.calls[0]?.[1]?.[workerSessionSandbox]
    expect(options?.sessionId).toBe(receipt.dispatchId)
    if (owner) {
      expect(options?.githubWorkerAuthority).toMatchObject({
        dispatchId: receipt.dispatchId,
        repository: { repoId: repo.id, repository: 'fixture/repo' }
      })
    } else {
      expect(options?.githubWorkerAuthority).toBeUndefined()
    }
  } finally {
    db.close()
  }
})
