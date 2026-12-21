import { openBotItem } from '@/components/bots/items/bot-item-open'
import { defineDesktopFilePreviewFixture, fixtureReportPath } from './desktop-file-preview-fixture'
import type { StructuredAgentSessionSendMutation } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { ChatWorkspaceFixture } from './ChatWorkspaceFixture'
import { botItemDeliveryAsk } from '../../../../shared/bots/bot-item-delivery'
import { botItemQuestionView } from '../../../../shared/bots/bot-item-ask'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { chatChoiceFixture } from './chat-choice-fixture'
import { FixtureNearby, nearbySnapshot } from '../../component-fixtures/fixture-nearby'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { botPanelPage, fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { stubBots } from '../../component-fixtures/fixture-bots'
import Sidebar from '../sidebar'
import { FixturePeople, readySnapshot } from '../../component-fixtures/fixture-people'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTabGroup, makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { DndContext } from '@dnd-kit/core'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { makeSharedView, specialistBot } from '../bots/items/shared-task.test-fixture'
import TabGroupPanel from '../tab-group/TabGroupPanel'
import { NativeChatSurfaceHost } from './pane/routing/NativeChatSurfaceHost'

const bot = {
  ...fixtureCos,
  name: 'Release coordinator',
  chatSessionId: 'chat-release'
}
const sessionId = bot.chatSessionId
const tabId = structuredAgentSessionTabId(sessionId)
const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
const groupId = 'fixture-group'
const tab = {
  ...makeUnifiedTab({
    id: tabId,
    entityId: sessionId,
    worktreeId: workspaceId,
    groupId,
    contentType: 'agent-session'
  }),
  contentType: 'agent-session' as const,
  agentSessionAgent: 'claude' as const,
  executionHostId: bot.hostId,
  label: 'Home',
  isPinned: true
}
const noop = (): void => {}

function setup(filePreview = false): void {
  const params = new URLSearchParams(window.location.search)
  if (
    params.has('unsigned') ||
    params.has('choice') ||
    params.has('offer') ||
    params.has('queue')
  ) {
    Reflect.set(window.api, 'app', { ...window.api.app, attachedDesktop: false })
  }
  if (params.has('choice')) {
    Reflect.set(window.api.people, 'nearby', undefined)
  }
  const count = params.has('long') ? 190 : 4
  const epoch = 'fixture-epoch'
  const cursor = (sequence: number) => ({ epoch, sequence })
  const now = Date.now() - count * 1000
  const sampleMessages = [
    'Can you check the rollout schedule?',
    'The release notes are ready to share.',
    'Please check the smoke test results.'
  ]
  const items = Array.from({ length: count }, (_, index): AgentJournalRenderItem => ({
    itemId: `fixture-message-${index}`,
    revision: 1,
    sequence: index + 1,
    observedAt: now + index * 1000,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'message',
      role: 'user',
      blocks: [
        {
          type: 'text',
          text:
            index === count - 1
              ? 'Please review the three pending release decisions.'
              : sampleMessages[index % sampleMessages.length]!
        }
      ]
    }
  }))
  const choice = chatChoiceFixture(items, bot.id, sessionId, epoch)
  const page: AgentSessionHistoryPage = {
    sessionId,
    epoch,
    direction: 'tail',
    fence: 1,
    items,
    removedItemIds: [],
    submissions: [],
    window: { oldest: cursor(1), newest: cursor(count), nextCursor: cursor(count) },
    liveCursor: cursor(count),
    hasOlder: false,
    hasNewer: false,
    hostNow: now,
    working: false
  }
  if (params.has('queue')) {
    page.queuedMessages = [
      'Read the checklist.',
      'Confirm the pilot.',
      'Send the release notes.'
    ].map((text, position) => ({
      messageId: `queued-${position}`,
      position,
      state: 'waiting',
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] }
    }))
  }
  const tasks = [
    'Approve the rollout window',
    'Confirm the release notes',
    'Review the smoke test'
  ].map((title, index) => {
    const view = makeSharedView()
    return {
      ...view,
      id: `release-decision-${index}`,
      origin: { ...view.origin, title, uid: `decision-${index}`, number: index + 1 },
      mirror: { ...view.mirror!, chatId: sessionId, sessionId }
    }
  })
  const requests = { tasks: params.has('review') ? tasks : [], approvals: [] }
  if (params.has('review')) {
    Reflect.set(window, 'setFixtureRequestCount', (count: number) => {
      requests.tasks = tasks.slice(0, count)
      emitBotsChangedWindowEvent(bot.hostId)
    })
  }
  const data = {
    ask: params.has('ask')
      ? {
          context: 'The smoke tests passed on both platforms.',
          questions: [
            { prompt: 'Start the pilot?', options: [{ label: 'Start now' }, { label: 'Wait' }] }
          ]
        }
      : botItemDeliveryAsk('The release notes are ready. Both platforms passed the smoke tests.'),
    text: params.has('ask') ? 'Start the pilot?' : 'Accept this delivery?'
  }
  const item = makeTestBotItem(filePreview ? 98 : 88, {
    uid: 'delivery',
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    chat: { kind: 'home', id: sessionId, title: 'Home' },
    title: filePreview ? 'Review the agent memory report' : 'Review the release notes',
    owner: { botId: bot.id, name: bot.name },
    status: 'needs_you',
    question: botItemQuestionView('ask', data)
  })
  const view = {
    item,
    events: [
      ...Array.from({ length: params.has('history') ? 12 : 0 }, (_, i) => ({
        id: `history-${i}`,
        kind: 'commented',
        actor: { kind: 'owner' },
        data: {
          text: `Update ${i + 1}. ${
            [
              'The smoke tests passed on both platforms.',
              'I checked the links in the rollout guide.',
              'The release notes match the build.'
            ][i % 3]
          }`
        },
        at: Date.now() - (15 - i) * 60000
      })),
      {
        id: 'ask',
        kind: 'commented',
        actor: { kind: 'bot', botId: bot.id, chatId: sessionId },
        data: filePreview
          ? {
              text: `The memory prompt review is ready. [Memory-Prompt-RE.pdf](file://${fixtureReportPath})`
            }
          : data,
        at: Date.now() - 10000
      }
    ]
  }
  if (params.has('decision')) {
    const entry = { uid: 'delivery', number: 88, title: item.title, status: 'needs_you' as const }
    items.at(-2)!.body = {
      kind: 'bot-item-note',
      by: 'bot',
      noteId: 'delivery',
      entries: [
        { ...entry, event: 'commented', text: data.text, question: { id: 'ask', text: data.text } },
        { ...entry, event: 'status', from: 'working', to: 'needs_you' }
      ]
    }
  }
  stubBots([bot, specialistBot], undefined, {
    record: (call) => {
      choice.record(call)
      if (call.method === 'bots.items.owner.comment') {
        const text =
          typeof call.params === 'object' && call.params && 'text' in call.params
            ? String(call.params.text)
            : ''
        Object.assign(item, {
          status: text.includes('Accept') ? 'done' : 'working',
          question: null,
          version: item.version + 1
        })
        Object.assign(view, {
          events: [
            ...view.events,
            {
              id: 'answer',
              kind: 'commented',
              actor: { kind: 'owner' },
              data: { answers: 'ask', text },
              at: Date.now()
            }
          ]
        })
        emitBotsChangedWindowEvent(bot.hostId)
      }
    },
    results: {
      ...choice.results,
      'bots.tidyUp.get': { tidyUp: null },
      'bots.items.owner.show': view,
      'bots.items.owner.comment': {},
      'bots.items.owner.opened': {},
      'bots.items.owner.list': {
        items: params.has('decision') ? [item] : [],
        counts: {},
        seenEventId: 'e0'
      },
      'bots.activity': {
        activity: { workers: [], inProgress: [], completed: [], automations: [], waits: [] }
      },
      'bots.offer.answer': { sent: true },
      'bots.update': { bot },

      'agentSession.history': { ok: true, page },
      'agentSession.hold': {},
      ...(params.has('unsigned')
        ? {
            'agentSession.send': {
              ok: false,
              refusal: {
                code: 'agent_session_operation_invalid',
                message: 'Sign in first.',
                details: { reason: 'notSignedIn', account: 'system' }
              }
            },
            'agentSession.modelCatalog': {
              origin: 'unknown',
              unavailable: { reason: 'notSignedIn', account: 'system' }
            }
          }
        : {}),
      'agentSession.release': {},
      'pairedServerAsks.list': { cards: [] },
      'bots.chats.group.list': emptyChatTopics(),
      'bots.items.owner.sharedRequests': requests
    }
  })
  const runtime = window.api.runtime
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: { method: string; params: StructuredAgentSessionSendMutation }) =>
      params.has('choice') && request.method === 'agentSession.send'
        ? choice.comment(request.params)
        : runtime.call(request),
    getStatus: async () => choice.results['status.get'],
    subscribe: async ({ method }: { method: string }, receive: (response: unknown) => void) => {
      if (method === 'agentSession.subscribe') {
        const unsubscribe = choice.listen(receive)
        const result: AgentSessionSubscribeEvent = {
          type: 'snapshot',
          sessionId,
          page,
          fence: 1,
          hostNow: now
        }
        receive({ id: 'fixture', ok: true, result, _meta: { runtimeId: 'fixture' } })
        return { unsubscribe }
      }
      return { unsubscribe: noop }
    }
  })
}

