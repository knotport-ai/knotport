import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useReadOnScreenAttention } from '@/attention/useReadOnScreenAttention'
import { ActivityUnreadProjectionHost } from '@/components/activity/inbox/ActivityUnreadProjectionHost'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { StatusBar } from '@/components/status-bar/StatusBar'
import { FIXTURE_REPO, makeWorktree } from '@/components/sidebar/worktree-card-slot-fixture-seeds'
import { defineFixture } from '@/component-fixtures/component-fixture'
import {
  botPanelPage,
  fixtureChat,
  fixtureCos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import { publishBotNeedsYou } from '@/lib/bot-catalog-snapshot'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type { AgentSessionHistoryPage } from '../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { ChatGroupWrite } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

function Workspace(): React.JSX.Element {
  const layout = useAppChromeLayout()
  const floatingWorkspace = useFloatingWorkspacePanel()
  useReadOnScreenAttention()
  const pin = new URLSearchParams(window.location.search).get('home') === 'hand-pin'
  return (
    <div className="app-layout fixed inset-0">
      <ConfirmationDialogProvider>
        <LinkRoutingPreferenceDialogProvider>
          <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
          <StatusBar floatingTerminalOpen={floatingWorkspace.open} />
          {pin ? <ActivityUnreadProjectionHost /> : null}
        </LinkRoutingPreferenceDialogProvider>
      </ConfirmationDialogProvider>
    </div>
  )
}

const sessionId = 'chat-cos'
const bot = {
  ...fixtureCos,
  name: 'Supershu',
  chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
  chatSessionId: sessionId
}
const tabId = structuredAgentSessionTabId(sessionId)
const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
const groupId = 'fixture-group'
const tab = makeStructuredChatTab({
  id: tabId,
  entityId: sessionId,
  worktreeId: workspaceId,
  groupId,
  label: bot.name,
  isPinned: true,
  executionHostId: bot.hostId
})
const question = 'Choose the group indicator'
const now = Date.now()
const startedAt = now - 60_000
const worker = {
  key: 'home-worker',
  title: 'Check sidebar spacing',
  state: 'running',
  startedAt
} as const
const messages: AgentJournalRenderItem['body'][] = [
  {
    kind: 'turn',
    turnId: 'earlier-turn',
    startedAt,
    state: 'completed',
    completedAt: now - 2000,
    outcome: 'success',
    durationMs: 58_000
  },
  {
    kind: 'message',
    role: 'user',
    blocks: [
      { type: 'text', text: 'What should a collapsed chat group show when a bot is working?' }
    ]
  },
  {
    kind: 'message',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: 'A small indicator on the right keeps the folder icon clear and aligns with the chat rows. The group name and count tell you what it contains.'
      }
    ]
  }
]

