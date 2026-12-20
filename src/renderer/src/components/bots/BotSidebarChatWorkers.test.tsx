// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as motion from '@/hooks/theme/usePrefersReducedMotion'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotSidebarChat } from './BotSidebarChatRow'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { chat, worker } from './bot-sidebar-entry-fixture'

function Workers({ count = 10, origin = 'home' }: { count?: number; origin?: 'home' | 'side' }) {
  const finished = Array.from({ length: count }, (_, i) => worker(`run-${i}`, 'done'))
  const linked = worker('linked-run', 'needs-you')
  const workspaceWorker = worker('workspace-run', 'done')
  const workspace = makeWorktree({
    id: workspaceWorker.worktreeId!,
    repoId: 'repo-1',
    displayName: 'Workspace run'
  })
  const parent = chat(
    'chat',
    'Project chat',
    origin,
    { running: [linked], finished: [workspaceWorker, ...finished] },
    {
      tab: true,
      tasks: [
        {
          uid: 'review',
          number: 1,
          title: 'Review changes',
          state: { kind: 'needs-you', questions: 1 },
          workerKeys: [linked.key]
        }
      ]
    }
  )

  const [steps, setSteps] = useState(0)
  const view = buildBotSidebarTree<Worktree>({
    chats: [parent],
    workspaces: [workspace],
    workspaceChats: { [workspace.id]: parent.chatId },
    foldOf: () => 'open',
    stepsOf: () => steps,
    activeLineId: null
  }).chats[0]
  return (
    <TooltipProvider>
      <BotSidebarChat
        bot={makeTestBot()}
        view={view}
        folded={false}
        hiding={false}
        onOlderFocus={() => {}}
        lineageChildrenByParentIdentity={new Map()}
        notes={new Map()}
        onOpen={() => {}}
        onStep={(_, next) => setSteps(next)}
      />
    </TooltipProvider>
  )
}

function expectWorkerFooter(button: HTMLElement, lastWorker: string) {
  const row = screen.getByText(lastWorker).closest('[data-bot-sidebar-worker]')!
  const footer = button.parentElement!
  expect(row.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(footer.parentElement?.lastElementChild).toBe(footer)
  const treeStep = `.${CSS.escape(BOT_TREE_STEP_CLASS)}`
  expect(row.closest(treeStep)).toBeTruthy()
  expect(footer.closest(treeStep)).toBe(row.closest(treeStep))
  expect(row.classList.contains('pl-1')).toBe(true)
  expect(row.classList.contains('gap-1.5')).toBe(true)
  expect(row.firstElementChild?.classList.contains('size-3')).toBe(true)
  const workspace = screen.getByText('Workspace run').closest('[data-bot-sidebar-line]')!
  expect(workspace.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(workspace.closest(treeStep)).toBe(row.closest(treeStep))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each(['home', 'side'] as const)(
  'keeps the %s worker footer after all rows and preserves focus during the fold',
  (origin) => {
    vi.useFakeTimers()
    render(<Workers origin={origin} />)
    const button = screen.getByText('Show 8 more workers')
    expectWorkerFooter(button, 'run-1')
    expect(
      screen.getByText('linked-run').compareDocumentPosition(button) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.queryByText('run-2')).toBeNull()
    button.focus()
    fireEvent.click(button)
    expect(screen.getByText('Show fewer')).toBe(button)
    expect(document.activeElement).toBe(button)
    const extra = screen.getByText('run-9')
    expectWorkerFooter(button, 'run-9')
    fireEvent.click(button)
    expect(screen.getByText('Show 8 more workers')).toBe(button)
    expect(extra.closest('[inert]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(92)
    })
    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.getByText('run-9')).toBe(extra)
    expect(extra.closest('[inert]')).toBeNull()
    fireEvent.click(button)
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(screen.queryByText('run-9')).toBeNull()
    expect(document.activeElement).toBe(button)
  }
)

it('removes additional workers immediately with reduced motion', () => {
  vi.spyOn(motion, 'readPrefersReducedMotion').mockReturnValue(true)
  render(<Workers />)
  const button = screen.getByText('Show 8 more workers')
  fireEvent.click(button)
  fireEvent.click(button)
  expect(screen.queryByText('run-9')).toBeNull()
})

it('hands secondary Show fewer focus back to Show more on an intermediate page', () => {
  vi.useFakeTimers()
  render(<Workers count={12} />)
  const first = screen.getByText('Show 8 more workers')
  fireEvent.click(first)
  const fewer = screen.getByText('Show fewer')
  expect(screen.getByText('Show 2 more workers')).toBe(first)
  expectWorkerFooter(first, 'run-9')
  expectWorkerFooter(fewer, 'run-9')
  fewer.focus()
  fireEvent.click(fewer)
  expect(document.activeElement).toBe(first)
  expect(screen.getByText('Show 8 more workers')).toBe(first)
  act(() => {
    vi.advanceTimersByTime(92)
  })
  fireEvent.click(first)
  expect(screen.getByText('Show 2 more workers')).toBe(first)
  fireEvent.click(first)
  expect(screen.getByText('Show fewer')).toBe(first)
  expectWorkerFooter(first, 'run-11')
  expect(document.activeElement).toBe(first)
})