export const botChat = defineFixture({
  width: 960,
  store: {
    sidebarOpen: true,
    sidebarWidth: 240,
    activeWorktreeId: workspaceId,
    activeWorkspaceKey: workspaceId,
    activeGroupIdByWorktree: { [workspaceId]: groupId },
    folderWorkspaces: [makeFolderWorkspace({ id: bot.folderWorkspaceId, name: bot.name })],
    unifiedTabsByWorktree: { [workspaceId]: [tab] },
    groupsByWorktree: {
      [workspaceId]: [
        makeTabGroup({
          id: groupId,
          worktreeId: workspaceId,
          activeTabId: tabId,
          tabOrder: [tabId]
        })
      ]
    }
  },
  setup: () => setup(),
  render: () => (
    <ConfirmationDialogProvider>
      <FixturePeople snapshot={readySnapshot([])}>
        <div
          className="flex bg-background"
          style={{ height: location.search.includes('choice') ? 820 : 560 }}
        >
          <FixtureNearby snapshot={nearbySnapshot()}>
            <Sidebar />
          </FixtureNearby>
          <main className="relative flex min-w-0 flex-1 flex-col">
            <DndContext>
              <TabGroupPanel
                groupId={groupId}
                worktreeId={workspaceId}
                isVisible
                isFocused
                hasSplitGroups={false}
                reserveClosedExplorerToggleSpace={false}
                reserveCollapsedSidebarHeaderSpace={false}
              />
              <NativeChatSurfaceHost activeWorktreeId={workspaceId} isTerminalViewActive />
            </DndContext>
          </main>
        </div>
      </FixturePeople>
    </ConfirmationDialogProvider>
  )
})

export const choices = defineFixture({
  ...botChat,
  store: {
    ...botPanelPage(true, null),
    ...botChat.store,
    workspaceSessionReady: true,
    persistedUIReady: true,
    activeView: 'terminal',
    layoutByWorktree: { [workspaceId]: { type: 'leaf', groupId } }
  },
  render: () => <ChatWorkspaceFixture />
})

export const filePreview = defineDesktopFilePreviewFixture(
  choices,
  tab,
  () => setup(true),
  () => openBotItem(bot, 'delivery')
)
