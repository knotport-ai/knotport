import { expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredVisibleReply } from '../../../shared/agent-session/requests/structured-visible-reply'
import {
  boundary,
  replyTurnRows,
  say,
  think,
  tool,
  type ReplyTurn
} from '../../../shared/agent-session/requests/structured-visible-reply.test-fixture'
import { runJournalTransaction } from './database/journal-database'
import { migrateJournalDomainSchema } from './journal-domain-schema'
import { writeJournalDomainCurrentItem } from './journal-domain-current-item'
import { JournalSqlScope } from './journal-sql-scope'
import { JournalSqlStatusContext } from './journal-sql-status-context'
import { readJournalSqlRequestStatus } from './journal-sql-status-requests'

const target = { sessionId: 'chat', epoch: 'epoch' }

/** The reply a bot chat's count takes when its newest turn settles: the published replyId. */
function countedReply(rows: readonly AgentJournalRenderItem[]): string | undefined {
  const db = new Database(':memory:')
  try {
    migrateJournalDomainSchema(db)
    db.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
      VALUES(?,'workspace',?,?,1)`).run(target.sessionId, target.epoch, rows.at(-1)!.sequence)
    runJournalTransaction(db, () => {
      for (const item of rows) {
        writeJournalDomainCurrentItem(db, target, { item, hidden: false, ownerFence: 1 })
      }
    })
    const status = readJournalSqlRequestStatus(
      new JournalSqlStatusContext(new JournalSqlScope(db, target.sessionId, target.epoch)),
      undefined,
      true
    )
    const request = status.latestRequest
    // notifyStructuredStatusPublication's rule, and the saved status keeps a replyId only with a reply.
    return request?.kind === 'turn' &&
      request.outcome === 'success' &&
      request.settledAt !== undefined &&
      !status.quietAnswer &&
      status.lastAssistantMessage
      ? request.id
      : undefined
  } finally {
    db.close()
  }
}

const answer = say('Synthetic answer.')
const marker = say('NO_REPLY')
const earlier: ReplyTurn = { id: 'earlier', rows: [answer] }

it.each<[string, ReplyTurn[], string | undefined]>([
  ['the turn only answers', [{ id: 't', rows: [think, tool, answer] }], 't'],
  ['the turn only says the marker', [{ id: 't', rows: [tool, marker] }], undefined],
  [
    'a reply boundary and a tool call come between the answer and the marker',
    [{ id: 't', rows: [think, tool, answer, boundary, tool, say('\n\nNO_REPLY')] }],
    't'
  ],
  [
    'a tool call and no boundary come between the answer and the marker',
    [{ id: 't', rows: [answer, tool, marker] }],
    undefined
  ],
  [
    'several boundaries each start a wakeup that ends quietly',
    [{ id: 't', rows: [tool, answer, boundary, tool, boundary, tool, marker] }],
    't'
  ],
  [
    'a wakeup of commentary sits between the answer and the marker',
    [
      {
        id: 't',
        rows: [tool, answer, boundary, tool, say('Checking again.'), tool, boundary, tool, marker]
      }
    ],
    't'
  ],
  [
    'every step before a boundary is commentary',
    [{ id: 't', rows: [say('Looking.'), tool, boundary, say('Still looking.'), tool, marker] }],
    undefined
  ],
  ['the marker comes first and the answer last', [{ id: 't', rows: [marker, tool, answer] }], 't'],
  ['the marker follows the answer directly', [{ id: 't', rows: [answer, marker] }], 't'],
  ['commentary before a tool call ends the turn', [{ id: 't', rows: [say('On it.'), tool] }], 't'],
  [
    'a later turn is still running',
    [earlier, { id: 't', end: 'running', rows: [answer] }],
    'earlier'
  ],
  ['a later turn failed', [earlier, { id: 't', end: 'failed', rows: [answer] }], 'earlier'],
  [
    'an older reply is followed by a marker-only turn',
    [earlier, { id: 't', rows: [tool, marker] }],
    'earlier'
  ],
  [
    'an older reply is followed by an answer the marker trails after a boundary',
    [earlier, { id: 't', rows: [answer, boundary, tool, marker] }],
    't'
  ]
])('reads the reply the count took when %s', (_name, turns, expected) => {
  let counted: string | undefined
  for (let end = 1; end <= turns.length; end++) {
    const rows = replyTurnRows(turns.slice(0, end))
    counted = countedReply(rows) ?? counted
    expect(structuredVisibleReply(rows)?.observedTurnId).toBe(counted)
  }
  expect(counted).toBe(expected)
})
