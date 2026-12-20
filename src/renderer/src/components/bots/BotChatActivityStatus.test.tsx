// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Bot } from '../../../../shared/bot-types'
import { pickChatActivity } from '../../../../shared/bots/bot-chat-activity'
import { botChatTreeDispatchWorker } from '../../../../shared/bots/bot-chat-tree-model'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import { BotChatActivityStatus } from './BotChatActivityStatus'

const tree = vi.hoisted(() => ({ chats: [] as BotChatTreeChat[], landed: true }))

vi.mock('./use-bot-chat-tree', () => ({ useBotOwnChatTree: () => tree }))
vi.mock('@/lib/bot-hosts', () => ({
  botRefKey: (bot: Bot) => `${bot.hostId}\u0000${bot.id}`,
  botTarget: () => null
}))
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
// The popover's rows stand in as their task or worker, so the test reads which ones it lists.
vi.mock('./BotChatTaskRow', () => ({
  BotChatTaskRow: ({ task }: { task: ChatTask }) => (
    <div data-task-row={task.uid} data-state={task.state.kind}>
      {task.title}
    </div>
  )
}))
vi.mock('./BotChatTreeWorkerRow', () => ({
  BotChatTreeWorkerRow: ({ worker }: { worker: BotChatTreeWorker }) => (
    <div data-worker-row={worker.key}>{worker.title}</div>
  )
}))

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

function task(uid: string, state: ChatTask['state'], workerKeys: string[] = []): ChatTask {
  return { uid, number: uid.length, title: `Task ${uid}`, state, workerKeys }
}

const WORKING = task('working-a', { kind: 'working', with: [] })
const WORKING_B = task('working-b', { kind: 'working', with: [] })
const WAITING = task('waiting', { kind: 'waiting', on: 'CI' })
const DECIDE = task('decide', { kind: 'needs-you', questions: 1, intent: 'decision' })
const ACCEPT = task('accept', {
  kind: 'needs-you',
  questions: 1,
  intent: 'verify',
  delivery: true,
  prompt: 'Ship the onboarding copy'
})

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
      itemsWaiting: entry.tasks?.filter((row) => row.state.kind === 'needs-you').length ?? 0,
      workingOn: entry.tasks?.find((row) => row.state.kind === 'working')?.title ?? null,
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
  return botChatTreeDispatchWorker(
    {
      chatId: 'chat-a',
      dispatch: {
        id: dispatchId,
        chatId: 'chat-a',
        settled: false,
        failed: false,
        at: 2,
        worktreeId: null
      }
    },
    {
      dispatchId,
      taskId: 'worker-task',
      runId: 'fixture-run',
      title: `Worker ${dispatchId}`,
      agent: 'codex',
      state,
      liveness: 'live',
      host: 'local',
      worktreeId: null,
      paneKey: null,
      chatSessionId: null,
      startedAt: 1,
      settledAt: null,
      ...fields
    }
  )
}

function mount(chats: BotChatTreeChat[]) {
  tree.chats = chats
  const view = render(
    <TooltipProvider>
      <BotChatActivityStatus bot={BOT} sessionId="chat-a" />
    </TooltipProvider>
  )
  return {
    ...view,
    pill: () => view.container.querySelector<HTMLElement>('[data-bot-chat-activity-pill]'),
    open: () => {
      fireEvent.click(view.container.querySelector('[data-bot-chat-activity-pill]')!)
      return within(document.body.querySelector<HTMLElement>('[data-bot-chat-active-rows]')!)
    }
  }
}

afterEach(cleanup)

