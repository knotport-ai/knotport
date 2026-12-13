// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TaskProjectPickerGroup } from '../../../../../shared/work-items/task-repo-selection'
import TaskProjectSourceCombobox from './task-project-source-combobox'
import { TaskPageRepositoryScope } from '../RepositoryScope'
import type { TaskPageComposerActionsModel } from '../use-task-page-composer-actions'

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

function makeGroups(repos: Repo[]): TaskProjectPickerGroup[] {
  return repos.map((repo) => ({
    projectKey: repo.id,
    repo,
    sources: [repo]
  }))
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ repos: [] })
})

describe('TaskProjectSourceCombobox synced RepoMark badges and Add project actions', () => {
  it('renders synced colored RepoMark in single-project trigger pill', () => {
    const repoA = makeRepo({
      id: 'repo-a',
      displayName: 'knotport',
      badgeColor: '#0f766e',
      repoIcon: { type: 'lucide', name: 'Rocket' }
    })
    const repoB = makeRepo({
      id: 'repo-b',
      displayName: 'kordi',
      badgeColor: '#b45309',
      repoIcon: { type: 'lucide', name: 'Sparkles' }
    })
    useAppStore.setState({ repos: [repoA, repoB] })

    render(
      <TaskProjectSourceCombobox
        groups={makeGroups([repoA, repoB])}
        selected={new Set(['repo-a'])}
        onChange={vi.fn()}
        onSelectAll={vi.fn()}
        onAddProjectAction={vi.fn()}
      />
    )

    const trigger = screen.getByRole('combobox')
    expect(within(trigger).getByText('knotport')).toBeTruthy()
    const mark = trigger.querySelector('[data-repo-mark-id="repo-a"]') as HTMLElement | null
    expect(mark).not.toBeNull()
    expect(mark?.querySelector('svg')).not.toBeNull()
  })

  it('renders overlapping RepoMarkStack up to 3 repos in All projects trigger and dropdown rows', () => {
    const repos = [
      makeRepo({ id: 'repo-1', displayName: 'knotport', badgeColor: '#0f766e' }),
      makeRepo({ id: 'repo-2', displayName: 'knotport-server', badgeColor: '#4338ca' }),
      makeRepo({ id: 'repo-3', displayName: 'kordi', badgeColor: '#b45309' }),
      makeRepo({ id: 'repo-4', displayName: 'extra-repo', badgeColor: '#be123c' })
    ]
    useAppStore.setState({ repos })

    render(
      <TaskProjectSourceCombobox
        groups={makeGroups(repos)}
        selected={new Set(repos.map((r) => r.id))}
        onChange={vi.fn()}
        onSelectAll={vi.fn()}
        onAddProjectAction={vi.fn()}
      />
    )

    const trigger = screen.getByRole('combobox')
    expect(within(trigger).getByText('All projects')).toBeTruthy()
    const triggerStack = trigger.querySelector('[data-repo-mark-stack]') as HTMLElement | null
    expect(triggerStack).not.toBeNull()
    expect(triggerStack?.querySelectorAll('[data-repo-mark-id]')).toHaveLength(3)

    fireEvent.click(trigger)

    const allRow = document.querySelector('[data-task-project-all-row]') as HTMLElement | null
    expect(allRow).not.toBeNull()
    expect(allRow?.querySelectorAll('[data-repo-mark-id]')).toHaveLength(3)
    expect(within(allRow!).getByText('4 repos')).toBeTruthy()

    for (const repo of repos) {
      const row = document.querySelector(
        `[data-task-project-row="${repo.id}"]`
      ) as HTMLElement | null
      expect(row).not.toBeNull()
      expect(row?.querySelector(`[data-repo-mark-id="${repo.id}"]`)).not.toBeNull()
      expect(within(row!).getByText(repo.displayName)).toBeTruthy()
    }
  })

  it('closes popover and dispatches Clone, Browse, and Create actions from the Add project section while keeping filter working', () => {
    const repos = [
      makeRepo({ id: 'repo-1', displayName: 'knotport', badgeColor: '#0f766e' }),
      makeRepo({ id: 'repo-2', displayName: 'kordi', badgeColor: '#b45309' })
    ]
    useAppStore.setState({ repos })
    const onAddProjectAction = vi.fn()

    render(
      <TaskProjectSourceCombobox
        groups={makeGroups(repos)}
        selected={new Set(['repo-1', 'repo-2'])}
        onChange={vi.fn()}
        onSelectAll={vi.fn()}
        onAddProjectAction={onAddProjectAction}
      />
    )

    const trigger = screen.getByRole('combobox')

    // Verify filtering narrows projects while keeping Add project actions accessible.
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const filterInput = screen.getByPlaceholderText('Search projects...')
    fireEvent.change(filterInput, { target: { value: 'kordi' } })
    expect(document.querySelector('[data-task-project-row="repo-2"]')).not.toBeNull()
    expect(document.querySelector('[data-task-project-row="repo-1"]')).toBeNull()

    const addSection = document.querySelector(
      '[data-task-project-add-section]'
    ) as HTMLElement | null
    expect(addSection).not.toBeNull()
    expect(within(addSection!).getByText('Add project')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clone from GitHub / URL…' }))
    expect(onAddProjectAction).toHaveBeenLastCalledWith('clone')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Browse local folder…' }))
    expect(onAddProjectAction).toHaveBeenLastCalledWith('browse')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Create new project…' }))
    expect(onAddProjectAction).toHaveBeenLastCalledWith('create')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('TaskPageRepositoryScope quick + Add project button', () => {
  it('renders compact + button with title="Add project" and opens the Add project flow', () => {
    const handleOpenAddProject = vi.fn()
    const handleLaunchAddProjectAction = vi.fn()
    const model = {
      updateSettings: vi.fn().mockResolvedValue(undefined),
      eligibleRepos: [],
      repoSelection: new Set<string>(),
      setRepoSelection: vi.fn(),
      taskPickerGroups: [],
      taskPickerRepos: [],
      getTaskPickerRepoHostLabel: vi.fn(),
      selectedGitHubRepoExternalLink: null,
      taskSource: 'github',
      taskSourceContextSummary: { label: 'GitHub', title: 'GitHub' },
      handleOpenAddProject,
      handleLaunchAddProjectAction
    } as unknown as TaskPageComposerActionsModel

    render(
      <TooltipProvider>
        <TaskPageRepositoryScope model={model} />
      </TooltipProvider>
    )

    const addButton = screen.getByTitle('Add project')
    expect(addButton.tagName).toBe('BUTTON')
    fireEvent.click(addButton)
    expect(handleOpenAddProject).toHaveBeenCalledTimes(1)
  })
})
