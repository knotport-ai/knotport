// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { GitHubWorkItem } from '../../../../shared/github/work-items/work-item-types'
import { TaskPageProjectsEmptyState } from './TaskPageProjectsEmptyState'
import { TaskPageGitHubList } from './github/listing/List'
import { GITHUB_PR_TASK_GRID_CLASS } from './task-page-source-context'
import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'

vi.mock('./github/pull-requests/ReviewCell', () => ({
  PRReviewCell: () => <span data-testid="pr-review-cell" />
}))
vi.mock('./github/pull-requests/ChecksCell', () => ({
  PRChecksCell: () => <span data-testid="pr-checks-cell" />
}))
vi.mock('./github/pull-requests/MergeCell', () => ({
  PRMergeCell: () => <span data-testid="pr-merge-cell" />
}))
vi.mock('./github/listing/RowActions', () => ({
  PRRowActions: () => <span data-testid="pr-row-actions" />,
  IssueMoreActions: () => <span data-testid="issue-more-actions" />
}))
vi.mock('./github/listing/AssigneesCell', () => ({
  GHAssigneesCell: () => <span data-testid="gh-assignees-cell" />
}))
vi.mock('./github/issue-status/StatusCell', () => ({
  GHStatusCell: () => <span data-testid="gh-status-cell" />
}))

function makeRepo(overrides: Partial<Repo> & { id: string; displayName: string }): Repo {
  return {
    path: `/workspace/${overrides.displayName}`,
    badgeColor: '#0f766e',
    repoIcon: { type: 'lucide', name: 'Rocket' },
    kind: 'git',
    addedAt: 1,
    ...overrides
  }
}

function makeWorkItem(
  overrides: Partial<GitHubWorkItem> & { id: string; number: number; repoId: string; title: string }
): GitHubWorkItem {
  return {
    type: 'pr',
    state: 'open',
    url: `https://github.com/acme/repo/pull/${overrides.number}`,
    author: 'alice',
    labels: [],
    updatedAt: '2026-12-10T12:00:00.000Z',
    ...overrides
  }
}

function createGitHubListModel(
  overrides: Partial<TaskPageComposerActionsModel>
): TaskPageComposerActionsModel {
  return {
    repos: [],
    allWorktrees: [],
    selectedRepos: [],
    taskPickerGroups: [],
    githubEmptyState: {
      title: 'No matching GitHub work',
      description: 'Change the query or clear it.'
    },
    githubListPending: false,
    tasksError: null,
    failedCount: 0,
    githubUnavailable: false,
    githubResumeContextKey: 'ctx',
    pages: [[]],
    currentPage: 0,
    setCurrentPage: vi.fn(),
    currentPageRef: { current: 0 },
    githubListScrollRef: { current: null },
    githubListScrollTopRef: { current: 0 },
    pendingGithubScrollRestoreRef: { current: null },
    githubListRestoreWriteRef: { current: null },
    loadingTargetPage: null,
    githubListRevalidating: false,
    taskListPositionRef: { current: null },
    perRepoSourceState: [],
    unresolvedSourceRepos: [],
    retryingSourceKeys: new Set(),
    handleRetryIssuesFetch: vi.fn(),
    activeGithubTaskKind: 'prs',
    filteredWorkItems: [],
    softHiddenVisibleCount: 0,
    showGitHubTaskSkeletons: false,
    showPRManagementColumns: true,
    githubTaskGridClass: GITHUB_PR_TASK_GRID_CLASS,
    totalPages: 1,
    handleLoadNextPage: vi.fn(),
    openGitHubDetailPage: vi.fn(),
    githubWorkItemMutation: {} as TaskPageComposerActionsModel['githubWorkItemMutation'],
    ensurePRChecksLoaded: vi.fn(),
    handleUseWorkItem: vi.fn(),
    handleOpenOrUseGitHubWorkItem: vi.fn(),
    handleLaunchAddProjectAction: vi.fn(),
    ...overrides
  } as TaskPageComposerActionsModel
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ repos: [] })
})

