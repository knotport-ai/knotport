// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  listCmdJEmptyQueryProjectResults,
  searchCmdJProjectResults,
  type CmdJRankedProjectSearchResult
} from '@/components/cmd-j/palette-project-results'
import { buildCmdJQuickActionContext } from '@/components/cmd-j/quick-action-context'
import { getCmdJQuickActions } from '@/components/cmd-j/quick-actions'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import * as worktreeActivation from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { useWorktreeJumpPaletteSelectionActions } from './use-worktree-jump-palette-selection-actions'

const initial = useAppStore.getState()

const repo: Repo = {
  id: 'repo-knotport',
  path: '/src/knotport',
  displayName: 'knotport',
  badgeColor: '',
  addedAt: 1
}

afterEach(() => {
  vi.restoreAllMocks()
  useAppStore.setState(initial, true)
})

function buildSelectionHook(revealSidebarRow = vi.fn()) {
  const closeModal = vi.fn()
  const setSelectedItemId = vi.fn()
  const recordFeatureInteraction = vi.fn()
  const focusFallbackSurface = vi.fn()
  const requestBrowserFocus = vi.fn()
  const noopAsync = async (): Promise<void> => {}
  const noop = (): void => {}
  const input: Parameters<typeof useWorktreeJumpPaletteSelectionActions>[0] = {
    visible: true,
    taskItems: [],
    workspaces: [],
    closeModal,
    recordFeatureInteraction,
    skipRestoreFocusRef: { current: false },
    liveQueryRef: { current: '' },
    setSelectedItemId,
    focusFallbackSurface,
    requestBrowserFocus,
    openSettingsTarget: vi.fn(),
    openSettingsPage: vi.fn(),
    buildQuickActionContext: () =>
      buildCmdJQuickActionContext({
        state: useAppStore.getState(),
        activeGroupSnapshot: null,
        openNewBrowserTab: noopAsync,
        openBrowserUrl: noopAsync,
        openNewMarkdownFile: noopAsync,
        openNewTerminalTab: noopAsync,
        openCreateWorkspace: noop,
        deleteActiveWorkspace: noop,
        openAddQuickCommand: noop
      }),
    botScope: { selectAction: vi.fn() }
  }
  const hook = renderHook(() => useWorktreeJumpPaletteSelectionActions(input))
  return { hook, revealSidebarRow, closeModal }
}

describe('Cmd+K repository selection & quick actions', () => {
  it('activates the primary checkout directly without calling revealSidebarRow, or opens new-workspace-composer when 0 checkouts exist', () => {
    const activateSpy = vi
      .spyOn(worktreeActivation, 'activateAndRevealWorkspace')
      .mockReturnValue({ primaryTabId: null })
    const checkout = makeWorktree({
      id: 'repo-knotport::/src/knotport',
      repoId: repo.id,
      path: '/src/knotport',
      displayName: 'main',
      isMainWorktree: true
    })
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [checkout] }
    })

    const projectResult: CmdJRankedProjectSearchResult = {
      id: `project:${repo.id}`,
      kind: 'project',
      title: repo.displayName,
      description: 'Repository',
      rowKey: repo.id,
      repo,
      order: 0,
      keywords: ['knotport'],
      qualityClass: 'exact-intent'
    }

    const { hook, revealSidebarRow, closeModal } = buildSelectionHook()
    hook.result.current.handleSelectItem({
      id: projectResult.id,
      type: 'project-target',
      result: projectResult
    })

    expect(revealSidebarRow).not.toHaveBeenCalled()
    expect(activateSpy).toHaveBeenCalledWith(
      checkout.id,
      expect.objectContaining({ navigationIntent: 'user-open' })
    )
    expect(closeModal).toHaveBeenCalled()

    const openModal = vi.fn()
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [] },
      openModal
    })
    hook.result.current.handleSelectItem({
      id: projectResult.id,
      type: 'project-target',
      result: projectResult
    })
    expect(openModal).toHaveBeenCalledWith(
      'new-workspace-composer',
      expect.objectContaining({ initialRepoId: repo.id, telemetrySource: 'command_palette' })
    )
  })

  it('matches 1-character repository queries, lists empty-query Repositories, and runs Add repository, View changed files, and Browse files', async () => {
    expect(
      searchCmdJProjectResults({
        query: 'k',
        projectGroups: [],
        repos: [repo],
        projects: [],
        projectHostSetups: []
      }).map((r) => r.title)
    ).toEqual(['knotport'])

    expect(
      listCmdJEmptyQueryProjectResults({
        repos: [repo],
        projects: [],
        projectHostSetups: []
      }).map((r) => r.title)
    ).toEqual(['knotport'])

    const openModal = vi.fn()
    const openAllDiffs = vi.fn()
    const openArtifactsPage = vi.fn()
    const setRightSidebarTab = vi.fn()
    const setRightSidebarOpen = vi.fn()
    const checkout = makeWorktree({
      id: 'repo-knotport::/src/knotport',
      repoId: repo.id,
      path: '/src/knotport',
      displayName: 'main'
    })
    useAppStore.setState({
      repos: [repo],
      worktreesByRepo: { [repo.id]: [checkout] },
      activeWorktreeId: checkout.id,
      groupsByWorktree: {
        [checkout.id]: [{ id: 'g-1', worktreeId: checkout.id, activeTabId: null, tabOrder: [] }]
      },
      activeGroupIdByWorktree: { [checkout.id]: 'g-1' },
      gitStatusByWorktree: {
        [checkout.id]: [{ path: 'src/index.ts', status: 'modified', area: 'unstaged' }]
      },
      openModal,
      openAllDiffs,
      openArtifactsPage,
      setRightSidebarTab,
      setRightSidebarOpen
    })

    const actions = getCmdJQuickActions()
    for (const action of actions) {
      expect(action.title).not.toMatch(/^[A-Z]{2,}\b/)
    }

    const noopAsync = async (): Promise<void> => {}
    const noop = (): void => {}
    const ctx = buildCmdJQuickActionContext({
      state: useAppStore.getState(),
      activeGroupSnapshot: null,
      openNewBrowserTab: noopAsync,
      openBrowserUrl: noopAsync,
      openNewMarkdownFile: noopAsync,
      openNewTerminalTab: noopAsync,
      openCreateWorkspace: noop,
      deleteActiveWorkspace: noop,
      openAddQuickCommand: noop
    })
    const openNetwork = actions.find((a) => a.id === 'open-network')
    expect(openNetwork?.title).toBe('Open Network')
    expect(openNetwork?.icon).toBe(KnotportNetworkIcon)
    await openNetwork!.run(ctx)
    expect(openArtifactsPage).toHaveBeenCalledTimes(1)

    await actions.find((a) => a.id === 'add-repository')!.run(ctx)
    expect(openModal).toHaveBeenCalledWith('add-repo')

    await actions.find((a) => a.id === 'view-changed-files')!.run(ctx)
    expect(openAllDiffs).toHaveBeenCalledWith(
      checkout.id,
      checkout.path,
      undefined,
      undefined,
      undefined,
      expect.objectContaining({ placementWorkspaceId: checkout.id, targetGroupId: 'g-1' })
    )

    await actions.find((a) => a.id === 'browse-files')!.run(ctx)
    expect(setRightSidebarTab).toHaveBeenCalledWith('explorer')
    expect(setRightSidebarOpen).toHaveBeenCalledWith(true)
  })
})
