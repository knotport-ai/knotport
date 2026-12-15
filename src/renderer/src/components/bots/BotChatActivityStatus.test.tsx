// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { cleanup, render } from '@testing-library/react'
import type { Window as HappyWindow } from 'happy-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import { pickChatActivity } from '../../../../shared/bots/bot-chat-activity'
import { botChatTreeDispatchWorker } from '../../../../shared/bots/bot-chat-tree-model'
import {
  botOwnChatTree,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from '../../../../shared/bots/bot-chat-tree'
import {
  chatLiveNeedsYouCount,
  chatTasksOf,
  type ChatTask,
  type ChatTaskItem
} from '../../../../shared/bots/bot-chat-tasks'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import { BotChatActivityStatus } from './BotChatActivityStatus'

const tree = vi.hoisted(() => ({ chats: [] as BotChatTreeChat[], landed: true }))

vi.mock('./use-bot-chat-tree', () => ({ useBotOwnChatTree: () => tree }))
vi.mock('@/lib/bot-hosts', () => ({
  botRefKey: (bot: Bot) => `${bot.hostId}\u0000${bot.id}`,
  botTarget: () => null
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: vi.fn(), useBots: () => [] }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))
}))
vi.mock('@/lib/window-activity/use-now', () => ({ useNow: () => 1 }))
vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', () => {
  const snapshot = new Map()
  const unsubscribe = () => {}
  const feed = {
    getSnapshot: () => snapshot,
    activate: () => unsubscribe,
    subscribe: () => unsubscribe
  }
  return { getStructuredAgentSessionStatusFeed: () => feed }
})
vi.mock('./BotChatTaskRows', () => ({ BotChatTaskRows: () => null }))
vi.mock('./BotChatTreeWorkerRow', () => ({ botChatTreeWorkerOpen: () => undefined }))
vi.mock('./BotAvatar', () => ({ BotAvatar: () => null, CarriedBotAvatar: () => null }))
vi.mock('@/components/agent/icons/agent-type-icon', () => ({ AgentTypeIcon: () => null }))
vi.mock('@/components/ConnectorAvatar', () => ({ ConnectorAvatar: () => null }))

const BOT: Bot = {
  id: 'fixture-bot',
  name: 'Fixture Bot',
  hostId: 'local',
  folder: 'fixture',
  folderWorkspaceId: 'fixture-folder',
  agent: 'codex',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-a',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const WORKING: ChatTask = {
  uid: 'unrelated',
  number: 1,
  title: 'Unrelated task',
  state: { kind: 'working', with: [] },
  workerKeys: []
}
const PROMPT: ChatTask = {
  uid: 'prompt',
  number: 2,
  title: 'Verify output',
  state: { kind: 'needs-you', questions: 1 },
  workerKeys: []
}

