// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { BotItemRow } from './BotItemRow'

const initial = useAppStore.getState()

afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

it('renders a 1-click diff chip on items with modified worker checkouts and opens openAllDiffs without opening BotItemPane', () => {
  const openAllDiffs = vi.fn()
  const onAction = vi.fn()
  const workerCheckout = makeWorktree({
    id: 'repo-1::/tmp/worker-1',
    repoId: 'repo-1',
    path: '/tmp/worker-1',
    displayName: 'worker-1'
  })
  const botWorkspaceId = folderWorkspaceKey('fw-builder')

  useAppStore.setState({
    repos: [{ id: 'repo-1', path: '/src/repo', displayName: 'repo', badgeColor: '', addedAt: 1 }],
    worktreesByRepo: { 'repo-1': [workerCheckout] },
    activeWorktreeId: botWorkspaceId,
    gitStatusByWorktree: {
      [workerCheckout.id]: [
        { path: 'src/sidebar.tsx', status: 'modified', area: 'unstaged', added: 12, removed: 4 }
      ]
    },
    openAllDiffs
  })

  const item = makeTestBotItem(7, {
    title: 'Simplify left sidebar',
    status: 'working',
    links: [
      {
        kind: 'dispatch',
        ref: 'ctx_worker_1',
        latest: 'ctx_worker_1',
        title: 'Sidebar worker',
        state: 'working',
        host: null,
        startedAt: 1_000,
        settledAt: null,
        report: null,
        pr: {
          shown: true,
          ref: 'org/repo#42',
          number: 42,
          url: 'https://github.com/org/repo/pull/42',
          state: 'open',
          checks: null,
          review: null,
          checkedAt: 1_000,
          worktreeId: workerCheckout.id
        }
      }
    ]
  })

  const { container } = render(
    <TooltipProvider>
      <BotItemRow
        item={item}
        stale={false}
        snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
        unseen={false}
        selected={false}
        selecting={false}
        now={10_000}
        onSelect={() => {}}
        onAction={onAction}
      />
    </TooltipProvider>
  )

  const chip = container.querySelector<HTMLButtonElement>('[data-bot-item-diff-chip]')
  expect(chip).not.toBeNull()
  expect(chip?.textContent).toContain('+12')
  expect(chip?.textContent).toContain('-4')

  fireEvent.click(chip!)
  expect(onAction).not.toHaveBeenCalled()
  expect(openAllDiffs).toHaveBeenCalledWith(
    workerCheckout.id,
    workerCheckout.path,
    undefined,
    undefined,
    undefined,
    expect.objectContaining({ placementWorkspaceId: botWorkspaceId })
  )

  // Chip stays visible on row hover (never hidden by group-hover/item:invisible)
  expect(chip?.className).not.toContain('group-hover/item:invisible')
  expect(screen.getAllByRole('button', { name: 'View changed files' })).toHaveLength(1)
})

it('shows a review on a working row even when the item version is unchanged', () => {
  const row = (review: boolean) => (
    <TooltipProvider>
      <BotItemRow
        item={makeTestBotItem(8, {
          status: 'working',
          title: 'Check the result',
          ...(review ? { review: { kind: 'worker' as const, revision: 'worker:ref:1' } } : {})
        })}
        stale={false}
        snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
        unseen={false}
        selected={false}
        selecting={false}
        now={10000}
        onSelect={() => {}}
        onAction={() => {}}
      />
    </TooltipProvider>
  )
  const { rerender } = render(row(false))
  expect(screen.queryByText('Needs review')).toBeNull()
  rerender(row(true))
  expect(screen.getByText('Needs review')).toBeTruthy()
  rerender(row(false))
  expect(screen.queryByText('Needs review')).toBeNull()
})