function setup(): void {
  const params = new URLSearchParams(window.location.search)
  const home = params.get('home')
  const topic = params.get('topic')
  const aligning = home === 'alignment'
  const auditing = home === 'alignment-audit'
  const pin = home === 'hand-pin'
  const asking = home !== 'unread' && home !== 'running' && !aligning
  const epoch = 'fixture-epoch'
  const cursor = (sequence: number) => ({ epoch, sequence })
  const bodies: AgentJournalRenderItem['body'][] = asking
    ? [
        ...messages,
        {
          kind: 'question',
          question,
          options: [
            { id: 'trailing', label: 'Trailing indicator' },
            { id: 'title', label: 'Beside the title' }
          ],
          resolution: {
            state: 'pending',
            selectedOptionId: null,
            resolvedAt: null,
            resolvedBy: null
          }
        }
      ]
    : messages
  const items = bodies.map((body, index): AgentJournalRenderItem => ({
    itemId: `journal-${index + 1}`,
    sequence: index + 1,
    revision: 1,
    observedAt: startedAt + index,
    ...(index === 0 ? {} : { turnScope: { kind: 'turn', turnItemId: 'journal-1' } }),
    body
  }))
  const page: AgentSessionHistoryPage = {
    sessionId,
    epoch,
    direction: 'tail',
    fence: 1,
    items,
    submissions: [],
    removedItemIds: [],
    window: { oldest: cursor(1), newest: cursor(items.length), nextCursor: cursor(items.length) },
    liveCursor: cursor(items.length),
    hasOlder: false,
    hasNewer: false,
    hostNow: now,
    working: false
  }
  const chats = [
    fixtureChat(sessionId, 'Home Chat', {
      origin: 'home',
      tab: true,
      live: asking ? 'needs-you' : 'replying',
      unread: home === 'unread' || asking,
      running: home === 'leaf' || aligning ? [] : [worker],
      ...(aligning
        ? {
            activity: { kind: 'working', on: null, with: [] },
            finished: [
              'github/verify',
              'dolphin',
              'Check formatting',
              'Review tests',
              'Summarize'
            ].map((title, index) => ({
              key: `alignment-worker-${index}`,
              title,
              state: 'done',
              startedAt,
              ...(index === 0 ? { stopped: true as const } : {})
            }))
          }
        : {}),
      ...(asking ? { turnDone: { paneKey: chatPaneKey(sessionId), at: startedAt + 2 } } : {})
    }),
    fixtureChat('sidebar', 'Sidebar layout', { live: topic ? 'replying' : 'needs-you' }),
    fixtureChat('terminal', 'Terminal check', { unread: topic !== 'running' }),
    fixtureChat('routing', 'Routing check', { running: [{ ...worker, key: 'routing-worker' }] }),
    fixtureChat('timneh', 'Notes'),
    fixtureChat('loose-running', 'Prepare smoke-test output', {
      live: 'replying',
      running: [{ ...worker, key: 'smoke-worker', title: 'Review smoke-test logs' }]
    }),
    fixtureChat('loose-idle', 'Draft release notes')
  ]
  const workspace = makeWorktree(
    { id: 'layout-workspace', name: 'Layout workspace', agents: [] },
    now
  )
  if (auditing) {
    const tasks = Array.from({ length: 7 }, (_, index): ChatTask => ({
      uid: `layout-task-${index}`,
      number: index + 1,
      title: `Layout task ${index + 1}`,
      state: { kind: 'working', with: [] },
      workerKeys: index === 0 ? ['task-worker'] : []
    }))
    const from = { kind: 'bot', botId: 'fixture-reviewer', name: 'Reviewer' } as const
    chats.push(
      fixtureChat('layout-children', 'Audit chat children', {
        activity: { kind: 'waiting-on-you', count: 1 },
        running: [{ ...worker, key: 'layout-spinner', title: 'Running layout worker' }]
      }),
      fixtureChat('layout-tasks', 'Audit tasks', {
        tasks,
        running: [{ ...worker, key: 'task-worker', title: 'Nested task worker' }],
        requests: [
          { from, messageId: 'layout-request', purpose: 'question', subject: 'Check the title' }
        ]
      }),
      fixtureChat('layout-negotiation', 'Audit negotiations', {
        live: 'replying',
        negotiation: { kind: 'person', name: 'Taylor' },
        running: [{ ...worker, key: 'negotiation-worker', title: 'Negotiation worker' }]
      }),
      fixtureChat('layout-handoff', 'Audit handoff', {
        activity: { kind: 'handed', to: [from], questions: 0, tasks: 1 }
      }),
      fixtureChat('former-home', 'Earlier Home Chat', { formerHomeAt: startedAt, closed: true })
    )
    useAppStore.setState({
      repos: [FIXTURE_REPO],
      worktreesByRepo: { [FIXTURE_REPO.id]: [workspace] },
      worktreeCardProperties: ['status', 'branch']
    })
  }
  let groups = [
    { id: 'knotport', name: 'Knotport', order: 0, collapsed: true, nameLocked: true },
    { id: 'timneh', name: 'Timneh', order: 1, collapsed: true, nameLocked: true }
  ]
  const assignments = Object.fromEntries(
    ['sidebar', 'terminal', 'routing', 'timneh'].map((id, order) => [
      id,
      { groupId: id === 'timneh' ? 'timneh' : 'knotport', order, source: 'manual', locked: true }
    ])
  )
  let revision = 0
  const topics = () => ({
    ...emptyChatTopics(),
    groups,
    assignments,
    viewMode: auditing ? 'time' : 'topic',
    revision
  })
  const tasks =
    topic || pin
      ? [
          makeTestBotItem(1, {
            title: 'Draft the next update',
            status: 'needs_you',
            owner: { botId: bot.id, name: bot.name },
            question: {
              eventId: 'draft-question',
              text: 'Ready to share the draft?',
              intent: 'decision'
            },
            lastActivityAt: now
          })
        ]
      : []
  stubBotPanel(
    { workers: [], inProgress: [], completed: [], waits: [], automations: [] },
    bot,
    chats,
    tasks
  )()
  if (pin) {
    useAppStore.setState(({ settings }) => ({
      pinnedBotChatIds: ['sidebar'],
      ...(settings && { settings: { ...settings, experimentalActivityCenter: true } })
    }))
  }
  publishBotNeedsYou('local', { counts: { [bot.id]: tasks.length }, at: now })
  Reflect.set(window.api.app, 'attachedDesktop', false)
  Reflect.set(window.api.people, 'nearby', undefined)
  const preflight = { git: { installed: true }, gh: { installed: true, authenticated: true } }
  Reflect.set(window.api.preflight, 'check', async () => preflight)
  useAppStore.setState({ preflightStatus: preflight })
  const runtime = window.api.runtime
  const status = createCompatibleRuntimeStatusResponse('fixture')
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    getStatus: async () => status.result,
    call: async (request: Parameters<typeof runtime.call>[0]) => {
      switch (request.method) {
        case 'status.get':
          return status
        case 'bots.chatTree':
          return auditing
            ? { ok: true, result: { chats, workspaceChats: { [workspace.id]: 'layout-children' } } }
            : runtime.call(request)
        case 'bots.chats.group.list':
          return { ok: true, result: topics() }
        case 'bots.chats.group.write': {
          const parsed = ChatGroupWrite.safeParse(request.params)
          if (!parsed.success || parsed.data.change.action !== 'collapse') {
            return runtime.call(request)
          }
          const { id, collapsed } = parsed.data.change
          groups = groups.map((group) => (group.id === id ? { ...group, collapsed } : group))
          revision += 1
          return { ok: true, result: topics() }
        }
        case 'agentSession.history':
          return { ok: true, result: { ok: true, page } }
        case 'bots.chat.open':
          return { ok: true, result: { sessionId } }
        case 'pairedServerAsks.list':
          return { ok: true, result: { cards: [] } }
        default:
          return runtime.call(request)
      }
    },
    subscribe: async ({ method }: { method: string }, receive: (response: unknown) => void) => {
      if (method === 'agentSession.subscribe') {
        receive({
          ok: true,
          result: { type: 'snapshot', sessionId, page, fence: 1, hostNow: now },
          _meta: { runtimeId: 'fixture' }
        })
      }
      return { unsubscribe: () => {} }
    }
  })
}

export const fullWindow = defineFixture({
  width: 1080,
  setup,
  store: {
    ...botPanelPage(true, 'waiting'),
    workspaceSessionReady: true,
    persistedUIReady: true,
    activeView: 'terminal',
    activeWorktreeId: workspaceId,
    activeWorkspaceKey: workspaceId,
    sidebarOpen: true,
    sidebarWidth: 280,
    rightSidebarOpen: true,
    rightSidebarWidth: 280,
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
  render: () => <Workspace />
})
