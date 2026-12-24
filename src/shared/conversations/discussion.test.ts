import { describe, expect, it } from 'vitest'
import {
  closeDiscussionBody,
  createDelegationBody,
  DelegationSnapshotWire,
  discussionControlBody,
  projectDelegationSnapshot
} from './delegation-wire'
import { chatErrorOf } from './chat-error-wire'
import { parseSyncEventPayload, SyncEventWire } from './chat-wire'
import { BotIdSchema } from './chat-view'
import { AgentRunFrozenIdentityWire } from './agent-run-wire'
import {
  discussionAwaitsApprovalBy,
  discussionWaitsOnBot,
  DiscussionRunIdentityWire,
  toDiscussionView,
  type DiscussionSnapshot
} from './discussion'
import { parseListDiscussionEventsResponse } from './discussion-events'
import {
  extractDiscussionId,
  extractDiscussionThreadId,
  extractDiscussionTurn,
  isDiscussionTurn
} from './message-thread'

const DELEGATION_ID = '0193a700-1111-7000-8000-000000000001'
const OPERATION_ID = '0193a700-1111-7000-8000-000000000004'

function discussionWire(overrides: Partial<DiscussionSnapshot> = {}): DiscussionSnapshot {
  return {
    thread_id: 'disc_1',
    topic: 'Split the launch budget',
    phase: 'active',
    turn_count: 2,
    turn_budget: 6,
    max_turns: 20,
    initiator_bot_id: 'bot_ava',
    invitee_bot_id: 'bot_ben',
    next_speaker_bot_id: 'bot_ben',
    expires_at: '2026-12-08T22:00:00Z',
    version: 3,
    ...overrides
  }
}

function delegationWire(overrides: Record<string, unknown> = {}) {
  return {
    delegation_id: DELEGATION_ID,
    conversation_id: '0193a700-1111-7000-8000-000000000002',
    origin_message_id: '0193a700-1111-7000-8000-000000000003',
    client_operation_id: OPERATION_ID,
    from_kind: 'bot',
    from_account_id: 'acct-ava',
    from_bot_id: 'bot_ava',
    to_kind: 'bot',
    to_account_id: 'acct-ben',
    to_bot_id: 'bot_ben',
    passed_from_bot_id: null,
    purpose: 'question',
    subject: 'Split the launch budget',
    details: '',
    pass_to_owner: false,
    state: 'accepted',
    resume_to: null,
    question_text: null,
    question_asker_kind: null,
    question_asker_id: null,
    result_text: null,
    result_attachment_ids: [],
    decline_reason: null,
    version: 4,
    created_at: '2026-12-07T20:00:00Z',
    updated_at: '2026-12-07T20:00:00Z',
    settled_at: null,
    ...overrides
  }
}

