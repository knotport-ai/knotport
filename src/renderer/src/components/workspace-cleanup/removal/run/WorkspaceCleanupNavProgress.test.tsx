// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceCleanupCandidate } from '../../../../../../shared/workspace-cleanup/workspace-cleanup'
import {
  useWorkspaceCleanupRunStore,
  type WorkspaceCleanupRunRowStatus
} from './workspace-cleanup-run-store'
import { WorkspaceCleanupNavProgress } from './WorkspaceCleanupNavProgress'

afterEach(() => {
  cleanup()
  useWorkspaceCleanupRunStore.setState({ run: null })
})

const CANDIDATE: WorkspaceCleanupCandidate = {
  worktreeId: 'repo::/repo/ws',
  repoId: 'repo',
  repoName: 'knotport',
  connectionId: null,
  displayName: 'ws',
  branch: 'ws',
  path: '/repo/ws',
  reasons: ['merged'],
  blockers: [],
  lastActivityAt: 0,
  localContext: {
    terminalTabCount: 0,
    cleanEditorTabCount: 0,
    browserTabCount: 0,
    diffCommentCount: 0,
    newestDiffCommentAt: null
  },
  git: { clean: true, upstreamAhead: 0, upstreamBehind: 0, checkedAt: 0 },
  fingerprint: 'ws'
}

function run(...statuses: WorkspaceCleanupRunRowStatus[]): void {
  act(() =>
    useWorkspaceCleanupRunStore.setState({
      run: {
        id: 1,
        rows: statuses.map((status, index) => ({
          identity: `ws-${index}`,
          candidate: CANDIDATE,
          status,
          failure: null,
          attempt: 1
        }))
      }
    })
  )
}

describe('WorkspaceCleanupNavProgress', () => {
  it('keeps its place in the list, silent and still, until a run starts and after it ends', () => {
    render(<WorkspaceCleanupNavProgress />)
    const slot = document.querySelector<HTMLElement>('[data-workspace-cleanup-progress]')
    const expectIdle = (): void => {
      expect(slot?.dataset.workspaceCleanupProgress).toBe('idle')
      expect(slot?.getAttribute('aria-hidden')).toBe('true')
      expect(slot?.hasAttribute('inert')).toBe(true)
      expect(slot?.querySelector('.animate-spin')).toBeNull()
    }
    expectIdle()
    run('deleted', 'deleting', 'waiting')
    expect(slot?.dataset.workspaceCleanupProgress).toBe('running')
    expect(slot?.hasAttribute('aria-hidden')).toBe(false)
    expect(slot?.textContent).toBe('1/3')
    expect(slot?.querySelector('.animate-spin')).not.toBeNull()
    run('deleted', 'deleted', 'failed')
    expectIdle()
  })
})