describe('BotChatActivityStatus', () => {
  it('hides while the chat only waits on the owner, with no work running', () => {
    const view = mount([
      chat({
        live: 'needs-you',
        tasks: [DECIDE, ACCEPT],
        running: [worker('asks', 'working', { activity: 'waiting' })],
        runningTotal: 1
      })
    ])
    expect(view.pill()).toBeNull()
    expect(view.container.querySelector('[data-bot-chat-activity]')).toBeNull()
    expect(view.container.textContent).toBe('')
  })

  it('never falls back to a Waiting on you line before task rows arrive', () => {
    const view = mount([
      { ...chat({ live: 'needs-you' }), activity: { kind: 'waiting-on-you', count: 2 } }
    ])
    expect(view.container.textContent).toBe('')
  })

  it('hides for items that only wait on something else', () => {
    expect(mount([chat({ tasks: [WAITING, DECIDE] })]).pill()).toBeNull()
  })

  it('counts only working items and running workers beside items that need the owner', () => {
    const held = worker('held', 'working', { activity: 'working' })
    const loose = worker('loose', 'working', { activity: 'working' })
    const view = mount([
      chat({
        live: 'needs-you',
        tasks: [DECIDE, ACCEPT, { ...WORKING, workerKeys: [held.key] }, WORKING_B, WAITING],
        running: [held, loose],
        runningTotal: 2
      })
    ])
    const pill = view.pill()!
    expect(pill.getAttribute('aria-label')).toBe('2 working · 1 running')
    expect(pill.textContent).toBe('2 working·1 running')
    expect(pill.getAttribute('data-live')).toBe('true')
    expect(
      [...pill.querySelectorAll('[data-bot-chat-activity-label]')].map((label) =>
        label.getAttribute('data-bot-chat-activity-label')
      )
    ).toEqual(['working', 'running'])
    // No Needs you count, peach segment or hand mark in the header.
    expect(pill.querySelector('[data-bot-chat-activity-dot="needs-you"]')).toBeNull()
    expect(pill.querySelector('svg[data-bot-item-status="needs_you"]')).toBeNull()
    expect(pill.textContent).not.toMatch(/needs you|waiting/i)

    const rows = view.open()
    const popover = document.body.querySelector<HTMLElement>('[data-slot="popover-content"]')!
    expect(popover.getAttribute('aria-label')).toBe('2 working · 1 running')
    expect(
      [...popover.querySelectorAll('[data-task-row]')].map((row) =>
        row.getAttribute('data-task-row')
      )
    ).toEqual(['working-a', 'working-b'])
    expect(
      [...popover.querySelectorAll('[data-worker-row]')].map((row) =>
        row.getAttribute('data-worker-row')
      )
    ).toEqual([loose.key])
    expect(rows.getByRole('group', { name: 'In progress' })).toBeTruthy()
    expect(rows.getByRole('group', { name: 'Running' })).toBeTruthy()
    expect(popover.textContent).not.toMatch(/Decide|Verify|Needs you|Ready for|Waiting/)
  })

  it('shows a lone running count with its workers under no heading', () => {
    const loose = worker('loose', 'working', { activity: 'working' })
    const view = mount([chat({ tasks: [DECIDE], running: [loose], runningTotal: 1 })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('1 running')
    const rows = view.open()
    expect(rows.queryAllByRole('group')).toHaveLength(0)
    expect(rows.getByText(`Worker loose`)).toBeTruthy()
    expect(document.body.querySelector('[data-task-row]')).toBeNull()
  })

  it('keeps a worker the chat still waits on out of Running', () => {
    const asks = worker('asks', 'working', { activity: 'waiting' })
    const view = mount([chat({ tasks: [WORKING], running: [asks], runningTotal: 1 })])
    expect(view.pill()?.getAttribute('aria-label')).toBe('1 working')
    view.open()
    expect(document.body.querySelector('[data-worker-row]')).toBeNull()
  })

  it('follows the chat across a /clear and ignores other chats', () => {
    const view = mount([
      chat({ chatId: 'chat-b', tasks: [WORKING, WORKING_B] }),
      chat({ chatId: 'chat-first', liveSessionId: 'chat-a', tasks: [WORKING] })
    ])
    expect(view.pill()?.getAttribute('aria-label')).toBe('1 working')
  })
})
