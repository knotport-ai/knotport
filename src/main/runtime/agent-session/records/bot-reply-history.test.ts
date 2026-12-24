import {
  isAgentSessionLastTurn,
  withReplyHistory,
  type AgentSessionLastTurn,
  REPLY_HISTORY_LIMIT
} from '../../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { botReplyReceiptKey } from '../../../../shared/bots/bot-unread-replies'
import { countBotReplies } from '../../../../shared/bots/bot-unread-replies.test-fixture'
import { AgentSessionJournal } from '../../../native-chat/agent-session-journal/journal-store'
import {
  closeTestAgentSessionDatabase,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from './agent-session-record-store-test-harness'
import { loadAgentSessionStoreRows } from './agent-session-record-rows'
import {
  withTestAgentSessionDatabase,
  seedTestAgentSessionRecordStore
} from './agent-session-record-store-persistence.test-fixture'
import { StructuredAgentSessionSavedStatus } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-saved-status'
import { notifyStructuredStatusPublication } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-status-feed-deps'

it('persists two hidden replies from one bot chat before the first renderer read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bot-replies-'))
  let journal: AgentSessionJournal | undefined
  try {
    const record = agentSessionRecordFixture()
    const { sessionId, provider } = record
    const location = { ...record.location, workspaceKind: 'folder' as const }
    await seedTestAgentSessionRecordStore(dir, { records: [{ ...record, location }] })
    const store = await openTestAgentSessionRecordStore(dir)
    journal = await AgentSessionJournal.open({
      database: await openTestAgentSessionDatabase(dir),
      identity: {
        sessionId,
        workspaceId: location.workspaceId,
        hostId: store.hostId,
        agent: provider,
        providerHandle: record.providerHandleChain[0]!.handle
      }
    })
    const logger = { warn: vi.fn(), error: vi.fn() }
    const saved = new StructuredAgentSessionSavedStatus(() => ({ store, logger }))
    const deps = {
      sessions: new Map([[sessionId, { journal, params: { location, provider } }]]),
      getConversation: store.getConversation,
      now: Date.now,
      onPublished: saved.observe,
      logger
    }
    for (const [id, at, prose, quiet] of [
      ['one', 10, 'Same text', false],
      ['two', 20, 'Same text', false],
      ['two', 20, 'Same text', false],
      ['quiet-item-wake', 21, 'NO_REPLY', true],
      ['tool-only-wake', 22, '', false]
    ] as const) {
      const summary = {
        sessionId,
        workspaceId: location.workspaceId,
        agent: provider,
        status: 'idle' as const,
        turnOutcome: 'success' as const,
        lastAssistantMessage: prose,
        latestPrompt: 'Test',
        statusStartedAt: at,
        updatedAt: at
      }
      notifyStructuredStatusPublication(deps, summary, {
        summary,
        owesWork: false,
        ...(quiet ? { quiet: true } : {}),
        pendingPromptIds: [],
        latestRequest: {
          id,
          kind: 'turn',
          turnState: 'completed',
          outcome: 'success',
          settledAt: at
        }
      })
    }
    await saved.drain()
    expect(logger.warn).not.toHaveBeenCalled()
    const restored = await withTestAgentSessionDatabase(dir, (db) =>
      loadAgentSessionStoreRows(db).records.get(sessionId)
    )
    const turns = restored?.lastTurn?.replies ?? []
    expect(turns).toEqual([
      { id: 'one', at: 10 },
      { id: 'two', at: 20 }
    ])
    const chat = {
      chatId: sessionId,
      unread: true,
      replyHistory: { paneKey: 'pane', turns, baseline: restored?.lastTurn?.replyBaseline }
    }
    expect(countBotReplies('local', [chat, chat], {})).toBe(2)
    await store.updateRecord(sessionId, { kind: 'read-bot-reply', turnId: 'one' })
    await store.updateRecord(sessionId, { kind: 'read-bot-reply', turnId: 'unknown' })
    expect(store.getRecord(sessionId)?.lastTurn?.replySeenThrough).toBe(1)
    await store.updateRecord(sessionId, { kind: 'last-turn', lastTurn: { state: 'open', at: 30 } })
    await store.updateRecord(sessionId, { kind: 'read-bot-reply', turnId: 'two' })
    await store.updateRecord(sessionId, { kind: 'read-bot-reply', turnId: 'one' })
    const read = await withTestAgentSessionDatabase(
      dir,
      (db) => loadAgentSessionStoreRows(db).records.get(sessionId)?.lastTurn
    )
    expect(read?.replySeenThrough).toBe(2)
    expect(read?.state).toBe('open')
    expect(
      countBotReplies('local', [chat], {
        [botReplyReceiptKey('local', 'pane')]: { at: 10, sequence: 1 }
      })
    ).toBe(1)
    expect(
      countBotReplies('local', [chat], {
        [botReplyReceiptKey('local', 'pane')]: { at: 20, sequence: 2 }
      })
    ).toBe(0)
  } finally {
    await journal?.close()
    await closeTestAgentSessionDatabase(dir)
    await rm(dir, { recursive: true, force: true })
  }
})

