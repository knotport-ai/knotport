// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as botGroupRpc from '@/lib/bot-group-rpc'
import * as botUpdate from './bot-update-reporting'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { Repo } from '../../../../shared/repository/repo-types'
import { BotLinkedReposSection } from './BotLinkedReposSection'

const initial = useAppStore.getState()

const repoA: Repo = {
  id: 'repo-a',
  path: '/Users/dev/alpha',
  displayName: 'alpha',
  badgeColor: '',
  addedAt: 1
}
const repoB: Repo = {
  id: 'repo-b',
  path: '/Users/dev/beta',
  displayName: 'beta',
  badgeColor: '',
  addedAt: 2
}

const baseBot: Bot = {
  id: 'bot-1',
  name: 'Builder',
  hostId: 'local',
  folder: 'builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-builder',
  createdAt: 1,
  updatedAt: 1
}

const baseGroup: BotGroup = {
  id: 'grp-1',
  name: 'Core team',
  hostId: 'local',
  revision: 2,
  createdAt: 1,
  folder: 'core-team',
  folderWorkspaceId: 'fw-core-team',
  speaking: 'when_mentioned',
  members: [{ botId: 'bot-1', sessionId: 's-1' }]
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState(initial, true)
})

it('renders only the compact Repositories header row with zero empty-box bloat when 0 repos are linked', () => {
  useAppStore.setState({ repos: [repoA, repoB] })
  const { container } = render(
    <TooltipProvider>
      <BotLinkedReposSection bot={baseBot} />
    </TooltipProvider>
  )
  expect(screen.getByText('Repositories')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Link repository' })).toBeTruthy()
  expect(container.querySelectorAll('[data-linked-repo-row]').length).toBe(0)
})

it('says no repositories only when the bot or group links none, not while its links are unnamed', () => {
  const view = (bot: Bot | null, group: BotGroup | null = null): void => {
    cleanup()
    render(
      <TooltipProvider>
        <BotLinkedReposSection bot={bot} group={group} />
      </TooltipProvider>
    )
  }
  const said = (): number => screen.queryAllByText('No repositories yet').length
  // The count beside the header, or null while it has none.
  const numeral = (): string | null =>
    screen
      .getByRole('heading', { name: 'Repositories' })
      .nextElementSibling?.matches('span.tabular-nums')
      ? (screen.getByRole('heading', { name: 'Repositories' }).nextElementSibling?.textContent ??
        null)
      : null
  useAppStore.setState({ repos: [], projects: [] })

  view(baseBot)
  expect(said()).toBe(1)
  expect(numeral()).toBe('0')
  view(null, { ...baseGroup, linkedRepoIds: [] })
  expect(said()).toBe(1)
  expect(numeral()).toBe('0')

  // Linked repositories the list hasn't read yet, a project not yet read, or a group's links: neither the
  // sentence nor a count, which can't be known yet.
  view({ ...baseBot, skillProjects: [repoA.id] })
  expect(said()).toBe(0)
  expect(numeral()).toBeNull()
  view({ ...baseBot, projectId: 'proj-1' })
  expect(said()).toBe(0)
  expect(numeral()).toBeNull()
  view(null, { ...baseGroup, linkedRepoIds: [repoB.id] })
  expect(said()).toBe(0)
  expect(numeral()).toBeNull()
  expect(screen.getByText('Repositories')).toBeTruthy()

  // One link named and one not: the total is still unknown.
  useAppStore.setState({ repos: [repoA] })
  view({ ...baseBot, skillProjects: [repoA.id, repoB.id] })
  expect(numeral()).toBeNull()
  view(null, { ...baseGroup, linkedRepoIds: [repoA.id, repoB.id] })
  expect(numeral()).toBeNull()
  useAppStore.setState({ repos: [] })

  // A project read with no repositories in it links none.
  useAppStore.setState({
    projects: [
      {
        id: 'proj-1',
        displayName: 'Empty',
        badgeColor: '',
        sourceRepoIds: [],
        createdAt: 1,
        updatedAt: 1
      }
    ]
  })
  view({ ...baseBot, projectId: 'proj-1' })
  expect(said()).toBe(1)
  expect(numeral()).toBe('0')

  // Once the list names them, the rows stand in its place, counted.
  useAppStore.setState({ repos: [repoA] })
  view({ ...baseBot, skillProjects: [repoA.id] })
  expect(said()).toBe(0)
  expect(numeral()).toBe('1')
  expect(document.querySelectorAll('[data-linked-repo-row]').length).toBe(1)
  useAppStore.setState({ repos: [repoA, repoB] })
  view(null, { ...baseGroup, linkedRepoIds: [repoA.id, repoB.id] })
  expect(numeral()).toBe('2')
})

it('links and unlinks repositories on Bots and Groups without showing ~ local paths', async () => {
  const updateBotSpy = vi.spyOn(botUpdate, 'updateBotReporting').mockResolvedValue(null)
  const groupRpcSpy = vi
    .spyOn(botGroupRpc, 'callBotGroupRpc')
    .mockImplementation(async (_host, _method, params) => {
      const rawIds =
        typeof params === 'object' && params !== null && 'linkedRepoIds' in params
          ? params.linkedRepoIds
          : undefined
      const linkedRepoIds = Array.isArray(rawIds)
        ? rawIds.filter((item): item is string => typeof item === 'string')
        : []
      return { group: { ...baseGroup, revision: 3, linkedRepoIds } }
    })

  const checkout = makeWorktree({
    id: 'repo-a::/Users/dev/alpha',
    repoId: repoA.id,
    path: repoA.path,
    displayName: 'main',
    isMainWorktree: true
  })
  useAppStore.setState({
    repos: [repoA, repoB],
    worktreesByRepo: { [repoA.id]: [checkout] },
    gitStatusByWorktree: {
      [checkout.id]: [{ path: 'index.ts', status: 'modified', area: 'unstaged' }]
    }
  })

  const { container, rerender } = render(
    <TooltipProvider>
      <BotLinkedReposSection bot={{ ...baseBot, skillProjects: [repoA.id] }} />
    </TooltipProvider>
  )
  const row = container.querySelector('[data-linked-repo-row="repo-a"]')
  expect(row?.textContent).toContain('alpha')
  expect(row?.textContent).not.toContain('/Users/dev')
  expect(row?.textContent).not.toContain('~')

  fireEvent.click(screen.getByRole('button', { name: 'Unlink repository' }))
  expect(updateBotSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'bot-1' }), {
    skillProjects: []
  })

  rerender(
    <TooltipProvider>
      <BotLinkedReposSection group={baseGroup} />
    </TooltipProvider>
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Link repository' }))
  })
  const option = await screen.findByRole('option', { name: /beta/i })
  await act(async () => {
    fireEvent.click(option)
  })
  expect(groupRpcSpy).toHaveBeenCalledWith(baseGroup, 'bots.groups.update', {
    groupId: 'grp-1',
    revision: 2,
    linkedRepoIds: ['repo-b']
  })
})

it('shows coded bot-host refusals via botErrorMessage when linking or unlinking fails', async () => {
  const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
  vi.spyOn(botUpdate, 'updateBotReporting').mockRejectedValue(
    new RuntimeRpcCallError({
      id: 'req-bot-1',
      ok: false,
      error: {
        code: 'invalid_argument',
        message: 'This bot cannot unlink repositories right now.'
      }
    })
  )
  useAppStore.setState({ repos: [repoA] })
  render(
    <TooltipProvider>
      <BotLinkedReposSection bot={{ ...baseBot, skillProjects: [repoA.id] }} />
    </TooltipProvider>
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Unlink repository' }))
    await Promise.resolve()
  })
  expect(toastErrorSpy).toHaveBeenCalledWith('This bot cannot unlink repositories right now.')
})