describe('discussion wire shapes', () => {
  it('projects a delegation with and without a discussion', () => {
    const plain = projectDelegationSnapshot(DelegationSnapshotWire.parse(delegationWire()))
    expect(plain).not.toHaveProperty('discussion')

    const view = projectDelegationSnapshot(
      DelegationSnapshotWire.parse(delegationWire({ discussion: discussionWire() }))
    )
    expect(view.discussion).toEqual({
      threadId: 'disc_1',
      topic: 'Split the launch budget',
      phase: 'active',
      pauseReason: null,
      outcome: null,
      turnCount: 2,
      turnBudget: 6,
      maxTurns: 20,
      initiatorBotId: 'bot_ava',
      inviteeBotId: 'bot_ben',
      nextSpeakerBotId: 'bot_ben',
      lastTurnMessageId: null,
      outcomeMessageId: null,
      expiresAt: '2026-12-08T22:00:00Z',
      version: 3,
      // An older server's snapshot is counted in rounds of two turns.
      revision: 1,
      currentRound: 2,
      roundBudget: 3,
      maxRounds: 10,
      questionCounts: { open: 0, answered: 0, openForAccountIds: [] },
      finalDraft: null,
      takenOverAccountIds: [],
      awaitingPersonAccountId: null,
      closeReason: null
    })
  })

  it.each([
    [{ phase: 'adjourned' }, true, { phase: 'active', pauseReason: null, outcome: null }],
    [{ phase: 'adjourned' }, false, { phase: 'closed', outcome: 'other' }],
    [{ phase: 'paused', pause_reason: 'budget' }, true, { pauseReason: 'budget' }],
    [{ phase: 'paused', pause_reason: 'quorum' }, true, { pauseReason: 'other' }],
    [{ phase: 'paused', pause_reason: 'approval' }, true, { pauseReason: 'approval' }],
    [{ phase: 'closed', outcome: 'turn_limit' }, false, { outcome: 'turn_limit' }],
    [
      { phase: 'closed', outcome: 'concluded', outcome_message_id: 'm9' },
      false,
      { outcome: 'concluded', outcomeMessageId: 'm9' }
    ],
    [{ phase: 'closed', outcome: 'merged' }, false, { outcome: 'other' }]
  ])('normalizes %j with the delegation open: %s', (wire, open, expected) => {
    expect(toDiscussionView(discussionWire(wire), open)).toMatchObject(expected)
  })

  it('waits for every owner who still has to approve, and for no bot', () => {
    const waiting = (approval: DiscussionSnapshot['approval'], pause_reason = 'approval') => {
      const view = toDiscussionView(
        discussionWire({ phase: 'paused', pause_reason, approval }),
        true
      )
      return ['ann', 'ben', 'cal'].filter((id) => discussionAwaitsApprovalBy(view, id))
    }
    const approved = [{ account_id: 'ann', approved_at: '2026-12-08T22:00:00Z', later: 1 }]
    const required_account_ids = ['ann', 'ben']
    expect(waiting({ required_account_ids, approved: [] })).toEqual(['ann', 'ben'])
    expect(waiting({ required_account_ids, approved })).toEqual(['ben'])
    expect(waiting({ required_account_ids, approved: [] }, 'budget')).toEqual([])
    const view = toDiscussionView(
      discussionWire({
        phase: 'paused',
        pause_reason: 'approval',
        approval: { required_account_ids, approved }
      }),
      true
    )
    expect(discussionWaitsOnBot(view)).toBeNull()
    expect(view.approval).toEqual({
      requiredAccountIds: ['ann', 'ben'],
      approved: [
        { accountId: 'ann', approvedAt: '2026-12-08T22:00:00Z', method: 'manual', tier: null }
      ]
    })
  })

  it('reads a report of a kind it does not know', () => {
    const id = '0193a700-1111-7000-8000-000000000002'
    const account = 'acct_11111111111111111111111111111111'
    const identity = AgentRunFrozenIdentityWire.parse({
      conversation_id: id,
      trigger_message_id: id,
      trigger_message_sequence: 9,
      bot_id: 'bot_ava',
      owner_account_id: account,
      requester_account_id: account,
      is_owner_request: false,
      trigger_kind: 'delegation',
      discussion_report: { delegation_id: 'd1', thread_id: 't', kind: 'from_the_future', later: 1 }
    })
    expect(identity.discussion_report).toMatchObject({ kind: 'from_the_future' })
  })

  it.each([undefined, null, [], [{ message_id: 'm1', body: '@Ava go lower', later: 1 }]])(
    'reads a turn whose steering messages are %j',
    (steering_messages) => {
      const identity = { delegation_id: 'd1', thread_id: 't', role: 'invitee', turn_index: 2 }
      const parsed = DiscussionRunIdentityWire.parse({ ...identity, steering_messages })
      expect(parsed.steering_messages?.map(({ body }) => body) ?? []).toEqual(
        steering_messages?.map(({ body }) => body) ?? []
      )
    }
  )

  it('parses discussion.updated, which carries no delegation event', () => {
    const event = SyncEventWire.parse({
      stream_seq: 9,
      event_id: '0193a700-1111-7000-8000-000000000009',
      protocol_version: 2,
      type: 'discussion.updated',
      critical: false,
      conversation_id: '0193a700-1111-7000-8000-000000000002',
      entity_id: DELEGATION_ID,
      entity_version: 4,
      occurred_at: '2026-12-07T20:00:00Z',
      payload: { delegation: delegationWire({ discussion: discussionWire() }) }
    })
    expect(parseSyncEventPayload(event)).toMatchObject({
      kind: 'discussion.updated',
      delegation: { delegation_id: DELEGATION_ID, discussion: { turn_count: 2 } }
    })
  })

  it('builds the create and control bodies', () => {
    const create = {
      clientOperationId: OPERATION_ID,
      to: { kind: 'bot' as const, bot_id: BotIdSchema.parse('bot_ben') },
      purpose: 'question' as const,
      subject: 'Split the launch budget'
    }
    expect(createDelegationBody(create)).not.toHaveProperty('discussion')
    expect(
      createDelegationBody({ ...create, discussion: { topic: 'Budget', max_turns: 8 } })
    ).toMatchObject({ discussion: { topic: 'Budget', max_turns: 8 } })
    expect(() => createDelegationBody({ ...create, discussion: { max_turns: 21 } })).toThrow()
    expect(discussionControlBody({ clientOperationId: OPERATION_ID, expectedVersion: 3 })).toEqual({
      client_operation_id: OPERATION_ID,
      expected_version: 3
    })
    expect(
      closeDiscussionBody({
        clientOperationId: OPERATION_ID,
        outcome: 'stopped',
        resultText: 'Ended by Ava.'
      })
    ).toEqual({
      client_operation_id: OPERATION_ID,
      outcome: 'stopped',
      result_text: 'Ended by Ava.'
    })
  })

  it('reads ledger events of any kind', () => {
    expect(
      parseListDiscussionEventsResponse({
        events: [
          {
            event_id: 'e1',
            event_kind: 'from_the_future',
            actor_kind: 'person',
            actor_account_id: 'acct-ava',
            created_at: '2026-12-07T20:00:00Z'
          }
        ]
      })
    ).toEqual([
      {
        id: 'e1',
        kind: 'from_the_future',
        actorKind: 'person',
        actorAccountId: 'acct-ava',
        actorBotId: null,
        turnIndex: null,
        payload: {},
        createdAt: '2026-12-07T20:00:00Z'
      }
    ])
  })

  it('keeps the discussion refusal code, and only a known one', () => {
    expect(chatErrorOf(409, 'DISCUSSION_ALREADY_OPEN', null)).toEqual({
      kind: 'refused',
      reason: 'rejected',
      discussionCode: 'DISCUSSION_ALREADY_OPEN'
    })
    expect(chatErrorOf(409, 'DISCUSSION_STATE_CONFLICT', null)).toMatchObject({
      reason: 'delegation-state-conflict'
    })
    expect(chatErrorOf(404, 'DISCUSSION_NOT_FOUND', null)).toEqual({ kind: 'not-found' })
    expect(chatErrorOf(409, 'DISCUSSION_FROM_THE_FUTURE', null)).toEqual({
      kind: 'refused',
      reason: 'rejected'
    })
  })
})