function chat(overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  const entry: BotChatTreeChat = {
    chatId: 'chat-a',
    title: 'Fixture Chat',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
  return {
    ...entry,
    activity: pickChatActivity({
      live: entry.live,
      workers: entry.running,
      itemsWaiting: entry.tasks?.filter((task) => task.state.kind === 'needs-you').length ?? 0,
      workingOn: entry.tasks?.find((task) => task.state.kind === 'working')?.title ?? null,
      asks: [],
      present: []
    })
  }
}

function worker(
  dispatchId: string,
  state: OrchestrationSessionWorker['state'],
  fields: Partial<OrchestrationSessionWorker> = {}
): BotChatTreeWorker {
  const failed = state === 'failed'
  return botChatTreeDispatchWorker(
    {
      chatId: 'chat-a',
      dispatch: {
        id: dispatchId,
        chatId: 'chat-a',
        settled: failed,
        failed,
        at: 2,
        worktreeId: null
      }
    },
    {
      dispatchId,
      taskId: 'worker-task',
      runId: 'fixture-run',
      title: 'Synthetic worker',
      agent: 'codex',
      state,
      liveness: failed ? 'exited' : 'live',
      host: 'local',
      worktreeId: null,
      paneKey: null,
      chatSessionId: null,
      startedAt: 1,
      settledAt: failed ? 2 : null,
      ...fields
    }
  )
}

function mount(
  chats: BotChatTreeChat[],
  { landed = true, actionableOnly = false }: { landed?: boolean; actionableOnly?: boolean } = {}
) {
  const view = () => (
    <TooltipProvider>
      <BotChatActivityStatus bot={BOT} sessionId={sessionId} actionableOnly={actionableOnly} />
    </TooltipProvider>
  )
  let sessionId = 'chat-a'
  tree.chats = chats
  tree.landed = landed
  const mounted = render(view())
  return {
    ...mounted,
    update(next: BotChatTreeChat[], update: { landed?: boolean; sessionId?: string } = {}) {
      sessionId = update.sessionId ?? sessionId
      tree.chats = next
      tree.landed = update.landed ?? true
      mounted.rerender(view())
    },
    dot: () => mounted.container.querySelector('[data-bot-chat-activity-dot="needs-you"]'),
    arrived: () =>
      mounted.container.querySelector(
        '[data-bot-chat-activity-dot="needs-you"][data-arrived="true"]'
      ),
    pill: () => mounted.container.querySelector('[data-bot-chat-activity-pill]')
  }
}

afterEach(cleanup)

describe('BotChatActivityStatus', () => {
  it('counts a room worker before the first unrelated task makes the header chip visible', () => {
    const room = chat({
      chatId: 'bot-group-member-dm-1',
      running: [worker('room', 'working', { activity: 'waiting' })],
      runningTotal: 1
    })
    const home = (tasks?: ChatTask[]) =>
      botOwnChatTree({
        chats: [chat({ origin: 'home', live: 'needs-you', tasks }), room],
        workspaceChats: {}
      }).chats

    const initial = home()
    expect(chatLiveNeedsYouCount(initial[0]!)).toBe(2)
    const view = mount(initial, { actionableOnly: true })
    expect(view.pill()).toBeNull()

    view.update(home([WORKING]))
    expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you · 1 working')
    expect(view.arrived()).toBeNull()
    const steady = view.dot()
    expect(steady).not.toBeNull()

    view.update(home([WORKING, PROMPT]))
    expect(view.pill()?.getAttribute('aria-label')).toBe('3 needs you · 1 working')
    const arrived = view.arrived()
    expect(arrived).not.toBeNull()
    expect(arrived).not.toBe(steady)
    view.update(home([PROMPT]))
    expect(view.dot()).toBe(arrived)
  })

  it('does not pulse for an unrelated task when the chat is already asking', () => {
    const view = mount([chat({ live: 'needs-you' })])
    expect(view.pill()?.textContent).toBe('Waiting on you: 1 question')
    view.update([chat({ live: 'needs-you', tasks: [WORKING] })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('1 needs you · 1 working')
    expect(view.arrived()).toBeNull()
  })

  it('does not replay an earlier pulse when the task summary disappears and returns', () => {
    const asking = chat({ live: 'needs-you', tasks: [WORKING] })
    const view = mount([chat({ tasks: [WORKING] })])
    view.update([asking])
    expect(view.arrived()).not.toBeNull()
    view.update([chat({ live: 'needs-you' })])
    view.update([asking])
    expect(view.arrived()).toBeNull()
  })

  it('keeps a failed worker and a delayed result summary out of Needs you, then pulses for a real retry prompt', () => {
    const failed = worker('first', 'failed')
    const lateReport = worker('first', 'failed', { summary: 'Start rejected' })
    const running = worker('retry', 'working', { address: 'synthetic-retry', activity: 'working' })
    const asks = worker('retry', 'working', { address: 'synthetic-retry', activity: 'waiting' })
    const item: ChatTaskItem = {
      uid: 'worker-item',
      number: 3,
      title: 'Run worker',
      status: 'working',
      questions: 0,
      waitText: null,
      dispatchRefs: ['first']
    }
    const taskOf = (...workers: BotChatTreeWorker[]) =>
      chatTasksOf({
        items: [item],
        workers,
        lineage: (id) => (id === 'retry' ? [id, 'first'] : [id]),
        asks: []
      })
    expect(failed).toMatchObject({ state: 'failed', neverStarted: true })
    expect(asks.state).toBe('needs-you')
    const view = mount([chat({ live: 'needs-you' })])
    view.update([chat({ live: 'needs-you', finished: [failed], finishedTotal: 1, failedTotal: 1 })])
    expect(view.arrived()).toBeNull()
    view.update([
      chat({
        live: 'needs-you',
        finished: [lateReport],
        finishedTotal: 1,
        failedTotal: 1,
        tasks: taskOf(lateReport)
      })
    ])
    expect(view.pill()?.hasAttribute('data-live')).toBe(false)
    expect(view.arrived()).toBeNull()
    const retry = chat({
      live: 'needs-you',
      finished: [lateReport],
      finishedTotal: 1,
      failedTotal: 1,
      running: [running],
      runningTotal: 1,
      tasks: taskOf(lateReport, running)
    })
    view.update([retry])
    expect(view.pill()?.hasAttribute('data-live')).toBe(true)
    expect(view.arrived()).toBeNull()
    const prompt = chat({ ...retry, running: [asks], tasks: taskOf(lateReport, asks) })
    view.update([prompt])
    expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you · 1 working')
    expect(view.arrived()).not.toBeNull()
    const dot = view.dot()
    view.update([
      chat({ ...prompt, finished: [worker('first', 'failed', { summary: 'Report updated' })] })
    ])
    expect(view.dot()).toBe(dot)
  })

  it('ignores an unrelated chat and baselines when switching chats and returning', () => {
    const a = chat({ tasks: [WORKING] })
    const b = chat({ chatId: 'chat-b', tasks: [PROMPT] })
    const view = mount([a, chat({ chatId: 'chat-b', tasks: [WORKING] })])
    view.update([a, b])
    expect(view.dot()).toBeNull()
    view.update([a, b], { sessionId: 'chat-b' })
    expect(view.arrived()).toBeNull()
    view.update([a, b], { sessionId: 'chat-a' })
    view.update([chat({ tasks: [WORKING, PROMPT] }), b])
    expect(view.arrived()).not.toBeNull()
  })

  it('uses the first fresh count after remount as a baseline', () => {
    const pending = chat({ live: 'needs-you', tasks: [WORKING] })
    mount([pending]).unmount()
    const view = mount([pending], { landed: false })
    expect(view.arrived()).toBeNull()
    view.update([chat({ ...pending, tasks: [WORKING, PROMPT] })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you · 1 working')
    expect(view.arrived()).toBeNull()
    view.update([chat({ ...pending, tasks: [WORKING, PROMPT, { ...PROMPT, uid: 'another' }] })])
    expect(view.arrived()).not.toBeNull()
  })

  it('remounts the indicator for real count increases and leaves the same node at a stable count', () => {
    const view = mount([chat({ tasks: [WORKING, PROMPT] })])
    const first = view.dot()
    expect(view.arrived()).toBeNull()
    const two = chat({ live: 'needs-you', tasks: [WORKING, PROMPT] })
    view.update([two])
    const second = view.arrived()
    expect(second).not.toBeNull()
    expect(second).not.toBe(first)
    view.update([chat({ ...two, tasks: [PROMPT] })])
    expect(view.dot()).toBe(second)
    const three = chat({
      ...two,
      running: [worker('prompting', 'working', { activity: 'blocked' })]
    })
    view.update([three])
    expect(view.arrived()).not.toBeNull()
    expect(view.dot()).not.toBe(second)
  })

  it('pulses for a genuine chat prompt before any task summary exists', () => {
    const view = mount([chat()])
    view.update([chat({ live: 'needs-you' })])
    expect(view.pill()?.textContent).toBe('Waiting on you: 1 question')
    expect(view.arrived()).not.toBeNull()
    view.update([chat({ live: 'needs-you', tasks: [WORKING] })])
    expect(view.arrived()).toBeNull()
  })

  it('preserves an activity-only prompt count until the task rows arrive', () => {
    const view = mount([{ ...chat(), activity: { kind: 'waiting-on-you', count: 2 } }])
    expect(view.pill()?.textContent).toBe('Waiting on you: 2 questions')
    view.update([chat({ live: 'needs-you', tasks: [PROMPT] })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you')
    expect(view.arrived()).toBeNull()
  })

  it('pulses for a genuine retry prompt before any task summary exists', () => {
    const failure = worker('first', 'failed')
    const view = mount([chat({ finished: [failure] })])
    view.update([chat({ finished: [failure], running: [worker('retry', 'working')] })])
    expect(view.arrived()).toBeNull()
    view.update([
      chat({ finished: [failure], running: [worker('retry', 'working', { activity: 'waiting' })] })
    ])
    expect(view.pill()?.textContent).toBe('Waiting on you: 1 question')
    expect(view.arrived()).not.toBeNull()
  })

  it('does not replay item prompts after an incomplete activity read recovers', () => {
    const pending = chat({ tasks: [PROMPT] })
    const { activity: _activity, tasks: _tasks, ...incomplete } = pending
    const view = mount([pending])
    view.update([incomplete])
    view.update([pending])
    expect(view.arrived()).toBeNull()
  })

  it('keeps a real worker prompt visible and pulses during an incomplete activity read', () => {
    const prior = chat({ tasks: [PROMPT] })
    const { activity: _activity, tasks: _tasks, ...incomplete } = prior
    const waiting = worker('retry', 'working', { activity: 'waiting' })
    const view = mount([prior])
    view.update([{ ...incomplete, running: [waiting], runningTotal: 1 }])
    expect(view.pill()?.textContent).toBe('Waiting on you: 1 question')
    expect(view.arrived()).not.toBeNull()
    view.update([chat({ ...prior, running: [waiting], runningTotal: 1 })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you')
    expect(view.arrived()).toBeNull()
  })

  it('suppresses motion for a new prompt when reduced motion is enabled', () => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const style = document.createElement('style')
    style.textContent = readFileSync(
      'src/renderer/src/components/bots/bot-chat-activity-status.css',
      'utf8'
    )
    document.head.append(style)
    try {
      expect(media.matches).toBe(false)
      const view = mount([chat({ tasks: [WORKING] })])
      view.update([chat({ tasks: [WORKING, PROMPT] })])
      const dot = view.arrived()!
      expect(getComputedStyle(dot).animation).toBe('bot-activity-needs-arrive 1.5s ease-in-out 2')
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Vitest uses a happy-dom window in this file.
      const { device } = (window as unknown as HappyWindow).happyDOM.settings
      device.prefersReducedMotion = 'reduce'
      try {
        expect(media.matches).toBe(true)
        view.update([chat({ live: 'needs-you', tasks: [WORKING, PROMPT] })])
        expect(getComputedStyle(view.arrived()!).animation).toBe('none')
        expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you · 1 working')
      } finally {
        device.prefersReducedMotion = 'no-preference'
      }
    } finally {
      style.remove()
    }
  })

  it('keeps reminder and cancelled-worker updates steady, then shows a confirmed increase with reduced motion', () => {
    const running = worker('first', 'working')
    const cancelled: BotChatTreeWorker = { ...running, state: 'done', stopped: true, settledAt: 2 }
    const reminder: ChatTask = { ...PROMPT, state: { kind: 'needs-you', questions: 2 } }
    const waiting = worker('retry', 'working', { activity: 'waiting' })
    const style = document.createElement('style')
    style.textContent = readFileSync(
      'src/renderer/src/components/bots/bot-chat-activity-status.css',
      'utf8'
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Vitest uses a happy-dom window in this file.
    const { device } = (window as unknown as HappyWindow).happyDOM.settings
    document.head.append(style)
    device.prefersReducedMotion = 'reduce'
    try {
      const view = mount([chat({ tasks: [PROMPT], running: [running], runningTotal: 1 })])
      const originalDot = view.dot()
      const updated = chat({ tasks: [reminder], finished: [cancelled], finishedTotal: 1 })
      view.update([updated])
      expect(view.pill()?.getAttribute('aria-label')).toBe('1 needs you')
      expect(view.dot()).toBe(originalDot)
      expect(view.arrived()).toBeNull()

      view.update([chat({ ...updated, running: [waiting], runningTotal: 1 })])
      expect(view.pill()?.getAttribute('aria-label')).toBe('2 needs you')
      const arrived = view.arrived()
      expect(arrived).not.toBeNull()
      expect(arrived).not.toBe(originalDot)
      expect(getComputedStyle(arrived!).animation).toBe('none')
    } finally {
      device.prefersReducedMotion = 'no-preference'
      style.remove()
    }
  })
})
