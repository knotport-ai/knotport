import { FixtureNearby, nearbySnapshot } from '../../component-fixtures/fixture-nearby'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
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

const bot = { ...fixtureCos, name: 'Release coordinator', chatSessionId: 'chat-release' }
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

function setup(): void {
  const params = new URLSearchParams(window.location.search)
  if (params.has('unsigned')) {
    Reflect.set(window.api, 'app', { ...window.api.app, attachedDesktop: false })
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
  stubBots([bot, specialistBot], undefined, {
    results: {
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
      'bots.items.owner.sharedRequests': { tasks: params.has('review') ? tasks : [], approvals: [] }
    }
  })
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    subscribe: async ({ method }: { method: string }, receive: (response: unknown) => void) => {
      if (method === 'agentSession.subscribe') {
        const result: AgentSessionSubscribeEvent = {
          type: 'snapshot',
          sessionId,
          page,
          fence: 1,
          hostNow: now
        }
        receive({ id: 'fixture', ok: true, result, _meta: { runtimeId: 'fixture' } })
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
  setup,
  render: () => (
    <ConfirmationDialogProvider>
      <FixturePeople snapshot={readySnapshot([])}>
        <div className="flex h-[560px] bg-background">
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
