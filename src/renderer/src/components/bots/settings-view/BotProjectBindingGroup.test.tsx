// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { Project } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { applyBotUpdates } from '../../../../../shared/rpc-contract/bots-params'
import { BotProjectBindingGroup } from './BotProjectBindingGroup'

vi.mock('@/app-shell/platform/user-agent-platform', () => ({ isMacUserAgent: () => true }))
vi.mock('@/app-shell/platform/web-client-location', () => ({ isLocalDesktopHost: () => true }))

const makeProject = (
  overrides: Partial<Project> & Pick<Project, 'id' | 'displayName'>
): Project => ({
  badgeColor: '#737373',
  sourceRepoIds: [],
  createdAt: 1,
  updatedAt: 1,
  ...overrides
})

const makeBot = (overrides: Partial<Bot> = {}): Bot => ({
  id: 'bot-1',
  name: 'Release bot',
  hostId: 'local',
  folder: 'release-bot',
  folderWorkspaceId: 'fw-release-bot',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides
})

const projects: Project[] = [
  makeProject({
    id: 'proj-knotport',
    displayName: 'Knotport',
    config: {
      secretDeclarations: [
        {
          name: 'NPM_TOKEN',
          description: 'Publishes release packages.'
        }
      ]
    }
  }),
  makeProject({
    id: 'proj-docs',
    displayName: 'Documentation'
  })
]

beforeEach(() => {
  useAppStore.setState({ projects })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ projects: [], repos: [] })
})

describe('BotProjectBindingGroup', () => {
  it('guides the owner to a project chat and lets them turn a saved repository off', () => {
    const repo: Repo = {
      id: 'repo-local',
      path: '/fixture/repo',
      displayName: 'Fixture',
      badgeColor: '#737373',
      addedAt: 1,
      gitRemoteIdentity: {
        canonicalKey: 'github.com/fixture/repo',
        remoteName: 'origin',
        remoteUrl: 'https://github.com/fixture/repo'
      }
    }
    useAppStore.setState({
      projects: [{ ...projects[0]!, sourceRepoIds: [repo.id, 'remote'] }, projects[1]!],
      repos: [
        repo,
        { ...repo, id: 'remote', executionHostId: 'runtime:test' },
        { ...repo, id: 'outside' }
      ]
    })
    const update = vi.fn(async () => null)
    const { rerender } = render(<BotProjectBindingGroup bot={makeBot()} update={update} />)
    expect(screen.queryByText('GitHub issues')).toBeNull()
    rerender(
      <BotProjectBindingGroup bot={makeBot({ projectId: 'proj-knotport' })} update={update} />
    )
    expect(screen.getByText('GitHub issues')).toBeTruthy()
    expect(
      screen.getByText('To use GitHub CLI, open a chat in the repository’s project.')
    ).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'GitHub issues' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear saved repository' })).toBeNull()
    const configured = makeBot({
      projectId: 'proj-knotport',
      projectGitHubIssueRepo: {
        projectId: 'proj-knotport',
        repoId: repo.id,
        repository: 'fixture/repo'
      }
    })
    rerender(<BotProjectBindingGroup bot={configured} update={update} />)
    expect(screen.getByText('Saved repository: fixture/repo')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear saved repository' }))
    expect(update).toHaveBeenLastCalledWith({ projectGitHubIssueRepo: null })
    const cleared = applyBotUpdates(configured, { projectGitHubIssueRepo: null })
    rerender(<BotProjectBindingGroup bot={cleared} update={update} />)
    expect(screen.getByText('Off')).toBeTruthy()

    rerender(<BotProjectBindingGroup bot={{ ...cleared, agent: 'codex' }} update={update} />)
    fireEvent.click(screen.getByRole('combobox', { name: 'GitHub issues' }))
    expect(screen.getAllByRole('option').map(({ textContent }) => textContent)).toEqual([
      'Off',
      'fixture/repo'
    ])
    fireEvent.click(screen.getByRole('option', { name: 'fixture/repo' }))
    expect(update).toHaveBeenLastCalledWith({
      projectGitHubIssueRepo: {
        projectId: 'proj-knotport',
        repoId: repo.id,
        repository: 'fixture/repo'
      }
    })
    expect(
      applyBotUpdates(cleared, { projectId: projects[1]!.id }).projectGitHubIssueRepo
    ).toBeNull()
    expect(
      applyBotUpdates(configured, { projectId: projects[1]!.id }).projectGitHubIssueRepo
    ).toBeNull()
  })

  it('stacks the project select cleanly below title and detail in narrow containers instead of squeezing horizontally with fixed w-48', () => {
    const update = vi.fn(async () => null)
    const { container } = render(<BotProjectBindingGroup bot={makeBot()} update={update} />)

    const row = container.querySelector('[data-inset-row]')
    expect(row).toBeTruthy()
    expect(row?.className).toContain('flex-wrap')
    expect(row?.className).toContain('@[420px]/inset-group:flex-nowrap')

    const fieldset = row?.querySelector('fieldset')
    expect(fieldset?.className).toContain('basis-full')
    expect(fieldset?.className).toContain('@[420px]/inset-group:basis-auto')
    expect(fieldset?.className).toContain('pl-6.5')
    expect(fieldset?.className).toContain('@[420px]/inset-group:pl-0')

    const trigger = screen.getByRole('combobox', { name: 'Bound project' })
    const triggerClasses = trigger.className.split(/\s+/)
    expect(triggerClasses).toContain('w-full')
    expect(triggerClasses).toContain('@[420px]/inset-group:w-48')
    expect(triggerClasses).not.toContain('w-48')
    expect(trigger.textContent).toContain('None (standalone)')
  })

  it('binds a project and resets back to standalone while clearing secret grants', () => {
    const update = vi.fn(async () => null)
    const { rerender } = render(<BotProjectBindingGroup bot={makeBot()} update={update} />)

    const trigger = screen.getByRole('combobox', { name: 'Bound project' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('option', { name: 'Knotport' }))
    expect(update).toHaveBeenCalledWith({ projectId: 'proj-knotport', projectSecretGrants: [] })

    update.mockClear()
    rerender(
      <BotProjectBindingGroup
        bot={makeBot({ projectId: 'proj-knotport', projectSecretGrants: ['NPM_TOKEN'] })}
        update={update}
      />
    )

    const boundTrigger = screen.getByRole('combobox', { name: 'Bound project' })
    expect(boundTrigger.textContent).toContain('Knotport')

    const secretDetail = screen.getByText('Publishes release packages.')
    expect(secretDetail.className).toContain('break-words')

    fireEvent.click(screen.getByRole('switch', { name: 'NPM_TOKEN' }))
    expect(update).toHaveBeenCalledWith({ projectSecretGrants: [] })

    update.mockClear()
    fireEvent.click(boundTrigger)
    fireEvent.click(screen.getByRole('option', { name: 'None (standalone)' }))
    expect(update).toHaveBeenCalledWith({ projectId: null, projectSecretGrants: [] })
  })
})
