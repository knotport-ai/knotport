import { afterEach, describe, expect, it } from 'vitest'
import { botItemJsonView, botItemStatusFromCli } from '../../../cli/bots/bot-item-cli-status'
import type { AgentConversationRow } from '../../../shared/agent-conversations/agent-conversation-contracts'
import type { Bot } from '../../../shared/bot-types'
import type { BotItem } from '../../../shared/bots/bot-items'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import { ContextAdapterRegistry } from '../../context-adapters/context-adapter-registry'
import { ContextApprovalQueue } from '../../context-adapters/context-approval-queue'
import { ContextIndexDb } from '../../context-adapters/context-index-db'
import { ContextVault } from '../../context-adapters/context-vault'
import { projectBotItemViewToCosSnapshot } from './chief-of-staff-runtime'
import { ChiefOfStaffService } from './chief-of-staff-service'
import { ChiefOfStaffStore } from './chief-of-staff-store'

function makeBot(overrides: Partial<Bot> & { id: string; name: string }): Bot {
  return {
    hostId: 'local',
    folder: overrides.name.toLowerCase(),
    folderWorkspaceId: `fw-${overrides.id}`,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `session-${overrides.id}`,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

describe('ChiefOfStaffService schema equality with SSOT read views', () => {
  const stores: ChiefOfStaffStore[] = []
  const indexDbs: ContextIndexDb[] = []

  afterEach(() => {
    for (const store of stores.splice(0)) {
      store.close()
    }
    for (const db of indexDbs.splice(0)) {
      db.close()
    }
  })

  it('projects cos.items, cos.sessions, and cos.activity with schema-aligned fields matching bot items, agent list, and orchestration/automation SSOT', async () => {
    const store = new ChiefOfStaffStore(':memory:')
    stores.push(store)
    const indexDb = new ContextIndexDb(':memory:')
    indexDbs.push(indexDb)
    const vault = new ContextVault({ rootDir: '/tmp/cos-schema-equality-vault-unused' })
    const registry = new ContextAdapterRegistry(indexDb, vault)
    const approvalQueue = new ContextApprovalQueue({ indexDb, registry })

    const cosBot = makeBot({
      id: 'cos-1',
      name: 'Tomorrow',
      chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
    })
    const devBot = makeBot({ id: 'bot-dev', name: 'DevBot' })

    const ssotItems: BotItem[] = [
      {
        uid: 'uid-item-1',
        number: 21,
        owner: { botId: devBot.id, name: devBot.name },
        title: 'Verify migration script',
        description: null,
        doneMeans: 'Migration passes dry run',
        status: 'needs_you',
        chat: { id: 'chat-dev-1', kind: 'home', title: 'Home Chat' },
        madeBy: null,
        question: {
          eventId: 'e3',
          text: 'Run migration on staging?',
          gist: 'Run migration on staging?',
          intent: 'decision',
          decisions: [
            {
              question: 'Run migration on staging?',
              replies: [
                { label: 'Run now', recommended: true },
                { label: 'Wait for review', recommended: false }
              ]
            }
          ]
        },
        closeNote: null,
        wait: null,
        links: [],
        version: 2,
        lastEventId: 'e3',
        othersLastEventId: 'e3',
        snoozedUntil: null,
        lastActivityAt: 20_500,
        createdAt: 20_000,
        updatedAt: 20_500,
        closedAt: null
      },
      {
        uid: 'uid-item-2',
        number: 22,
        owner: { botId: devBot.id, name: devBot.name },
        title: 'Implement schema check',
        description: null,
        doneMeans: null,
        status: 'working',
        chat: { id: 'chat-dev-1', kind: 'home', title: 'Home Chat' },
        madeBy: null,
        question: null,
        closeNote: null,
        wait: null,
        links: [],
        version: 1,
        lastEventId: 'e1',
        othersLastEventId: 'e1',
        snoozedUntil: null,
        lastActivityAt: 20_400,
        createdAt: 20_100,
        updatedAt: 20_400,
        closedAt: null
      }
    ]

    const ssotAgentRow: AgentConversationRow = {
      knotportSessionId: 'sess-dev-99',
      kind: 'chat',
      agent: 'codex',
      state: 'done',
      worktreeId: 'folder:fw-bot-dev',
      workspace: 'DevBot',
      paneKey: 'chat:sess-dev-99',
      title: 'Schema audit',
      lastAssistantMessage: 'Schema check is green.',
      updatedAt: 20_700
    }

    const approval = approvalQueue.enqueue({
      id: 'appr-schema-1',
      botId: devBot.id,
      connectorId: 'gmail',
      accountId: 'owner@example.com',
      action: 'send_email',
      payload: { to: 'team@example.com' },
      summary: 'Send release readiness note',
      createdAt: 20_600
    })

    const service = new ChiefOfStaffService({
      store,
      listBots: () => [cosBot, devBot],
      getBotRuntimeStatus: async () => ({ status: 'idle', activeChatCount: 1 }),
      listBotItems: async ({ botIds, statuses }) =>
        ssotItems
          .map((item) => projectBotItemViewToCosSnapshot(item))
          .filter(
            (item) => botIds.includes(item.botId) && (!statuses || statuses.includes(item.status))
          ),
      listWorkers: async () => [
        {
          dispatchId: 'ctx_disp_99',
          botId: devBot.id,
          botName: devBot.name,
          title: 'Audit CLI schemas',
          status: 'active',
          updatedAt: 20_650,
          worktreeId: 'repo-1::/tmp/wt-99'
        }
      ],
      listSessions: async () => [
        {
          sessionId: ssotAgentRow.knotportSessionId!,
          title: ssotAgentRow.title!,
          sourceKind: 'bot',
          sourceName: devBot.name,
          botId: devBot.id,
          agent: ssotAgentRow.agent,
          lastAsked: 'Did schema checks pass?',
          lastReply: ssotAgentRow.lastAssistantMessage,
          updatedAt: ssotAgentRow.updatedAt
        }
      ],
      listActivityEvents: async () => [
        {
          id: 'run:run-99',
          kind: 'automation_failure',
          title: 'Daily digest',
          summary: 'Upstream timeout',
          source: devBot.name,
          createdAt: 20_550
        }
      ],
      listFailedAutomations: async () => [
        {
          runId: 'run-99',
          automationId: 'auto-99',
          automationName: 'Daily digest',
          botName: devBot.name,
          error: 'Upstream timeout',
          failedAt: 20_550
        }
      ],
      connectors: {
        listConnections: async () => [],
        searchItems: () => [],
        listPendingApprovals: () => approvalQueue.listPendingApprovals({ now: 21_000 })
      },
      dispatchDelegationMail: async () => ({
        messageId: null,
        targetChatId: null,
        targetItemNumber: null
      }),
      now: () => 21_000
    })

    const owner = { isOwner: true } as const
    const [cosItems, cosSessions, cosActivity, overview] = await Promise.all([
      service.listAllBotItems({ botId: cosBot.id, trustContext: owner }),
      service.listRecentSessions({ botId: cosBot.id, trustContext: owner }),
      service.listActivity({ botId: cosBot.id, trustContext: owner }),
      service.getOverview({ botId: cosBot.id, trustContext: owner })
    ])

    // 1. cos.items vs botItemJsonView (SSOT for `knotport bot item list --json`)
    const ssotJsonView = botItemJsonView({ items: ssotItems })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: botItemJsonView preserves the items array shape while mapping BotItemStatus to CLI JSON names.
    const ssotJsonItems = ssotJsonView.items as (Omit<BotItem, 'status'> & { status: string })[]
    expect(cosItems.total).toBe(ssotJsonItems.length)
    for (const [idx, digest] of cosItems.items.entries()) {
      const ssot = ssotJsonItems[idx]!
      expect(digest.uid).toBe(ssot.uid)
      expect(digest.number).toBe(ssot.number)
      expect(digest.botId).toBe(ssot.owner.botId)
      expect(digest.botName).toBe(ssot.owner.name)
      expect(digest.title).toBe(ssot.title)
      expect(digest.chatId).toBe(ssot.chat.id)
      expect(digest.waitingOn).toBe(ssot.wait?.text ?? null)
      expect(digest.updatedAt).toBe(ssot.lastActivityAt)
      expect(botItemStatusFromCli(ssot.status)).toBe(digest.status)
      expect(digest.questions).toEqual(
        (ssot.question?.decisions ?? []).map((decision) => {
          const recommendedIndex = decision.replies.findIndex((reply) => reply.recommended)
          return {
            prompt: decision.question,
            options: decision.replies.map((reply) => reply.label),
            ...(recommendedIndex !== -1 ? { recommended: recommendedIndex } : {})
          }
        })
      )
    }

    // 2. cos.sessions vs AgentConversationRow (SSOT for `knotport agent list --json`)
    expect(cosSessions.total).toBe(1)
    expect(cosSessions.sessions[0]).toEqual(
      expect.objectContaining({
        sessionId: ssotAgentRow.knotportSessionId,
        title: ssotAgentRow.title,
        agent: ssotAgentRow.agent,
        lastReply: ssotAgentRow.lastAssistantMessage,
        updatedAt: ssotAgentRow.updatedAt
      })
    )

    // 3. cos.activity vs approval queue, automation runs, and cos.overview.activity
    expect(cosActivity).toEqual(overview.activity)
    expect(cosActivity.pendingApprovals[0]).toEqual(
      expect.objectContaining({
        id: approval.id,
        botId: approval.botId,
        botName: devBot.name,
        connectorId: approval.connectorId,
        action: approval.action,
        summary: approval.summary,
        createdAt: approval.createdAt
      })
    )
    expect(cosActivity.failedAutomations[0]).toEqual(
      expect.objectContaining({
        runId: 'run-99',
        automationId: 'auto-99',
        automationName: 'Daily digest',
        botName: devBot.name,
        error: 'Upstream timeout',
        failedAt: 20_550
      })
    )
    expect(cosActivity.events[0]!.id).toBe(`run:${cosActivity.failedAutomations[0]!.runId}`)
  })
})
