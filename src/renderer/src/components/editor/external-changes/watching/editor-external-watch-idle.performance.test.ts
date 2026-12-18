// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useEditorExternalWatch } from '@/hooks/useEditorExternalWatch'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTab } from '@/store/terminals/testing/terminal-tab.test-fixture'
import {
  isWorktreeCatchUpPayload,
  KNOTPORT_WORKTREE_FILE_CHANGE_EVENT
} from '@/runtime/files/watching/worktree-file-change-event'

const initial = useAppStore.getState()
const originalApi = window.api
const refreshed: string[] = []
function onChange(event: WindowEventMap[typeof KNOTPORT_WORKTREE_FILE_CHANGE_EVENT]): void {
  if (isWorktreeCatchUpPayload(event.detail.payload)) {
    refreshed.push(event.detail.payload.worktreePath)
  }
}

afterEach(() => {
  cleanup()
  window.removeEventListener(KNOTPORT_WORKTREE_FILE_CHANGE_EVENT, onChange)
  Object.assign(window, { api: originalApi })
  useAppStore.setState(initial, true)
  vi.useRealTimers()
})

it('suspends recent and deleted tabs, catches up only the waking root and releases on completion', async () => {
  vi.useFakeTimers()
  const held = new Set<string>()
  Object.assign(window, {
    api: {
      ...originalApi,
      gh: {},
      fs: {
        ...originalApi?.fs,
        watchWorktree: async ({ worktreePath }: { worktreePath: string }) => {
          held.add(worktreePath)
        },
        unwatchWorktree: async ({ worktreePath }: { worktreePath: string }) => {
          held.delete(worktreePath)
        },
        onFsChanged: () => () => {},
        findSymlinkBelowRoot: async () => null,
        exists: async () => true
      }
    }
  })
  window.addEventListener(KNOTPORT_WORKTREE_FILE_CHANGE_EVENT, onChange)
  const trees = Array.from({ length: 10 }, (_, i) =>
    makeWorktree({ id: `repo::${i}`, repoId: 'repo', path: `/work/${i}` })
  )
  const [first, second, third] = trees
  useAppStore.setState({
    activeWorktreeId: first.id,
    rightSidebarOpen: false,
    repos: [{ id: 'repo', path: '/work', displayName: 'repo', badgeColor: '', addedAt: 0 }],
    worktreesByRepo: { repo: trees },
    tabsByWorktree: { [third.id]: [makeTab({ id: 'worker', worktreeId: third.id })] },
    lastVisitedAtByWorktreeId: Object.fromEntries(trees.map((tree, i) => [tree.id, 10 - i])),
    openFiles: trees
      .filter((tree) => tree !== third)
      .map(({ id, path }) => ({
        id,
        worktreeId: id,
        filePath: `${path}/app.ts`,
        relativePath: 'app.ts',
        language: 'typescript',
        isDirty: false,
        mode: 'edit',
        externalMutation: id === second.id ? 'deleted' : undefined
      }))
  })
  const { unmount } = renderHook(() => useEditorExternalWatch())
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  expect([...held]).toEqual([first.path])
  await act(async () => {
    useAppStore.setState({ activeWorktreeId: second.id })
  })
  expect([...held]).toEqual([second.path])
  expect(refreshed).toEqual([second.path])
  const agent = (state: 'working' | 'waiting' | 'done') =>
    useAppStore
      .getState()
      .setAgentStatus('worker:1', { state, prompt: 'edit' }, undefined, undefined, {
        tabId: 'worker',
        worktreeId: third.id
      })
  await act(async () => {
    agent('working')
  })
  expect([...held]).toEqual([second.path, third.path])
  expect(refreshed).toEqual([second.path, third.path])
  await act(async () => {
    agent('waiting')
  })
  expect([...held]).toEqual([second.path])
  await act(async () => {
    agent('working')
  })
  expect([...held]).toEqual([second.path, third.path])
  await act(async () => {
    agent('done')
  })
  expect([...held]).toEqual([second.path])
  unmount()
  expect([...held]).toEqual([])
})
