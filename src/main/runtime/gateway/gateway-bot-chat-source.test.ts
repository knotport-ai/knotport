import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { agentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { GatewaySnapshot } from '../../../shared/gateway/gateway-v1'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { BotItemsStore } from '../../bots/bot-items-store'
import { makeTestBot } from '../../bots/bot.test-fixture'
import { OrchestrationDb } from '../orchestration/db/orchestration-db'
import '../orchestration/db/bot-requests/bot-conversation-acts-for-store'
import { gatewayBotChatTaskId, readGatewayBotChats } from './gateway-bot-chat-source'
import { readGatewayBotItems } from './gateway-bot-item-source'
import { GatewayShadow } from './gateway-shadow'
import { GatewayShadowStore } from './gateway-shadow-store'
import { readGatewayOwnerPrompts } from './gateway-structured-prompts'
import { listGatewayThreads } from './gateway-thread-list'

const host = vi.hoisted(() => vi.fn())
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: host
}))

const CHAT = testKnotportSessionId('greeting')
const TASK = gatewayBotChatTaskId(CHAT)
const NOW = 10_000
const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
  host.mockReset()
})

function fixture(reply: string) {
  const dir = mkdtempSync(join(tmpdir(), 'gateway-chat-'))
  const path = join(dir, 'bot-items.sqlite')
  const db = new OrchestrationDb(join(dir, 'orchestration.db'))
  const items = BotItemsStore.open(path)
  const store = new GatewayShadowStore(':memory:')
  const bot = makeTestBot({ chatSessionId: CHAT })
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: CHAT }))
  const record = agentSessionConversationView({
    ...base,
    location: { ...base.location, workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) },
    lastTurn: { prompt: 'hi', reply, at: NOW, state: 'settled', outcome: 'success' }
  })
  const prompts: AgentJournalRenderItem[] = []
  host.mockReturnValue({
    deps: {
      store: {
        getConversation: (id: string) => (id === CHAT ? record : null),
        getRecord: (id: string) => (id === CHAT ? record : null),
        listConversations: () => [record],
        listHeldSessionIds: () => [CHAT]
      }
    },
    currentWork: async () => ({
      hasActionablePrompt: () => prompts.length > 0,
      actionablePrompts: () => prompts
    })
  })
  db.recordBotConversationActsFor(CHAT, { actsFor: [...OWNER_ACTS_FOR] })
  const runtime = {
    bots: { enabled: () => true, list: () => [bot] },
    getOrchestrationDb: () => db,
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    chatTabPersonOf: () => 'owner' as const,
    chatTabPeople: () => ['owner' as const]
  }
  const onError = vi.fn()
  const shadow = new GatewayShadow(
    store,
    {
      orchestration: () => [],
      botChats: () => readGatewayBotChats(runtime, NOW),
      botItems: () => readGatewayBotItems(path, NOW, `${path}-goals`),
      sharedBotApprovals: () => [],
      structuredPrompts: () => readGatewayOwnerPrompts(runtime)
    },
    onError
  )
  cleanup.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => db.close(),
    () => items.dispose(),
    () => shadow.stop()
  )
  const refresh = async () => {
    await shadow.refresh()
    expect(onError).not.toHaveBeenCalled()
    return shadow.snapshot()
  }
  return { bot, items, store, runtime, prompts, refresh }
}

function openDecisions(snapshot: GatewaySnapshot) {
  return snapshot.records.flatMap((record) =>
    record.kind === 'attention' &&
    record.attention.kind === 'decision' &&
    record.attention.status === 'open'
      ? [record.attention]
      : []
  )
}

it.each([
  'Hi!',
  'Hi! How can I help you today?',
  'How can I help you today\uFF1F',
  'The worker sent worker_done (status).'
])('publishes a completed chat and information for the reply %s', async (reply) => {
  const { store, runtime, refresh, items, bot } = fixture(reply)
  expect(listGatewayThreads(runtime, store.snapshot(), { limit: 10 }).items).toEqual([
    expect.objectContaining({ status: 'completed', title: 'hi', preview: reply })
  ])
  const snapshot = await refresh()
  expect(snapshot.records).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'task',
        task: expect.objectContaining({ status: 'completed' })
      }),
      expect.objectContaining({
        kind: 'attention',
        attention: expect.objectContaining({
          kind: 'information',
          outcome: 'completed',
          summary: reply
        })
      })
    ])
  )
  expect(snapshot.records).toHaveLength(2)
  expect(items.needsYou([bot.id], NOW).counts[bot.id] ?? 0).toBe(0)
})