describe('TaskPageProjectsEmptyState (Option P2)', () => {
  it('renders centered title, subtitle, and 3 pill buttons that dispatch clone, browse, and create actions', () => {
    const onLaunchAction = vi.fn()
    render(<TaskPageProjectsEmptyState onLaunchAction={onLaunchAction} />)

    expect(screen.getByText('No projects added yet')).toBeTruthy()
    expect(
      screen.getByText(
        'Add a GitHub or local project so Knotport can list PRs, Issues, and Projects.'
      )
    ).toBeTruthy()

    const cloneBtn = screen.getByRole('button', { name: 'Clone GitHub' })
    const localBtn = screen.getByRole('button', { name: 'Local folder' })
    const newBtn = screen.getByRole('button', { name: 'New project' })

    expect(cloneBtn.getAttribute('data-variant')).toBe('default')
    expect(cloneBtn.getAttribute('data-size')).toBe('pill')
    expect(localBtn.getAttribute('data-variant')).toBe('secondary-pill')
    expect(localBtn.getAttribute('data-size')).toBe('pill')
    expect(newBtn.getAttribute('data-variant')).toBe('secondary-pill')
    expect(newBtn.getAttribute('data-size')).toBe('pill')

    expect(cloneBtn.querySelector('svg')).toBeTruthy()
    expect(localBtn.querySelector('svg')).toBeTruthy()
    expect(newBtn.querySelector('svg')).toBeTruthy()

    fireEvent.click(cloneBtn)
    fireEvent.click(localBtn)
    fireEvent.click(newBtn)

    expect(onLaunchAction).toHaveBeenNthCalledWith(1, 'clone')
    expect(onLaunchAction).toHaveBeenNthCalledWith(2, 'browse')
    expect(onLaunchAction).toHaveBeenNthCalledWith(3, 'create')
  })
})

