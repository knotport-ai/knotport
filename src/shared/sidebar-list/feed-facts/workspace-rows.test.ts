import { describe, expect, it } from 'vitest'
import { WorkspaceRowSchema } from './workspace-rows'

describe('workspace rows from an older host', () => {
  it('keep the workspace and its known links when a link names a provider this build dropped', () => {
    const row = {
      id: 'repo-1::/work/app',
      hostId: 'local',
      repoId: 'repo-1',
      kind: 'git',
      path: '/work/app',
      branch: 'eng-12-fix',
      displayName: 'Fix it',
      isArchived: false,
      isPinned: false,
      isMainWorktree: false,
      lineage: null,
      isUnread: false,
      workspaceStatus: 'in-progress',
      comment: '',
      linkedIssue: 4,
      linkedPR: null,
      linkedLinearIssue: null,
      linkedGitLabMR: null,
      linkedGitLabIssue: null,
      linkedItems: [
        { provider: 'github', type: 'issue', number: 4, url: 'https://github.com/o/r/issues/4' },
        {
          provider: 'jira',
          type: 'issue',
          number: 0,
          identifier: 'ENG-12',
          url: 'https://example.atlassian.net/browse/ENG-12'
        }
      ],
      defaultBranch: false
    }
    const parsed = WorkspaceRowSchema.safeParse(row)
    expect(parsed.success).toBe(true)
    expect(parsed.data?.linkedItems.map((item) => item.provider)).toEqual(['github'])
  })
})
