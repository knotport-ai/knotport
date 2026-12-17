import {
  withReplyHistory,
  type AgentSessionLastTurn,
  REPLY_HISTORY_LIMIT
} from '../../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentSessionRecordFixture } from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { countBotReplies, botReplyReceiptKey } from '../../../../shared/bots/bot-unread-replies'
import {
  applyAgentSessionRecordCommand,
  type AgentSessionRecordCommand
} from './agent-session-record-command'
import { loadAgentSessionStoreRows } from './agent-session-record-rows'
import {
  withTestAgentSessionDatabase,
  seedTestAgentSessionRecordStore
} from './agent-session-record-store-persistence.test-fixture'
import { StructuredAgentSessionSavedStatus } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-saved-status'
import { notifyStructuredStatusPublication } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-status-feed-deps'

it('persists two hidden replies from one bot chat before the first renderer read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bot-replies-'))
  try {
    let record = agentSessionRecordFixture()
    const { sessionId } = record
    record = { ...record, location: { ...record.location, workspaceKind: 'folder' } }
    const logger = { warn: vi.fn() }
    const store = {
      getRecord: () => record,
      updateRecord: async (_id: string, command: AgentSessionRecordCommand) => {
        record = applyAgentSessionRecordCommand(record, command).record
      }
    }
    const saved = new StructuredAgentSessionSavedStatus(
      () =>
        ({ store, logger }) as unknown as ReturnType<
          ConstructorParameters<typeof StructuredAgentSessionSavedStatus>[0]
        >
    )
    const deps = {
      sessions: new Map([[sessionId, { params: { location: record.location } }]]),
      onPublished: saved.observe,
      logger
    } as unknown as Parameters<typeof notifyStructuredStatusPublication>[0]
    for (const [id, at] of [
      ['one', 10],
      ['two', 20],
      ['two', 20]
    ] as const) {
      notifyStructuredStatusPublication(
        deps,
        {
          sessionId,
          status: 'idle',
          turnOutcome: 'success',
          lastAssistantMessage: 'Same text',
          latestPrompt: 'Test',
          statusStartedAt: at
        } as Parameters<typeof notifyStructuredStatusPublication>[1],
        { latestRequest: { id, kind: 'turn', outcome: 'success', settledAt: at } } as Parameters<
          typeof notifyStructuredStatusPublication
        >[2]
      )
    }
    await saved.drain()
    expect(logger.warn).not.toHaveBeenCalled()
    await seedTestAgentSessionRecordStore(dir, { records: [record] })
    const restored = await withTestAgentSessionDatabase(dir, (db) =>
      loadAgentSessionStoreRows(db).records.get(sessionId)
    )
    const turns = restored?.lastTurn?.replies ?? []
    expect(turns).toEqual([
      { id: 'one', at: 10 },
      { id: 'two', at: 20 }
    ])
    const chat = { chatId: sessionId, unread: true, replyHistory: { paneKey: 'pane', turns } }
    expect(countBotReplies('local', [chat, chat], {})).toBe(2)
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
    await rm(dir, { recursive: true, force: true })
  }
})

it('preserves totals and per-host read cursors when the bounded ID tail rolls over', () => {
  let last: AgentSessionLastTurn | undefined
  for (let at = 1; at <= REPLY_HISTORY_LIMIT + 101; at++) {
    last = withReplyHistory(last, { at, replyId: String(at), reply: 'Answer', state: 'settled' })
  }
  const total = REPLY_HISTORY_LIMIT + 101
  const restored = JSON.parse(JSON.stringify(last)) as AgentSessionLastTurn
  expect(restored.replySequence).toBe(total)
  expect(withReplyHistory(restored, { at: 1, replyId: '1', state: 'settled' }).replySequence).toBe(
    total
  )
  expect(restored.replies).toHaveLength(REPLY_HISTORY_LIMIT)
  const chat = {
    chatId: 'same',
    unread: true,
    replyHistory: { paneKey: 'same', turns: restored.replies!, sequence: restored.replySequence }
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