it('replaces a legacy blocked chat and removes its synthetic question on refresh', async () => {
  const reply = 'Hi! How can I help you today?'
  const { store, bot, refresh } = fixture(reply)
  const id = `bot-chat-question:${CHAT}:${NOW}`
  store.reconcile('botChats', [
    {
      kind: 'task',
      task: { id: TASK, title: 'hi', status: 'blocked', botId: bot.id, createdAt: 1 }
    },
    {
      kind: 'attention',
      attention: {
        kind: 'decision',
        id,
        taskId: TASK,
        decisionType: 'question',
        status: 'open',
        summary: reply,
        occurredAt: NOW,
        sourceRevision: String(NOW),
        target: { kind: 'chat', botId: bot.id, sessionId: CHAT }
      }
    }
  ])
  const cursor = store.snapshot().cursor
  const snapshot = await refresh()
  expect(snapshot.records).toHaveLength(2)
  expect(snapshot.records).toContainEqual(
    expect.objectContaining({
      kind: 'task',
      task: expect.objectContaining({ id: TASK, status: 'completed' })
    })
  )
  expect(store.eventsAfter(cursor)).toContainEqual(
    expect.objectContaining({
      type: 'event',
      event: expect.objectContaining({ change: { type: 'remove', kind: 'attention', id } })
    })
  )
})

it.each(['working', 'done'] as const)(
  'clears the count and decision when a numbered Needs you item moves to %s',
  async (status) => {
    const { bot, items, refresh } = fixture('Hi! How can I help you today?')
    const agent = { kind: 'bot', botId: bot.id, chatId: CHAT } as const
    const { uid } = items.add(
      {
        ownerBotId: bot.id,
        chatId: CHAT,
        source: { kind: 'home', title: null },
        title: 'Pick a release date',
        status: 'working',
        links: []
      },
      agent,
      NOW - 2
    )
    items.set(
      uid,
      {
        status: 'needs_you',
        ask: { questions: [{ prompt: 'Which day should we release?', options: [] }] }
      },
      agent,
      NOW - 1
    )
    const open = await refresh()
    expect(open.records).toContainEqual(
      expect.objectContaining({
        kind: 'task',
        task: expect.objectContaining({ id: `bot-item:${uid}`, number: 1, itemStatus: 'needs_you' })
      })
    )
    expect(openDecisions(open)).toEqual([
      expect.objectContaining({ decisionType: 'needsYou', taskId: `bot-item:${uid}` })
    ])
    expect(items.needsYou([bot.id], NOW).counts[bot.id]).toBe(1)

    items.ownerStatus({ uids: [uid], to: status }, { kind: 'owner' }, NOW)
    expect(items.needsYou([bot.id], NOW).counts[bot.id] ?? 0).toBe(0)
    expect(openDecisions(await refresh())).toEqual([])
  }
)

it('publishes a pending structured approval until the prompt resolves', async () => {
  const { prompts, refresh } = fixture('Hi!')
  prompts.push({
    itemId: 'approval',
    revision: 1,
    sequence: 1,
    observedAt: NOW,
    body: {
      kind: 'approval',
      title: 'Run command',
      detail: 'Refresh the sample data',
      options: [{ id: 'allow', label: 'Allow', intent: 'allow_once', recommended: true }],
      resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    }
  })
  expect(openDecisions(await refresh())).toEqual([
    expect.objectContaining({
      decisionType: 'approval',
      taskId: TASK,
      summary: 'Run command — Refresh the sample data',
      choices: [{ id: 'allow', label: 'Allow', recommended: true }],
      target: { kind: 'structured', sessionId: CHAT, itemId: 'approval' }
    })
  ])

  prompts.pop()
  expect(openDecisions(await refresh())).toEqual([])
})
