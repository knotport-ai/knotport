import { useReduceVisualEffects } from '@/hooks/theme/use-reduce-visual-effects'
import { AppleAccess } from '../../../../shared/bots/apple-events'
import { connectorOfferBody } from '../../../../shared/bots/bot-connector-offer'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useReadOnScreenAttention } from '@/attention/useReadOnScreenAttention'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { StatusBar } from '@/components/status-bar/StatusBar'
import { defineFixture } from '@/component-fixtures/component-fixture'
import {
  botPanelPage,
  fixtureChat,
  fixtureCos,
  stubBotPanel
} from '@/component-fixtures/fixture-bot-panel'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type { AgentSessionHistoryPage } from '../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { emptyChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

function Workspace(): React.JSX.Element {
  useReduceVisualEffects(params.has('reduce'))
  const layout = useAppChromeLayout()
  const floatingWorkspace = useFloatingWorkspacePanel()
  useReadOnScreenAttention()
  return (
    <div className="app-layout fixed inset-0">
      <ConfirmationDialogProvider>
        <LinkRoutingPreferenceDialogProvider>
          <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
          <StatusBar floatingTerminalOpen={floatingWorkspace.open} />
        </LinkRoutingPreferenceDialogProvider>
      </ConfirmationDialogProvider>
    </div>
  )
}

// Synthetic journal and permission state for real workspace layout checks. No native requests.
const params = new URLSearchParams(window.location.search)
const ready = params.has('ready')
const slack = params.has('slack')
const sessionId = 'chat-cos'
const bot = {
  ...fixtureCos,
  name: 'Tomorrow',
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
const now = Date.now()
const startedAt = now - 5000
const messages: AgentJournalRenderItem['body'][] = [
  {
    kind: 'turn',
    turnId: 'earlier-turn',
    startedAt,
    state: 'completed',
    completedAt: now - 2000,
    outcome: 'success',
    durationMs: 3_000
  },
  {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Plan my week around deadlines and meetings.' }]
  },
  {
    kind: 'message',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: 'I’ll map out deadlines and free time.\n\nConnect both to get started.'
      }
    ]
  },
  connectorOfferBody(
    {
      botId: bot.id,
      source: slack ? 'slack' : 'apple-calendar',
      group: {
        sessionId,
        offerGroupId: 'review',
        continuationLabel: 'Build my week ahead',
        continuationPrompt: 'Build my week ahead',
        requiredConnectorIds: slack ? ['slack', 'linear'] : ['apple-calendar', 'apple-reminders']
      }
    },
    bot.name
  )
]

function setup(): void {
  const epoch = 'fixture-epoch'
  const cursor = (sequence: number) => ({ epoch, sequence })
  const items = messages.map((body, index): AgentJournalRenderItem => ({
    itemId: `journal-${index + 1}`,
    sequence: index + 1,
    revision: 1,
    observedAt: startedAt + index,
    ...(index === 0 || body.kind === 'status'
      ? {}
      : { turnScope: { kind: 'turn', turnItemId: 'journal-1' } }),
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
  const chats = [fixtureChat(sessionId, 'Home Chat', { origin: 'home', tab: true, live: 'idle' })]
  const grants = new Set(ready ? ['apple-calendar', 'apple-reminders'] : [])
  const platform = window.api.platform.get()
  Reflect.set(window.api, 'platform', { get: () => ({ ...platform, platform: 'darwin' }) })
  stubBotPanel(
    { workers: [], inProgress: [], completed: [], waits: [], automations: [] },
    bot,
    chats
  )()
  publishBots([bot], { threadReplies: true, webhooks: true, connectorStatus: 'ok' })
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
        case 'bots.list':
          return { ok: true, result: { bots: [bot], connectorStatus: 'ok', botsEnabled: true } }
        case 'status.get':
          return status
        case 'bots.chats.group.list':
          return { ok: true, result: emptyChatTopics() }
        case 'bots.apple.access': {
          const { source, action } = AppleAccess.parse(request.params)
          if (action === 'connect') {
            grants.add(source)
          }
          if (action === 'disconnect') {
            grants.delete(source)
          }
          return {
            ok: true,
            result: {
              authorization: ready || grants.has(source) ? 'fullAccess' : 'notDetermined',
              granted: grants.has(source)
            }
          }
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
  width: window.innerWidth,
  setup,
  store: {
    ...botPanelPage(true, null),
    workspaceSessionReady: true,
    persistedUIReady: true,
    activeView: 'terminal',
    activeWorktreeId: workspaceId,
    activeWorkspaceKey: workspaceId,
    sidebarOpen: !params.has('hideLeft'),
    sidebarWidth: 248,
    rightSidebarOpen: !params.has('hideRight'),
    rightSidebarWidth: params.has('widePanel') ? 650 : 470,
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
