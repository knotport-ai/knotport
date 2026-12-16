import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../shared/knotport-profiles/constants'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import {
  maybeAutoRenameBranchOnFirstWork,
  resetFirstWorkBranchRenameState,
  type FirstWorkBranchRenameDeps
} from './first-work-branch-rename'
import { getFirstWorkRetryAvailability } from './first-work-rename-retry'

const git = vi.hoisted(() => ({ branch: 'Team/1216-01' }))
vi.mock('../../git/command-runner/git-exec-file', () => ({
  gitExecFileAsync: vi.fn(async () => ({ stdout: `refs/heads/${git.branch}`, stderr: '' }))
}))
vi.mock('../../git/repositories/git-username', () => ({
  resolveLocalGitUsername: async () => 'user'
}))
vi.mock('../../git/worktrees/checkout/branch-rename', () => ({
  probeBranchUpstream: async () => ({ outcome: 'no-upstream' }),
  resolveUniqueBranchName: async (
    _exec: unknown,
    slug: string,
    compute: (name: string) => string
  ) => compute(slug)
}))
vi.mock('../../text-generation/commit-message-text-generation', () => ({
  resolveCommitMessageSettings: () => ({ ok: true, params: {} }),
  generateBranchNameFromContext: async () => ({ success: true, slug: 'fix-scroll' })
}))
vi.mock('./first-work-generation-target', () => ({
  resolveGenerationTarget: async () => ({ kind: 'local' })
}))

const worktreeId = 'repo::/workspaces/1216-01'
const event = {
  worktreeId,
  paneKey: '',
  tabId: undefined,
  state: 'working',
  prompt: 'Fix scrolling',
  assistantMessage: undefined,
  isReplay: false
}

function setup(displayName: string, owned = true): FirstWorkBranchRenameDeps {
  return {
    readIncarnation: () => 'instance',
    getSettings: () => ({
      ...getDefaultSettings('/home/user'),
      autoRenameBranchFromWork: true,
      branchPrefix: 'custom',
      branchPrefixCustom: 'Team'
    }),
    getRepo: () => ({
      id: 'repo',
      path: '/repo',
      displayName: 'Project',
      addedAt: 1,
      badgeColor: ''
    }),
    getAgentEnvResolvers: () => undefined,
    getCurrentDisplayName: () => displayName,
    canRenameKnotportCreatedBranch: () => owned,
    setDisplayName: vi.fn(),
    renameWorktreeFolder: vi.fn(async () => true),
    setRenameError: vi.fn(),
    resolveWorktreeIdForTab: () => worktreeId,
    onRenamed: vi.fn()
  }
}

describe('first work on a date ID', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetFirstWorkBranchRenameState()
    git.branch = 'Team/1216-01'
  })

  it('offers retry and renames the prefixed branch, display and folder on the first task', async () => {
    const deps = setup('1216-01')
    expect(await getFirstWorkRetryAvailability(worktreeId, 'local', deps)).toMatchObject({
      available: true
    })
    await maybeAutoRenameBranchOnFirstWork(event, deps)
    expect(gitExecFileAsync).toHaveBeenCalledWith(
      ['branch', '-m', 'Team/1216-01', 'Team/fix-scroll'],
      expect.anything()
    )
    expect(deps.setDisplayName).toHaveBeenCalledWith(worktreeId, 'Fix scroll')
    expect(deps.renameWorktreeFolder).toHaveBeenCalledWith(worktreeId, 'fix-scroll')
  })

  it.each(['Release', '1216-02'])('preserves the custom display name %s', async (name) => {
    const deps = setup(name)
    await maybeAutoRenameBranchOnFirstWork(event, deps)
    expect(deps.renameWorktreeFolder).toHaveBeenCalled()
    expect(deps.setDisplayName).not.toHaveBeenCalled()
  })

  it.each([
    ['Team/1216-01', false],
    ['Team/feature', true],
    ['Team/1216-00', true]
  ] as const)('leaves %s alone when ineligible', async (branch, owned) => {
    git.branch = branch
    const deps = setup('Release', owned)
    expect(await getFirstWorkRetryAvailability(worktreeId, 'local', deps)).toMatchObject({
      available: false
    })
    await maybeAutoRenameBranchOnFirstWork(event, deps)
    expect(deps.renameWorktreeFolder).not.toHaveBeenCalled()
    expect(deps.setDisplayName).not.toHaveBeenCalled()
  })
})