it('preserves totals and per-host read cursors when the bounded ID tail rolls over', () => {
  let last: AgentSessionLastTurn | undefined
  for (let at = 1; at <= REPLY_HISTORY_LIMIT + 101; at++) {
    last = withReplyHistory(last, { at, replyId: String(at), reply: 'Answer', state: 'settled' })
  }
  const total = REPLY_HISTORY_LIMIT + 101
  const restored: unknown = JSON.parse(JSON.stringify(last))
  if (!isAgentSessionLastTurn(restored)) {
    throw new Error('Invalid reply history after serialization')
  }
  expect(restored.replySequence).toBe(total)
  expect(withReplyHistory(restored, { at: 1, replyId: '1', state: 'settled' }).replySequence).toBe(
    total
  )
  expect(restored.replies).toHaveLength(REPLY_HISTORY_LIMIT)
  const chat = {
    chatId: 'same',
    unread: true,
    replyHistory: {
      paneKey: 'same',
      turns: restored.replies!,
      sequence: restored.replySequence,
      baseline: restored.replyBaseline
    }
  }
  expect(countBotReplies('local', [chat], {})).toBe(total)
  const receipts = {
    [botReplyReceiptKey('runtime:left', 'same')]: { sequence: 5, at: 5 },
    [botReplyReceiptKey('runtime:right', 'same')]: { sequence: total, at: total }
  }
  expect(countBotReplies('runtime:left', [chat], receipts)).toBe(total - 5)
  expect(countBotReplies('runtime:right', [chat], receipts)).toBe(0)
  expect(countBotReplies('local', [chat], receipts)).toBe(total)
})

it('baselines pre-receipt histories and only adds a genuinely new reply after a quiet wake', () => {
  const legacy: AgentSessionLastTurn = {
    state: 'settled',
    at: 10,
    replySequence: 2,
    replies: [
      { id: 'old-one', at: 5 },
      { id: 'old-two', at: 10 }
    ]
  }
  const count = (lastTurn: AgentSessionLastTurn) =>
    countBotReplies(
      'local',
      [
        {
          chatId: 'home',
          unread: false,
          replyHistory: {
            paneKey: 'home',
            turns: lastTurn.replies ?? [],
            sequence: lastTurn.replySequence,
            baseline: lastTurn.replyBaseline
          }
        }
      ],
      {}
    )
  expect(count(legacy)).toBe(0)
  const ownerAnswerWake = withReplyHistory(legacy, { state: 'open', at: 20 })
  const quietEnd = withReplyHistory(ownerAnswerWake, { state: 'settled', at: 30 })
  expect(count(quietEnd)).toBe(0)
  expect(count(legacy)).toBe(0)
  expect(count(withReplyHistory(quietEnd, { state: 'settled', at: 40, replyId: 'new' }))).toBe(1)
})
