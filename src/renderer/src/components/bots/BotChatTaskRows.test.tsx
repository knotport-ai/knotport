// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as catalog from '@/lib/bot-catalog'
import * as itemOpen from './items/bot-item-open'
import * as hosts from '@/lib/bot-hosts'
import { chatTreeRead } from './use-bot-chat-tree'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BOT, HEADLESS_WORKER } from './bot-task-destinations.test-fixture'
import * as workers from '@/lib/open-orchestration-worker'
import * as actions from './bot-sidebar-task-actions'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotSidebarTaskView } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotChatTaskRows } from './BotChatTaskRows'

import { markTaskMailRead } from './items/bot-task-mail-read'
afterEach(cleanup)
const sidebar = { lineageChildrenByParentIdentity: new Map(), notes: new Map(), onOpen: () => {} }

const CHAT: BotChatTreeChat = {
  chatId: 'builder-home',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: 100,
  unread: false,
  closed: false,
  tab: true,
  running: [HEADLESS_WORKER],
  runningTotal: 1,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  tasks: [
    {
      uid: 'item-needs-you',
      number: 1,
      title: 'Approve deploy',
      state: { kind: 'needs-you', questions: 1 },
      workerKeys: []
    },
    {
      uid: 'item-working',
      number: 2,
      title: 'Fix server webhook',
      state: {
        kind: 'working',
        with: [
          { kind: 'worker', key: HEADLESS_WORKER.key, title: HEADLESS_WORKER.title, agent: 'codex' }
        ]
      },
      workerKeys: [HEADLESS_WORKER.key]
    },
    {
      uid: 'item-waiting',
      number: 3,
      title: 'Wait for DNS propagation',
      state: { kind: 'waiting', on: 'DNS' },
      workerKeys: []
    }
  ]
}

const TASK_VIEWS: BotSidebarTaskView<Worktree>[] = [
  { task: CHAT.tasks![0]!, lines: [], workers: [], attention: false },
  { task: CHAT.tasks![1]!, lines: [], workers: [HEADLESS_WORKER], attention: false },
  { task: CHAT.tasks![2]!, lines: [], workers: [], attention: false }
]