describe('TaskPageGitHubList onboarding and synced row RepoMark badges', () => {
  it('shows P2 empty state when no projects exist and dispatches actions', () => {
    const handleLaunchAddProjectAction = vi.fn()
    const model = createGitHubListModel({
      taskPickerGroups: [],
      handleLaunchAddProjectAction
    })

    render(
      <TooltipProvider>
        <TaskPageGitHubList model={model} />
      </TooltipProvider>
    )

    expect(screen.getByText('No projects added yet')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clone GitHub' }))
    fireEvent.click(screen.getByRole('button', { name: 'Local folder' }))
    fireEvent.click(screen.getByRole('button', { name: 'New project' }))

    expect(handleLaunchAddProjectAction.mock.calls).toEqual([['clone'], ['browse'], ['create']])
  })

  it('renders a single synced colored RepoMark beside each PR and Issue ID without duplicate row icons', () => {
    const repoA = makeRepo({
      id: 'repo-a',
      displayName: 'knotport',
      badgeColor: '#0f766e',
      repoIcon: { type: 'lucide', name: 'Rocket' }
    })
    const repoB = makeRepo({
      id: 'repo-b',
      displayName: 'kordi',
      badgeColor: '#4338ca',
      repoIcon: { type: 'lucide', name: 'Sparkles' }
    })
    useAppStore.setState({ repos: [repoA, repoB] })

    const prItem = makeWorkItem({
      id: 'pr-142',
      type: 'pr',
      number: 142,
      repoId: 'repo-a',
      title: 'Sync repo icon badges'
    })
    const issueItem = makeWorkItem({
      id: 'issue-89',
      type: 'issue',
      number: 89,
      repoId: 'repo-b',
      title: 'Add project onboarding empty state'
    })

    const model = createGitHubListModel({
      repos: [repoA, repoB],
      selectedRepos: [repoA, repoB],
      taskPickerGroups: [
        { projectKey: 'a', repo: repoA, sources: [repoA] },
        { projectKey: 'b', repo: repoB, sources: [repoB] }
      ],
      filteredWorkItems: [prItem, issueItem]
    })

    const { container } = render(
      <TooltipProvider>
        <TaskPageGitHubList model={model} />
      </TooltipProvider>
    )

    expect(screen.queryByText('No projects added yet')).toBeNull()

    const rows = container.querySelectorAll('[role="button"]')
    expect(rows).toHaveLength(2)

    const firstRow = rows[0] as HTMLElement
    const firstMark = firstRow.querySelector('[data-row-repo-mark="repo-a"]') as HTMLElement | null
    expect(firstMark).not.toBeNull()
    expect(firstMark?.getAttribute('title')).toBe('knotport')
    expect(firstRow.querySelectorAll('[data-row-repo-mark]')).toHaveLength(1)
    expect(within(firstRow).getByText('#142')).toBeTruthy()
    expect(within(firstRow).getByText('knotport')).toBeTruthy()
    // Ensure colored lucide glyph inherits the repo badge color.
    const firstSvg = firstMark?.querySelector('svg') as SVGElement | null
    expect(firstSvg).not.toBeNull()
    expect(firstSvg?.style.color).toBeTruthy()

    const secondRow = rows[1] as HTMLElement
    const secondMark = secondRow.querySelector(
      '[data-row-repo-mark="repo-b"]'
    ) as HTMLElement | null
    expect(secondMark).not.toBeNull()
    expect(secondMark?.getAttribute('title')).toBe('kordi')
    expect(secondRow.querySelectorAll('[data-row-repo-mark]')).toHaveLength(1)
    expect(within(secondRow).getByText('#89')).toBeTruthy()
    expect(within(secondRow).getByText('kordi')).toBeTruthy()
  })

  it('shows "No GitHub work yet" for issues, PR, and review presets even when activeTaskPreset is null', () => {
    const repoA = makeRepo({ id: 'repo-a', displayName: 'knotport' })
    const cases: {
      activeTaskPreset: TaskPageComposerActionsModel['activeTaskPreset']
      appliedTaskSearch: string
    }[] = [
      { activeTaskPreset: 'issues', appliedTaskSearch: 'is:issue is:open' },
      { activeTaskPreset: 'prs', appliedTaskSearch: 'is:pr is:open' },
      { activeTaskPreset: 'review', appliedTaskSearch: 'review-requested:@me is:pr is:open' },
      { activeTaskPreset: null, appliedTaskSearch: 'is:pr is:open' },
      { activeTaskPreset: null, appliedTaskSearch: 'review-requested:@me is:pr is:open' },
      { activeTaskPreset: null, appliedTaskSearch: 'assignee:@me is:issue is:open' }
    ]

    for (const testCase of cases) {
      const model = createGitHubListModel({
        repos: [repoA],
        selectedRepos: [repoA],
        taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
        activeTaskPreset: testCase.activeTaskPreset,
        appliedTaskSearch: testCase.appliedTaskSearch,
        filteredWorkItems: []
      })

      render(
        <TooltipProvider>
          <TaskPageGitHubList model={model} />
        </TooltipProvider>
      )

      expect(screen.getByText('No GitHub work yet')).toBeTruthy()
      expect(screen.queryByText(/No GitHub work matches/)).toBeNull()
      cleanup()
    }
  })

  it('distinguishes picker filters, free-text search, and combined search+filters with matching clear labels', () => {
    const repoA = makeRepo({ id: 'repo-a', displayName: 'knotport' })
    const handleResetGithubTaskSearch = vi.fn()

    // 1. Picker filter only -> "No GitHub work matches these filters" + "Clear filters"
    render(
      <TooltipProvider>
        <TaskPageGitHubList
          model={createGitHubListModel({
            repos: [repoA],
            selectedRepos: [repoA],
            taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
            activeTaskPreset: null,
            appliedTaskSearch: 'is:pr is:open label:bug',
            handleResetGithubTaskSearch,
            filteredWorkItems: []
          })}
        />
      </TooltipProvider>
    )
    expect(screen.getByText('No GitHub work matches these filters')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(handleResetGithubTaskSearch).toHaveBeenCalledTimes(1)
    cleanup()

    // 2. Free text only -> "No GitHub work matches “...”" + "Clear search"
    render(
      <TooltipProvider>
        <TaskPageGitHubList
          model={createGitHubListModel({
            repos: [repoA],
            selectedRepos: [repoA],
            taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
            activeTaskPreset: null,
            appliedTaskSearch: 'is:issue is:open regression',
            handleResetGithubTaskSearch,
            filteredWorkItems: []
          })}
        />
      </TooltipProvider>
    )
    expect(screen.getByText('No GitHub work matches “is:issue is:open regression”')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(handleResetGithubTaskSearch).toHaveBeenCalledTimes(2)
    cleanup()

    // 3. Both picker filter and free text -> "Clear search and filters"
    render(
      <TooltipProvider>
        <TaskPageGitHubList
          model={createGitHubListModel({
            repos: [repoA],
            selectedRepos: [repoA],
            taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
            activeTaskPreset: null,
            appliedTaskSearch: 'is:pr is:open label:bug regression',
            handleResetGithubTaskSearch,
            filteredWorkItems: []
          })}
        />
      </TooltipProvider>
    )
    expect(
      screen.getByText('No GitHub work matches “is:pr is:open label:bug regression”')
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    expect(handleResetGithubTaskSearch).toHaveBeenCalledTimes(3)
  })

  it('shows the zero-sources copy when projects exist but none are selected', () => {
    const repoA = makeRepo({ id: 'repo-a', displayName: 'knotport' })
    const model = createGitHubListModel({
      repos: [repoA],
      selectedRepos: [],
      taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
      githubEmptyState: {
        title: 'No project sources selected',
        description:
          'Select at least one project source in the selector to show issues and pull requests.'
      },
      activeTaskPreset: 'issues',
      appliedTaskSearch: 'is:issue is:open',
      filteredWorkItems: []
    })

    render(
      <TooltipProvider>
        <TaskPageGitHubList model={model} />
      </TooltipProvider>
    )

    expect(screen.getByText('No project sources selected')).toBeTruthy()
    expect(screen.queryByText(/No GitHub work matches/)).toBeNull()
  })

  it('keeps a failed repository’s Try again in place, busy, while it retries', () => {
    const repoA = makeRepo({ id: 'repo-a', displayName: 'knotport' })
    const handleRetryIssuesFetch = vi.fn()
    const model = createGitHubListModel({
      repos: [repoA],
      selectedRepos: [repoA],
      taskPickerGroups: [{ projectKey: 'a', repo: repoA, sources: [repoA] }],
      perRepoSourceState: [
        {
          repoId: 'repo-a',
          repoPath: '/workspace/knotport',
          hostId: 'local',
          sourceKey: 'source-a',
          sources: null,
          error: {
            type: 'network_error',
            message: 'HTTP 502',
            source: { owner: 'acme', repo: 'knotport' }
          }
        }
      ],
      handleRetryIssuesFetch
    })
    const list = (retrying: ReadonlySet<string>): React.JSX.Element => (
      <TooltipProvider>
        <TaskPageGitHubList model={{ ...model, retryingSourceKeys: new Set(retrying) }} />
      </TooltipProvider>
    )

    const { rerender } = render(list(new Set()))
    expect(screen.getByText('Couldn’t load issues from acme/knotport')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(handleRetryIssuesFetch).toHaveBeenCalledWith('source-a')

    rerender(list(new Set(['source-a'])))
    // The label stays while it retries, so the button keeps its width.
    const busy = screen.getByRole('button', { name: 'Try again' })
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.hasAttribute('disabled')).toBe(true)
  })
})
