import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  withReplyHistory,
  type AgentSessionLastTurn
} from '../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import { agentSessionRecordFixture } from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { encodeAgentSessionRecord } from '../../../shared/agent-session/lifecycle/records/agent-session-record-stored-form'
import { hasQuietBotActivity, unreadBotChat } from '../../../shared/bots/bot-unread-replies'
import { loadAgentSessionStoreRows } from '../../runtime/agent-session/records/agent-session-record-rows'
import { AGENT_SESSION_ITEM_WIRE_VERSION } from '../agent-session-wire/publication/history/agent-session-item-presentation-contract'
import { openJournalDomainDatabase } from './database/journal-domain-database'

type UserMessage = Extract<AgentJournalItemBody, { kind: 'message' }>
const byPerson: Partial<UserMessage> = { typedBy: { by: 'host' } }
const byAgent: Partial<UserMessage> = { typedBy: { by: 'agent' } }

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'legacy-replies-'))
  file = join(dir, 'domain.db')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const record = agentSessionRecordFixture()
const { sessionId } = record

/** A chat as an older build left it: every reply counted, whoever asked. */
function saveLegacy(openers: (Partial<UserMessage> | null)[], extra: object = {}): void {
  const { db } = openJournalDomainDatabase(file)
  const insert =
    db.prepare(`INSERT INTO journal_items(session_id, epoch, item_id, ordinal, revision,
    sequence, sequence_index, owner_fence, root, kind, message_role, command_entry, turn_id,
    wire_version, payload_json) VALUES(?,'epoch',?,?,1,?,0,1,1,?,?,0,?,?,?)`)
  let sequence = 0
  const add = (itemId: string, body: AgentJournalItemBody): void => {
    sequence++
    const item: AgentJournalRenderItem = { itemId, sequence, revision: 1, observedAt: 0, body }
    insert.run(
      sessionId,
      itemId,
      sequence,
      sequence,
      body.kind,
      body.kind === 'message' ? body.role : null,
      body.kind === 'turn' ? body.turnId : null,
      AGENT_SESSION_ITEM_WIRE_VERSION,
      JSON.stringify(item)
    )
  }
  openers.forEach((opener, index) => {
    if (opener) {
      add(`ask-${index}`, {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Go on' }],
        ...opener
      })
      add(`item-${index}`, {
        kind: 'turn',
        turnId: `turn-${index}`,
        state: 'completed',
        outcome: 'success',
        userItemId: `ask-${index}`
      })
    }
  })
  const lastTurn: AgentSessionLastTurn = {
    state: 'settled',
    at: openers.length,
    replies: openers.map((_, index) => ({ id: `turn-${index}`, at: index + 1 })),
    replySequence: openers.length,
    replyBaseline: 0,
    ...extra
  }
  db.prepare('INSERT INTO agent_session_records (session_id, record_json) VALUES (?, ?)').run(
    sessionId,
    JSON.stringify(encodeAgentSessionRecord({ ...record, lastTurn }))
  )
  db.close()
}

function lastTurnAfterLaunch(): AgentSessionLastTurn {
  const { db } = openJournalDomainDatabase(file)
  try {
    return loadAgentSessionStoreRows(db).records.get(sessionId)!.lastTurn!
  } finally {
    db.close()
  }
}

function chatOf(last: AgentSessionLastTurn) {
  return {
    chatId: sessionId,
    unread: false,
    replyHistory: {
      paneKey: 'pane',
      turns: last.replies ?? [],
      sequence: last.replySequence,
      baseline: last.replyBaseline,
      seenThrough: last.replySeenThrough
    }
  }
}

it('stops counting what other agents asked for on the first launch, and keeps a person’s answers', () => {
  saveLegacy([byAgent, byPerson, byAgent, byAgent])
  const chat = chatOf(lastTurnAfterLaunch())
  expect(unreadBotChat(chat)).toBe(1)
  // Clearing an old mistake draws no dot for it either.
  expect(hasQuietBotActivity(chat)).toBe(false)
})

it('drops a chat only agents wrote to straight to zero', () => {
  saveLegacy([byAgent, byAgent, byAgent])
  expect(unreadBotChat(chatOf(lastTurnAfterLaunch()))).toBe(0)
})

it('keeps every saved read pointing at the same reply', () => {
  saveLegacy([byPerson, byAgent, byPerson, byAgent, byPerson], { replySeenThrough: 2 })
  const chat = chatOf(lastTurnAfterLaunch())
  expect(unreadBotChat(chat)).toBe(2)
  expect(unreadBotChat(chat, { sequence: 3, at: 3 })).toBe(1)
  expect(unreadBotChat(chat, { sequence: 5, at: 5 })).toBe(0)
})

it('keeps a reply whose turn the journal no longer holds', () => {
  saveLegacy([null, byAgent])
  expect(unreadBotChat(chatOf(lastTurnAfterLaunch()))).toBe(1)
})

it('sorts once, counts new replies after it, and sorts again after an older build ran', () => {
  saveLegacy([byAgent, byAgent])
  const sorted = lastTurnAfterLaunch()
  expect(sorted.repliesSorted).toBe(true)
  expect(lastTurnAfterLaunch()).toEqual(sorted)
  const next = withReplyHistory(
    sorted,
    { state: 'settled', at: 9, replyId: 'new' },
    { initiator: 'person', openWork: false }
  )
  expect(next.repliesSorted).toBe(true)
  expect(unreadBotChat(chatOf(next))).toBe(1)
  // An older build keeps the list and drops the mark it does not know.
  const { db } = openJournalDomainDatabase(file)
  db.prepare(`UPDATE agent_session_records
    SET record_json = json_remove(record_json, '$.lastTurn.repliesSorted')`).run()
  db.close()
  expect(lastTurnAfterLaunch()).toEqual(sorted)
})