describe('BotChatTaskRows', () => {
  it('shares a sidebar footer after every visible task group', () => {
    const tasks = [
      ...TASK_VIEWS.slice(0, 2).flatMap((view) =>
        Array.from({ length: 5 }, (_, index) => ({
          ...view,
          task: {
            ...view.task,
            uid: `${view.task.uid}-${index}`,
            title: `${view.task.title} ${index + 1}`
          }
        }))
      ),
      TASK_VIEWS[2]!
    ]
    render(
      <TooltipProvider>
        <BotChatTaskRows
          sidebar={sidebar}
          bot={BOT}
          chat={CHAT}
          tasks={tasks}
          onOpenChat={() => {}}
        />
      </TooltipProvider>
    )
    const last = screen.getByText('Wait for DNS propagation')
    const more = screen.getByRole('button', { name: 'Show 4 more' })
    expect(last.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Fix server webhook 4')).toBeNull()
    fireEvent.click(more)
    const fewer = screen.getByRole('button', { name: 'Show fewer' })
    expect(last.compareDocumentPosition(fewer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(fewer.parentElement?.classList.contains('pl-5.5')).toBe(true)
    expect(screen.getByText('Fix server webhook 5')).toBeTruthy()
    fireEvent.click(fewer)
    expect(screen.queryByText('Fix server webhook 4')).toBeNull()
  })

  it('keeps shortcuts independent from the title, disclosure and unread state', async () => {
    const open = vi.spyOn(workers, 'openOrchestrationWorker').mockImplementation(() => {})
    const jump = vi.spyOn(actions, 'openBotSidebarTask').mockResolvedValue(undefined)
    const onOpen = vi.fn()
    const task = { ...TASK_VIEWS[0]!.task, uid: 'shortcut', workerKeys: [HEADLESS_WORKER.key] }
    const view = (mailEvent?: number) => (
      <TooltipProvider>
        <BotChatTaskRows
          sidebar={{ ...sidebar, onOpen }}
          bot={BOT}
          chat={CHAT}
          tasks={[
            { task: { ...task, mailEvent }, workers: [HEADLESS_WORKER], lines: [], attention: true }
          ]}
          onOpenChat={() => {}}
        />
      </TooltipProvider>
    )
    try {
      const { rerender } = render(view())
      fireEvent.click(screen.getByRole('button', { name: /^Approve deploy/ }))
      expect(jump).toHaveBeenCalledOnce()
      rerender(view(900))
      fireEvent.click(screen.getByRole('button', { name: /^Open worker/ }))
      expect(open).toHaveBeenCalledOnce()
      expect(onOpen).toHaveBeenCalledOnce()
      expect(jump).toHaveBeenCalledOnce()
      expect(screen.getByTitle('New update')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: /^Fold Approve/ }).getAttribute('aria-expanded')
      ).toBe('true')
      fireEvent.contextMenu(screen.getByRole('button', { name: /New update/ }))
      expect(await screen.findByText('Open item details')).toBeTruthy()
    } finally {
      open.mockRestore()
      jump.mockRestore()
    }
  })
  it('omits the shortcut outside the current Home sidebar', () => {
    const view = (chat: BotChatTreeChat, showSidebar = true) => (
      <TooltipProvider>
        <BotChatTaskRows
          bot={BOT}
          chat={chat}
          tasks={TASK_VIEWS}
          sidebar={showSidebar ? sidebar : undefined}
          onOpenChat={() => {}}
        />
      </TooltipProvider>
    )
    const { rerender } = render(view({ ...CHAT, origin: 'side' }))
    expect(screen.queryByRole('button', { name: /^Open worker/ })).toBeNull()
    rerender(view({ ...CHAT, formerHomeAt: 33 }))
    expect(screen.queryByRole('button', { name: /^Open worker/ })).toBeNull()
    rerender(view(CHAT, false))
    expect(screen.queryByRole('button', { name: /^Open worker/ })).toBeNull()
  })
  it('renders canonical item status glyphs and an always-visible live generating spinner', () => {
    const { container } = render(
      <TooltipProvider>
        <BotChatTaskRows
          bot={BOT}
          chat={CHAT}
          tasks={TASK_VIEWS}
          onOpenChat={() => {}}
          sidebar={{
            lineageChildrenByParentIdentity: new Map(),
            notes: new Map(),
            onOpen: () => {}
          }}
        />
      </TooltipProvider>
    )

    expect(
      screen.getByRole('button', { name: /^Approve deploy/ }).querySelector('.lucide-hand')
    ).not.toBeNull()
    expect(
      screen
        .getByRole('button', { name: /^Fix server webhook/ })
        .querySelector('circle[stroke-opacity="0.28"]')
    ).not.toBeNull()
    expect(
      screen
        .getByRole('button', { name: /^Wait for DNS propagation/ })
        .querySelector('path[d^="M5.3 3.7h13.4"]')
    ).not.toBeNull()

    // Working task shows an unmistakable live generating spinner never hidden by container queries.
    const liveIndicator = container.querySelector('[data-live-generating="true"]')
    expect(liveIndicator).not.toBeNull()
    expect(liveIndicator?.querySelector('[data-agent-spinner]')).not.toBeNull()
    expect(liveIndicator?.className).not.toContain('hidden')

    // Task with non-worktree run is foldable and reveals the run row with its own live spinner.
    const unfold = screen.getByRole('button', { name: 'Unfold Fix server webhook' })
    fireEvent.click(unfold)
    const workerRow = container.querySelector('[data-bot-sidebar-worker="worker-headless"]')
    expect(workerRow).not.toBeNull()
    expect(
      workerRow?.querySelector('[data-live-generating="true"] [data-agent-spinner]')
    ).not.toBeNull()
  })

  it.each([
    ['Create new task', null],
    ['#2 Fix server webhook', 'item-working']
  ])('resolves an ambiguous message with %s', async (label, uid) => {
    const rpc = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({ uid: uid ?? 'new' })
    const refresh = vi.spyOn(chatTreeRead, 'request').mockImplementation(() => {})
    try {
      const chat: BotChatTreeChat = {
        ...CHAT,
        requests: [
          {
            messageId: 'mail',
            subject: 'Changes',
            purpose: 'handoff',
            from: { kind: 'bot', botId: 'review', name: 'Review' },
            canRoute: true
          }
        ]
      }
      render(
        <TooltipProvider>
          <BotChatTaskRows sidebar={sidebar} bot={BOT} chat={chat} onOpenChat={() => {}} />
        </TooltipProvider>
      )
      expect(screen.queryByText(/From Review/)).toBeNull()
      expect(screen.queryByText('Changes')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'To sort (1)' }))
      fireEvent.keyDown(screen.getByRole('button', { name: 'Choose task for Changes' }), {
        key: 'Enter'
      })
      fireEvent.click(await screen.findByText(label!))
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith({ hostId: 'local', id: BOT.id }))
      expect(rpc).toHaveBeenCalledWith(BOT, 'bots.items.owner.routeRequest', {
        botId: BOT.id,
        messageId: 'mail',
        uid
      })
    } finally {
      rpc.mockRestore()
      refresh.mockRestore()
    }
  })
  it('groups several messages under a single entry outside task paging', () => {
    const requests = ['Layout', 'Cover'].map((subject) => ({
      subject,
      messageId: subject,
      from: { kind: 'bot' as const, botId: 'review', name: 'Review' },
      purpose: 'handoff' as const,
      canRoute: true
    }))
    render(
      <TooltipProvider>
        <BotChatTaskRows
          sidebar={sidebar}
          bot={BOT}
          chat={{ ...CHAT, requests, tasks: [] }}
          onOpenChat={() => {}}
        />
      </TooltipProvider>
    )
    const toggle = screen.getByRole('button', { name: 'To sort (2)' })
    expect(screen.queryByText('Layout')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('Cover')).toBeTruthy()
    expect(screen.getByText('Layout')).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.queryByText('Cover')).toBeNull()
  })
  it('opens the history of a task with a new message', async () => {
    const home = vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
    const open = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
    try {
      const task = { ...CHAT.tasks![1]!, mailEvent: 80 }
      render(
        <TooltipProvider>
          <BotChatTaskRows
            sidebar={sidebar}
            bot={BOT}
            chat={{ ...CHAT, tasks: [task] }}
            onOpenChat={() => {}}
          />
        </TooltipProvider>
      )
      fireEvent.click(screen.getByRole('button', { name: /New update/ }))
      await vi.waitFor(() => expect(open).toHaveBeenCalledWith(BOT, task.uid))
    } finally {
      home.mockRestore()
      open.mockRestore()
    }
  })
  it('only clears the opened task and restores its dot on a later update', () => {
    const view = (event: number) => (
      <TooltipProvider>
        <BotChatTaskRows
          sidebar={sidebar}
          bot={{ ...BOT, itemsSeen: 100 }}
          chat={{
            ...CHAT,
            tasks: [
              { ...CHAT.tasks![0]!, mailEvent: event },
              { ...CHAT.tasks![1]!, mailEvent: 15 }
            ]
          }}
          onOpenChat={() => {}}
        />
      </TooltipProvider>
    )
    const { rerender } = render(view(12))
    expect(screen.getAllByTitle('New update')).toHaveLength(2)
    act(() => markTaskMailRead(BOT, CHAT.tasks![0]!.uid, 12))
    expect(screen.getAllByTitle('New update')).toHaveLength(1)
    const row = screen.getByRole('button', { name: /^Approve deploy/ })
    expect(row.querySelector('.lucide-hand')).not.toBeNull()
    expect(row.textContent).toBe('Approve deploy')
    expect(row.getAttribute('aria-label')).not.toMatch(/Unanswered/i)
    rerender(view(17))
    expect(screen.getAllByTitle('New update')).toHaveLength(2)
  })
})
