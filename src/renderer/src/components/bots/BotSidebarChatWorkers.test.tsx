// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as motion from '@/hooks/theme/usePrefersReducedMotion'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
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
    path: '/work/brisk-otter',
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
    nesting: { childrenOf: () => [], identityOf: getWorktreeHostIdentity },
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
      screen.getByText('#1 Review changes').compareDocumentPosition(button) &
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

it('lists only workers under a chat that holds items, requests and a running turn', () => {
  const hosted = worker('hosted-run', 'running')
  const headless = { ...worker('headless-run', 'running'), worktreeId: undefined }
  const workspace = makeWorktree({
    id: hosted.worktreeId!,
    repoId: 'repo-1',
    path: '/work/brisk-otter',
    displayName: 'brisk-otter'
  })
  const task = (number: number, title: string, workerKeys: string[]): ChatTask => ({
    uid: `item-${number}`,
    number,
    title,
    state: { kind: 'working', with: [] },
    workerKeys
  })
  const parent = chat(
    'chat',
    'Home Chat',
    'home',
    { running: [hosted, headless] },
    {
      live: 'replying',
      activity: { kind: 'working', on: null, with: [] },
      tasks: [
        task(12, 'Fix the CSV import', [hosted.key]),
        task(13, 'Read the crash logs', [headless.key]),
        task(14, 'Nobody is on this yet', [])
      ],
      requests: [
        {
          messageId: 'mail',
          from: { kind: 'bot', botId: 'reviewer', name: 'Reviewer' },
          purpose: 'handoff',
          subject: 'Check the title',
          canRoute: true
        }
      ]
    }
  )
  const view = buildBotSidebarTree<Worktree>({
    chats: [parent],
    workspaces: [workspace],
    workspaceChats: { [workspace.id]: parent.chatId },
    nesting: { childrenOf: () => [], identityOf: getWorktreeHostIdentity },
    foldOf: () => 'open',
    stepsOf: () => 0,
    activeLineId: null
  }).chats[0]
  const { container } = render(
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
        onStep={() => {}}
      />
    </TooltipProvider>
  )
  const line = container.querySelector('[data-bot-sidebar-line]')!
  expect(line.textContent).toContain('#12 Fix the CSV import')
  expect(line.textContent).not.toContain('brisk-otter')
  const run = container.querySelector('[data-bot-sidebar-worker="headless-run"]')!
  expect(run.textContent).toBe('#13 Read the crash logs')
  expect(run.querySelector('[data-live-generating="true"]')).not.toBeNull()
  for (const text of [/Nobody is on this yet/, /To sort/, /Check the title/, /Replying/]) {
    expect(screen.queryByText(text)).toBeNull()
  }
  // Renaming edits the workspace's own name, never the item's.
  fireEvent.doubleClick(screen.getByText('#12 Fix the CSV import'))
  expect(
    container.querySelector('[data-worktree-title-inline-rename="editing"]')?.textContent
  ).toBe('brisk-otter')
})
