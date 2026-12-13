// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { BotSidebarTaskView } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotChatTaskRows } from './BotChatTaskRows'

const BOT: Bot = {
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
  chatSessionId: 'builder-home',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const HEADLESS_WORKER: BotChatTreeWorker = {
  key: 'worker-headless',
  title: 'Run server health check',
  branch: 'main',
  state: 'running',
  startedAt: 100,
  agent: 'codex',
  dispatchId: 'disp-1'
}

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
})