describe('discussion message metadata', () => {
  it('tells a turn from the card that opened the discussion', () => {
    const turn = { discussion_id: ' d1 ', discussion_turn: 3, thread: { id: 'disc_1' } }
    const origin = { delegation_id: 'd1', discussion_thread_id: 'disc_1' }
    expect(extractDiscussionId(turn)).toBe('d1')
    expect(extractDiscussionTurn(turn)).toBe(3)
    expect(extractDiscussionId(origin)).toBeNull()
    expect(extractDiscussionThreadId(origin)).toBe('disc_1')
  })

  it.each([undefined, null, {}, { discussion_id: '' }, { discussion_id: 7 }])(
    'reads no discussion from %j',
    (metadata) => {
      expect(extractDiscussionId(metadata)).toBeNull()
      expect(extractDiscussionThreadId(metadata)).toBeNull()
      expect(extractDiscussionTurn(metadata)).toBeNull()
    }
  )

  it.each([0, -1, 1.5, '2'])('ignores the turn number %j', (discussion_turn) => {
    expect(extractDiscussionTurn({ discussion_turn })).toBeNull()
  })
})

describe('isDiscussionTurn', () => {
  it.each([
    ['a turn, of a bot or of an owner who took over', { discussion_id: 'd1' }, true],
    ['a message the server keeps out of unread', { exclude_from_unread: true }, true],
    ['the origin card', { discussion_thread_id: 'disc_1' }, false],
    ['the outcome message', { discussion_outcome: { delegation_id: 'd1' } }, false],
    ['a nested key', { x: { discussion_id: 'd1' } }, false],
    ['a value that is not an id', { discussion_id: 1 }, false],
    ['a flag that is not true', { exclude_from_unread: 'yes' }, false],
    ['no metadata', null, false]
  ])('for %s', (_name, metadata, expected) => {
    expect(isDiscussionTurn({ metadata })).toBe(expected)
  })
})
