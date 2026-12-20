import { describe, expect, it } from 'vitest'
import { BOT_MEMORY_NO_FACT, type LedgerEvent } from '../../../../src/shared/bot-memory/ledger'
import { ledgerEventsToHistoryRows } from '../../../../src/shared/bot-memory/views'
import { tidyUpGet, tidyUpUndo } from '../bot-tidy-up-operations'
import { botMemoryHistory, botMemoryUndo, interpretBotMemoryEdit } from './bot-memory-operations'

const rpcOk = (result: unknown) => ({ id: 'rpc-1', ok: true as const, result })

describe('mobile bot memory Option A RPC operations', () => {
  it('interprets Option A bots.memory.edit replies and maps BOT_MEMORY_NO_FACT', () => {
    expect(
      interpretBotMemoryEdit(rpcOk({ alreadyInMemory: true, id: 'm_1' }), 'Add words first.')
    ).toStrictEqual({ alreadyInMemory: true, id: 'm_1' })

    expect(interpretBotMemoryEdit(rpcOk({}), 'Add words first.')).toStrictEqual({})

    expect(() =>
      interpretBotMemoryEdit(
        {
          id: 'rpc-2',
          ok: false,
          error: { code: 'INVALID_ARGUMENT', message: BOT_MEMORY_NO_FACT }
        },
        'Add words first.'
      )
    ).toThrow('Add words first.')
  })

  it('parses bots.memory.history rows produced from Option A ledger events', () => {
    const events: LedgerEvent[] = [
      {
        v: 1,
        seq: 1,
        at: '2026-12-19T09:00:00.000Z',
        authority: 'owner',
        source: 'owner-settings',
        op: 'add',
        id: 'm_1',
        kind: 'rule',
        scope: null,
        text: 'Always reply in English'
      },
      {
        v: 1,
        seq: 2,
        at: '2026-12-19T09:05:00.000Z',
        authority: 'bot',
        source: 'chat:s1',
        op: 'edit',
        id: 'm_1',
        text: 'Reply in English by default'
      },
      {
        v: 1,
        seq: 3,
        at: '2026-12-19T10:00:00.000Z',
        authority: 'bot',
        source: 'consolidator',
        op: 'consolidate',
        runId: 'run-1',
        trigger: 'manual',
        ops: [{ op: 'archive', targetId: 'm_1', reason: 'stale' }]
      },
      {
        v: 1,
        seq: 4,
        at: '2026-12-19T10:05:00.000Z',
        authority: 'owner',
        source: 'owner-settings',
        op: 'revert',
        targetSeq: 3
      }
    ]

    const rows = ledgerEventsToHistoryRows(events).map((row) => ({
      ...row,
      chat: row.by.kind === 'chat' ? 'Design review' : null
    }))
    const parsed = botMemoryHistory.interpret(rpcOk({ rows }))
    expect(parsed.rows).toStrictEqual(rows)
  })

  it('parses Option A bots.memory.undo, bots.tidyUp.get, and bots.tidyUp.undo replies', () => {
    expect(botMemoryUndo.interpret(rpcOk({ undone: true }))).toStrictEqual({ undone: true })

    const tidyUp = {
      setting: { on: true, every: 'night' as const },
      last: {
        at: 1734600000000,
        tookMs: 4200,
        chats: 2,
        rowId: '3',
        learned: ['Keep responses concise'],
        replaced: [],
        filed: [{ topic: 'notes', count: 1 }],
        moved: 1,
        merged: 0,
        undone: false
      },
      running: false,
      turnedOff: null,
      error: null
    }
    expect(tidyUpGet.interpret(rpcOk({ tidyUp }))).toStrictEqual({ tidyUp })
    expect(tidyUpUndo.interpret(rpcOk({ undone: true }))).toStrictEqual({ undone: true })
  })
})
