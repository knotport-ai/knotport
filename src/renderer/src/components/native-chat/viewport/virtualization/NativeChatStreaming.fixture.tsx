import { useLayoutEffect } from 'react'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { makeTestBotItem } from '../../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../../shared/bots/bot-items'
import { appendSendHistory, fixtureSend, sendDecision } from './native-chat-send-fixture'
import { appendSettlingHistory, fixtureSettle } from './native-chat-settling-fixture'
import { fixtureReconnectStorm } from './native-chat-reconnect-fixture'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { botPanelPage, fixtureCos } from '@/component-fixtures/fixture-bot-panel'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTabId } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { ChatWorkspaceFixture } from '../../ChatWorkspaceFixture'
import { useAppStore } from '@/store'

const bot = { ...fixtureCos, name: 'Atlas', agent: 'codex' as const, chatSessionId: 'chat-cos' }
const sessionId = bot.chatSessionId
const tabId = structuredAgentSessionTabId(sessionId)
const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
const epoch = 'fixture-epoch'
const cursor = (sequence: number) => ({ epoch, sequence })
const groupId = 'fixture-group'
const tab = makeStructuredChatTab({
  id: tabId,
  entityId: sessionId,
  worktreeId: workspaceId,
  groupId,
  label: bot.name,
  isPinned: true,
  executionHostId: 'local'
})

// Drive the full workspace with synthetic journal and queue data. The attached web viewer
// only hydrates history, so use the desktop subscription path for streaming revisions.
function setup(send = false, activity = false, settling = false) {
  const now = Date.now()
  Reflect.set(window.api, 'app', { ...window.api.app, attachedDesktop: false })
  Reflect.set(window.api.people, 'nearby', undefined)
  const items: AgentJournalRenderItem[] = []
  function append(body: AgentJournalRenderItem['body'], turn: number) {
    const sequence = items.length + 1
    items.push({
      itemId: `item-${sequence}`,
      sequence,
      revision: 1,
      observedAt: now - (240 - turn) * 6000,
      ...(body.kind === 'turn'
        ? {}
        : { turnScope: { kind: 'turn' as const, turnItemId: `item-${3 * turn + 1}` } }),
      body
    })
  }
  for (let i = 0; i <= 240; i++) {
    const startedAt = now - (240 - i) * 6000
    append(
      {
        kind: 'turn',
        turnId: String(i),
        startedAt,
        ...(i === 240
          ? { state: 'running' as const }
          : {
              state: 'completed' as const,
              outcome: 'success' as const,
              completedAt: startedAt + 3000,
              durationMs: 3000
            })
      },
      i
    )
    append(
      {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: `Check the release notes for build ${i}.` }]
      },
      i
    )
    append(
      {
        kind: 'message',
        role: 'assistant',
        blocks: [
          {
            type: 'text',
            text:
              i === 240
                ? 'I am checking the changes.'
                : `Build ${i} passed the release checks. The release notes are ready for review.`
          }
        ]
      },
      i
    )
  }
  if (send) {
    appendSendHistory(items, now)
  }
  if (settling) {
    appendSettlingHistory(items, now)
  }
  const tail = items.at(-1)!
  const report = [
    'The release notes now cover the new keyboard shortcuts and the sidebar fixes.',
    'I checked the installation steps against the latest build and found one outdated command.',
    'The updated instructions work on a clean checkout. The screenshots match the current settings panel.',
    'I am reviewing the remaining links and checking that each example uses the new command.'
  ].join(' ')
  const page: AgentSessionHistoryPage = {
    sessionId,
    epoch,
    direction: 'tail',
    fence: 1,
    items,
    removedItemIds: [],
    submissions: [],
    queuedMessages: [
      {
        messageId: 'next',
        position: 0,
        state: 'waiting',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Compare the last two builds.' }]
        }
      }
    ],
    window: { oldest: cursor(1), newest: cursor(items.length), nextCursor: cursor(items.length) },
    liveCursor: cursor(items.length),
    hasOlder: false,
    hasNewer: false,
    hostNow: now,
    working: !send
  }
  if (send) {
    page.queuedMessages = []
  }
  const preflight = { git: { installed: true }, gh: { installed: true, authenticated: true } }
  Reflect.set(window.api.preflight, 'check', async () => preflight)
  useAppStore.setState({ preflightStatus: preflight })
  const task = makeTestBotItem(88, {
    uid: 'fixture-release-activity',
    title: 'Verify release notes',
    description: 'Record the checks for this release and confirm the notes are ready.',
    status: 'working',
    owner: { botId: bot.id, name: bot.name }
  })
  const events: BotItemEvent[] = Array.from({ length: 25 }, (_, index) => ({
    id: `e${index + 1}`,
    kind: 'commented',
    actor: { kind: 'bot', botId: bot.id, chatId: sessionId },
    data: { text: `Check ${index + 1}: reviewed the release notes and recorded the result.` },
    at: now - (25 - index) * 300000
  }))
  stubBots([bot], undefined, {
    results: {
      'bots.tidyUp.get': { tidyUp: null },
      'bots.items.owner.show': activity ? { item: task, events } : sendDecision,
      'agentSession.history': { ok: true, page },
      'agentSession.hold': {},
      'bots.activity': {
        activity: { workers: [], inProgress: [], completed: [], automations: [], waits: [] }
      },
      'bots.chats.group.list': { groups: [], assignments: {}, viewMode: 'topic' },
      'bots.items.owner.list': { items: activity ? [task] : [], counts: {}, seenEventId: 'e0' },
      'bots.items.owner.opened': {},
      'agentSession.release': {},
      'pairedServerAsks.list': { cards: [] }
    }
  })
  if (activity) {
    const runtime = window.api.runtime
    Reflect.set(window.api, 'runtime', {
      ...runtime,
      call: (request: Parameters<typeof runtime.call>[0]) =>
        request.method === 'bots.items.owner.comment'
          ? new Promise(() => {})
          : runtime.call(request)
    })
  }
  const connect = send
    ? fixtureSend(page)
    : settling
      ? fixtureSettle(page)
      : fixtureReconnectStorm(page)
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    getStatus: async () => createCompatibleRuntimeStatusResponse('fixture').result,
    subscribe: async ({ method }: { method: string }, receive: (response: unknown) => void) => {
      if (method !== 'agentSession.subscribe') {
        return { unsubscribe: () => {} }
      }
      const emit = (result: AgentSessionSubscribeEvent) =>
        receive({ id: 'fixture', ok: true, result, _meta: { runtimeId: 'fixture' } })
      const emitRow = (row: AgentJournalRenderItem) =>
        emit({
          type: 'batch',
          sessionId,
          working: true,
          batch: {
            cursor: cursor(row.sequence + row.revision - 1),
            removedItemIds: [],
            submissions: [],
            items: [row]
          }
        })

      let tick = 0
      const step = () => {
        tick++
        emitRow({
          ...tail,
          revision: tick + 1,
          body: {
            kind: 'message',
            role: 'assistant',
            blocks: [
              { type: 'text', text: `I am checking the changes. ${report.slice(0, tick * 3)}` }
            ]
          }
        })
      }
      window.addEventListener('fixture-stream-reply', step)
      const disconnect = connect(emit)
      return {
        unsubscribe: () => {
          disconnect()
          window.removeEventListener('fixture-stream-reply', step)
        }
      }
    }
  })
}

