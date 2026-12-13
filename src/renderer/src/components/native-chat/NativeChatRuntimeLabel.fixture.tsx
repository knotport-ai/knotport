import { defineFixture } from '../../component-fixtures/component-fixture'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type {
  AgentSessionHistoryPage,
  AgentSessionSubscribeEvent
} from '../../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import NativeChatView from './NativeChatView'

const bot = { ...fixtureCos, name: 'Tomorrow', chatSessionId: 'chat-cos' }
const sessionId = bot.chatSessionId
const tabId = structuredAgentSessionTabId(sessionId)
const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
const target = { kind: 'local' } as const
const epoch = 'fixture-epoch'
const cursor = (sequence: number) => ({ epoch, sequence })

function setup(): void {
  const now = Date.now()
  const storedTurn: AgentJournalRenderItem = {
    itemId: 'stored-turn',
    revision: 1,
    sequence: 1,
    observedAt: now - 6000,
    body: {
      kind: 'turn',
      turnId: 'stored',
      state: 'completed',
      outcome: 'success',
      startedAt: now - 6000,
      completedAt: now - 3000,
      durationMs: 3000
    }
  }
  const storedReply: AgentJournalRenderItem = {
    itemId: 'codex:fixture-thread:stored:1',
    revision: 1,
    sequence: 2,
    observedAt: now - 3000,
    turnScope: { kind: 'turn', turnItemId: storedTurn.itemId },
    body: {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'READY — Tomorrow is running on Codex.' }]
    }
  }
  const switchNotice: AgentJournalRenderItem = {
    itemId: 'switch-notice',
    revision: 1,
    sequence: 3,
    observedAt: now - 2000,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Codex to Claude',
      harnessSwitch: { fromAgent: 'codex', toAgent: 'claude' }
    }
  }
  const runningTurn: AgentJournalRenderItem = {
    itemId: 'running-turn',
    revision: 1,
    sequence: 4,
    observedAt: now,
    body: { kind: 'turn', turnId: 'running', state: 'running', startedAt: now }
  }
  const page: AgentSessionHistoryPage = {
    sessionId,
    epoch,
    direction: 'tail',
    fence: 1,
    items: [storedTurn, storedReply, switchNotice, runningTurn],
    removedItemIds: [],
    submissions: [],
    window: { oldest: cursor(1), newest: cursor(4), nextCursor: cursor(4) },
    liveCursor: cursor(4),
    hasOlder: false,
    hasNewer: false,
    hostNow: now,
    switchedAgent: true,
    working: true
  }
  stubBots([bot], undefined, {
    results: {
      'agentSession.history': { ok: true, page },
      'agentSession.hold': {},
      'agentSession.release': {},
      'pairedServerAsks.list': { cards: [] }
    }
  })
  Reflect.set(window.api, 'runtime', {
    ...window.api.runtime,
    subscribe: async ({ method }: { method: string }, receive: (response: unknown) => void) => {
      if (method !== 'agentSession.subscribe') {
        return { unsubscribe: () => {} }
      }
      const emit = (result: AgentSessionSubscribeEvent) =>
        receive({ id: 'fixture', ok: true, result, _meta: { runtimeId: 'fixture' } })
      const emitRow = (row: AgentJournalRenderItem, working: boolean) =>
        emit({
          type: 'batch',
          sessionId,
          working,
          batch: {
            cursor: cursor(row.sequence),
            removedItemIds: [],
            submissions: [],
            items: [row]
          }
        })
      const streamReply = () =>
        emitRow(
          {
            itemId: 'claude:fixture-session:reply',
            revision: 1,
            sequence: 5,
            observedAt: now + 1000,
            turnScope: { kind: 'turn', turnItemId: runningTurn.itemId },
            body: {
              kind: 'message',
              role: 'assistant',
              blocks: [
                {
                  type: 'text',
                  text: 'Tomorrow is READY for the final packaging smoke test.\n\nClaude'
                }
              ]
            }
          },
          true
        )
      const finishTurn = () =>
        emitRow(
          {
            ...runningTurn,
            revision: 2,
            sequence: 6,
            body: {
              kind: 'turn',
              turnId: 'running',
              state: 'completed',
              outcome: 'success',
              startedAt: now,
              completedAt: now + 3000,
              durationMs: 3000
            }
          },
          false
        )
      const frame = document.querySelector('[data-fixture-transcript]')
      frame?.addEventListener('fixture-stream-reply', streamReply)
      frame?.addEventListener('fixture-finish-turn', finishTurn)
      emit({ type: 'snapshot', sessionId, page, fence: 1, hostNow: now })
      return {
        unsubscribe: () => {
          frame?.removeEventListener('fixture-stream-reply', streamReply)
          frame?.removeEventListener('fixture-finish-turn', finishTurn)
        }
      }
    }
  })
}

export const switchedBotChat = defineFixture({
  width: 720,
  store: {
    folderWorkspaces: [makeFolderWorkspace({ id: bot.folderWorkspaceId, name: bot.name })],
    unifiedTabsByWorktree: {
      [workspaceId]: [
        makeUnifiedTab({
          id: tabId,
          entityId: sessionId,
          worktreeId: workspaceId,
          groupId: 'fixture-group',
          contentType: 'agent-session'
        })
      ]
    }
  },
  setup,
  render: () => (
    <div data-fixture-transcript="" className="h-[560px]">
      <NativeChatView
        mode="structured"
        tabId={tabId}
        sessionId={sessionId}
        target={target}
        agent="claude"
        isVisible
        isFocusedGroup={false}
      />
    </div>
  )
})
