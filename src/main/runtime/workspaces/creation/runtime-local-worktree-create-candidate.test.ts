import { worktreeBranchChoiceMeta } from '../../../ipc/worktrees/creation/worktree-branch-name'
import { normalizeRetiredNameRegistryMap } from '../../../persistence/loading-store/project-catalog/retired-name-registry-normalization'
import { mergeWorktree } from '../../../ipc/worktrees/metadata/worktree-metadata-merge'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveRuntimeLocalWorktreeCreateCandidate } from './runtime-local-worktree-create-candidate'
import { getBranchConflictKind } from '../../../git/refs/resolution/repo-branch-conflict'
import { resolveWorktreeCreateDisplayNameMeta } from '../../../ipc/worktrees/creation/worktree-display-name'

vi.mock('../../../git/refs/resolution/repo-branch-conflict', () => ({
  getBranchConflictKind: vi.fn(async (_path: string, branch: string) =>
    branch === 'Team/1216-98' ? 'local' : branch === 'Team/1216-99' ? 'remote' : null
  )
}))
vi.mock('../../../github/client/lookup/get-pr-for-branch', () => ({
  getPRForBranch: async () => null
}))
vi.mock('../catalog/runtime-worktree-filesystem', () => ({
  runtimePathExists: async (path: string) => path.endsWith('1216-100')
}))

describe('generated worktree creation', () => {
  it('protects explicit date IDs from first-task rename, including overrides', () => {
    const branch = 'Team/0105-01'
    expect(worktreeBranchChoiceMeta({ nameWasGenerated: true }, branch)).toEqual({})
    expect(worktreeBranchChoiceMeta({}, branch)).toEqual({ branchNameIsUserChosen: true })
    expect(
      worktreeBranchChoiceMeta({ nameWasGenerated: true, branchNameOverride: branch }, branch)
    ).toEqual({ branchNameIsUserChosen: true })
  })

  it('loads existing worktrees and older retired-name records without renaming them', () => {
    const legacy = 'barracuda-208'
    const path = join('/workspaces', legacy)
    const branch = `refs/heads/${legacy}`
    expect(
      mergeWorktree(
        'repo',
        { path, branch, head: '', isBare: false, isMainWorktree: false },
        undefined
      )
    ).toMatchObject({ path, branch, displayName: legacy })
    expect(normalizeRetiredNameRegistryMap({ repo: [legacy, '0105-01'] })).toEqual({
      repo: { exhaustedTiers: 0, names: [legacy, '0105-01'] }
    })
  })

  it('skips local and remote branches, a directory and a concurrent claim with one sequence', async () => {
    const settings = {
      workspaceDir: '/workspaces',
      nestWorkspaces: false,
      branchPrefix: 'custom',
      branchPrefixCustom: 'Team/'
    }
    const result = await resolveRuntimeLocalWorktreeCreateCandidate({
      request: { repoSelector: 'project', name: '1216-98', nameWasGenerated: true },
      repo: { id: 'project', path: '/repo', displayName: 'Project', badgeColor: '', addedAt: 1 },
      settings,
      worktreePathSettings: settings,
      workspaceRoot: settings.workspaceDir,
      username: 'user',
      baseBranch: 'main',
      localWorktreeGitOptions: {},
      pathClaim: { claim: (path) => !path.endsWith('1216-101'), release: () => {} }
    })
    expect(getBranchConflictKind).toHaveBeenCalledWith(
      '/repo',
      'Team/1216-98',
      undefined,
      {},
      undefined
    )
    expect(result).toMatchObject({
      effectiveRequestedName: '1216-102',
      effectiveSanitizedName: '1216-102',
      branchName: 'Team/1216-102',
      worktreePath: join('/workspaces', '1216-102'),
      checkoutExistingBranch: false
    })
    expect(
      resolveWorktreeCreateDisplayNameMeta(
        result.requestedDisplayName,
        result.branchName,
        result.displayNameKind,
        {
          requestedName: result.effectiveRequestedName,
          sanitizedName: result.effectiveSanitizedName
        }
      ).displayName
    ).toBe('1216-102')
  })
})