function ActivityWorkspace() {
  useLayoutEffect(() => openBotItem(bot, 'fixture-release-activity'), [])
  return <ChatWorkspaceFixture />
}

function streamingFixture(send: boolean, activity = false, settling = false) {
  return defineFixture({
    width: 1240,
    setup: () => setup(send, activity, settling),
    store: {
      ...botPanelPage(true, send ? null : 'working'),
      workspaceSessionReady: true,
      persistedUIReady: true,
      activeView: 'terminal',
      activeWorktreeId: workspaceId,
      sidebarOpen: true,
      rightSidebarOpen: true,
      ...(activity ? { rightSidebarWidth: 456 } : {}),
      folderWorkspaces: [makeFolderWorkspace({ id: bot.folderWorkspaceId, name: bot.name })],
      unifiedTabsByWorktree: { [workspaceId]: [tab] },
      groupsByWorktree: {
        [workspaceId]: [
          { id: groupId, worktreeId: workspaceId, activeTabId: tabId, tabOrder: [tabId] }
        ]
      },
      activeGroupIdByWorktree: { [workspaceId]: groupId },
      layoutByWorktree: { [workspaceId]: { type: 'leaf', groupId } }
    },
    render: () => (activity ? <ActivityWorkspace /> : <ChatWorkspaceFixture />)
  })
}
export const long = streamingFixture(false)
export const sending = streamingFixture(true)
export const taskActivity = streamingFixture(false, true)
export const settling = streamingFixture(false, false, true)
