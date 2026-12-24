import { expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_SESSION_ITEM_WIRE_VERSION } from '../agent-session-wire/publication/history/agent-session-item-presentation-contract'
import { JOURNAL_DOMAIN_SCHEMA_001 } from './database/journal-domain-schema-001'
import { journalItemStatusMetadata } from './journal-item-status-metadata'
import { JournalSqlScope } from './journal-sql-scope'
import { JournalSqlStatusContext } from './journal-sql-status-context'
import { readJournalSqlRequestStatus } from './journal-sql-status-requests'

type UserMessage = Extract<AgentJournalItemBody, { kind: 'message' }>
type TurnSetup = {
  /** `null` leaves the turn's opener out of the journal; 'self' is a turn the agent began. */
  opener?: Partial<UserMessage> | 'self'
  steered?: Partial<UserMessage>
}
const userBody = (extra: Partial<UserMessage>): UserMessage => ({
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'Go on' }],
  ...extra
})

function statusAfter(...texts: string[]) {
  return statusOf({}, ...texts)
}

function statusOf({ opener, steered }: TurnSetup, ...texts: string[]) {
  const db = new Database(':memory:')
  try {
    db.exec(JOURNAL_DOMAIN_SCHEMA_001)
    const insert = db.prepare(`INSERT INTO journal_items(
      session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence,
      root, kind, message_role, command_entry, lifecycle_state, assistant_prose, turn_scope_kind,
      turn_id, turn_item_id, wire_version, payload_json
    ) VALUES('chat','epoch',?,?,1,?,0,1,1,?,?,?,?,?,?,?,'root',?,?)`)
    const bodies: AgentJournalItemBody[] = [
      {
        kind: 'turn',
        turnId: 'root',
        state: 'completed',
        outcome: 'success',
        userItemId: opener === 'self' ? 'root' : 'ask'
      },
      ...texts.map((text): AgentJournalItemBody => ({
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text }]
      })),
      ...(opener && opener !== 'self' ? [userBody(opener)] : []),
      ...(steered ? [userBody(steered)] : [])
    ]
    const steeredIndex = steered ? bodies.length - 1 : -1
    const openerIndex = opener && opener !== 'self' ? texts.length + 1 : -1
    bodies.forEach((body, index) => {
      const sequence = index + 1
      const itemId =
        index === 0
          ? 'root'
          : index === openerIndex
            ? 'ask'
            : index === steeredIndex
              ? 'steer'
              : agentJournalItemKey({
                  provider: 'codex',
                  threadId: 't',
                  turnId: 'u',
                  ordinal: index
                })
      const item: AgentJournalRenderItem = {
        itemId,
        sequence,
        revision: 1,
        observedAt: 0,
        body,
        turnScope: { kind: 'turn', turnItemId: 'root' }
      }
      insert.run(
        itemId,
        sequence,
        sequence,
        body.kind,
        ...journalItemStatusMetadata(item),
        body.kind === 'turn' ? body.turnId : null,
        AGENT_SESSION_ITEM_WIRE_VERSION,
        JSON.stringify(item)
      )
    })
    if (steered) {
      db.prepare(`INSERT INTO journal_submission_attempts(
        session_id, epoch, message_id, attempt_sequence, attempt_index, current, item_id, ordinal,
        submitted_at, steer_turn_item_id, fingerprint, dispatch_state, payload_json
      ) VALUES('chat','epoch','steer-message',1,0,1,'steer',9,0,'root','f','accepted','{}')`).run()
    }
    db.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
      VALUES('chat','workspace','epoch',?,1)`).run(bodies.length)
    return readJournalSqlRequestStatus(
      new JournalSqlStatusContext(new JournalSqlScope(db, 'chat', 'epoch'))
    )
  } finally {
    db.close()
  }
}

const MARKER = '::browser-complete{title="Checked the browser settings"}'

it('previews the reply before a Codex browser completion marker', () => {
  expect(statusAfter('All set.', MARKER).lastAssistantMessage).toBe('All set.')
})

it('sanitizes long Markdown links before truncating lastAssistantMessage to the preview limit', () => {
  const longLabel =
    'Fix Tauri v2 Knotport.app landing on Connect pairing screen: auto-boot & auto-connect local desktop runtime 1:1 with automatic daemon launch, session handoff, and full recovery checks across workspaces'
  const preview = statusAfter(`[${longLabel}](item:167)`).lastAssistantMessage
  expect(preview).toBeDefined()
  expect(preview!.startsWith('Fix Tauri v2 Knotport.app')).toBe(true)
  expect(preview!.startsWith('[')).toBe(false)
  expect(preview).not.toContain('item:167')
  expect(preview!.length).toBeLessThanOrEqual(200)
})

const fromAgent: Partial<UserMessage> = { typedBy: { by: 'agent' } }

it.each<[string, TurnSetup, string | undefined]>([
  ['a person’s message', { opener: {} }, undefined],
  ['an opener this journal no longer has', {}, undefined],
  ['another agent’s message', { opener: fromAgent }, 'agent'],
  ['the agent itself', { opener: 'self' }, 'agent'],
  ['another agent, joined by a person', { opener: fromAgent, steered: {} }, undefined],
  ['another agent, joined by a third', { opener: fromAgent, steered: fromAgent }, 'agent']
])('names who started a turn opened by %s', (_name, setup, initiator) => {
  const { latestRequest } = statusOf(setup, 'Done.')
  expect(latestRequest?.kind).toBe('turn')
  expect(latestRequest && 'initiator' in latestRequest ? latestRequest.initiator : undefined).toBe(
    initiator
  )
})
