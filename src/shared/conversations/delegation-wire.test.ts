import { describe, expect, it } from 'vitest'
import {
  acceptDelegationBody,
  answerDelegationBody,
  askBackDelegationBody,
  completeDelegationBody,
  createDelegationBody,
  declineDelegationBody,
  DelegationSnapshotWire,
  failDelegationBody,
  parseCreateDelegationResponse,
  parseDelegationMutationResponse,
  parseGetDelegationResponse,
  parseListDelegationsResponse,
  passToPersonDelegationBody,
  projectDelegationSnapshot,
  withdrawDelegationBody
} from './delegation-wire'
import { parseSyncEventPayload, SyncEventWire } from './chat-wire'
import { BotIdSchema, DelegationIdSchema } from './chat-view'
import { AccountIdSchema } from './people'

const UUID_1 = '0193a700-1111-7000-8000-000000000001'
const UUID_2 = '0193a700-1111-7000-8000-000000000002'
const UUID_3 = '0193a700-1111-7000-8000-000000000003'
const UUID_4 = '0193a700-1111-7000-8000-000000000004'
const UUID_5 = '0193a700-1111-7000-8000-000000000005'

function sampleDelegationWire() {
  return {
    delegation_id: UUID_1,
    conversation_id: UUID_2,
    origin_message_id: UUID_3,
    client_operation_id: UUID_4,
    from_kind: 'person',
    from_account_id: 'acct-lin',
    from_bot_id: null,
    to_kind: 'bot',
    to_account_id: 'acct-shu',
    to_bot_id: 'bot_remember_anything',
    passed_from_bot_id: null,
    purpose: 'handoff',
    subject: 'Verify release notes before tag',
    details: 'Check changelog entries since v0.9.0.',
    pass_to_owner: true,
    state: 'requested',
    resume_to: null,
    question_text: null,
    question_asker_kind: null,
    question_asker_id: null,
    result_text: null,
    result_attachment_ids: [],
    decline_reason: null,
    version: 1,
    created_at: '2026-12-07T20:00:00Z',
    updated_at: '2026-12-07T20:00:00Z',
    settled_at: null
  }
}

function sampleEventWire() {
  return {
    event_id: UUID_5,
    delegation_id: UUID_1,
    client_operation_id: UUID_4,
    actor_kind: 'person',
    actor_account_id: 'acct-lin',
    actor_bot_id: null,
    event_kind: 'created',
    from_state: null,
    to_state: 'requested',
    payload: {},
    created_at: '2026-12-07T20:00:00Z'
  }
}

function sampleMessageWire() {
  return {
    id: UUID_3,
    client_message_id: UUID_4,
    conversation_id: UUID_2,
    conversation_sequence: 7,
    sender_account_id: 'acct-lin',
    sender_kind: 'person',
    sender_bot_id: null,
    kind: 'delegation',
    body: 'Verify release notes before tag',
    body_format: 'plain',
    reply_to_message_id: null,
    mentions: [],
    metadata: { delegation_id: UUID_1 },
    version: 1,
    created_at: '2026-12-07T20:00:00Z',
    edited_at: null,
    deleted_at: null
  }
}

describe('delegation-wire', () => {
  it('round-trips delegation snapshots and projects to camelCase view', () => {
    const parsed = DelegationSnapshotWire.parse(sampleDelegationWire())
    const view = projectDelegationSnapshot(parsed)
    expect(view).toMatchObject({
      id: UUID_1,
      conversationId: UUID_2,
      originMessageId: UUID_3,
      fromKind: 'person',
      fromAccountId: 'acct-lin',
      toKind: 'bot',
      toAccountId: 'acct-shu',
      toBotId: 'bot_remember_anything',
      purpose: 'handoff',
      subject: 'Verify release notes before tag',
      passToOwner: true,
      state: 'requested',
      version: 1
    })
  })

  it('builds snake_case request bodies matching api-phase6.md', () => {
    const botId = BotIdSchema.parse('bot_remember_anything')
    const peerBotId = BotIdSchema.parse('bot_peer_reviewer')
    const parentId = DelegationIdSchema.parse(UUID_1)
    const accountId = AccountIdSchema.parse('acct-shu')
    expect(
      createDelegationBody({
        clientOperationId: UUID_4,
        from: { kind: 'bot', bot_id: botId },
        to: { kind: 'bot', bot_id: peerBotId },
        purpose: 'handoff',
        subject: 'Check staging health',
        details: 'Verify metrics before rollout.',
        parentDelegationId: parentId
      })
    ).toEqual({
      client_operation_id: UUID_4,
      from: { kind: 'bot', bot_id: 'bot_remember_anything' },
      to: { kind: 'bot', bot_id: 'bot_peer_reviewer' },
      purpose: 'handoff',
      subject: 'Check staging health',
      details: 'Verify metrics before rollout.',
      parent_delegation_id: UUID_1
    })

    expect(
      createDelegationBody({
        clientOperationId: UUID_4,
        from: { kind: 'bot', bot_id: botId },
        to: { kind: 'person', account_id: accountId },
        purpose: 'question',
        subject: 'Ready to ship?',
        details: 'Need final sign-off.',
        passToOwner: false,
        parentRunId: UUID_1,
        parentItemRef: 'bot-item:item-1'
      })
    ).toEqual({
      client_operation_id: UUID_4,
      from: { kind: 'bot', bot_id: 'bot_remember_anything' },
      to: { kind: 'person', account_id: 'acct-shu' },
      purpose: 'question',
      subject: 'Ready to ship?',
      details: 'Need final sign-off.',
      pass_to_owner: false,
      parent_run_id: UUID_1,
      parent_item_ref: 'bot-item:item-1'
    })

    expect(
      acceptDelegationBody(UUID_4, { expectedFromState: 'requested', expectedVersion: 1 })
    ).toEqual({
      client_operation_id: UUID_4,
      expected_from_state: 'requested',
      expected_version: 1
    })
    expect(askBackDelegationBody(UUID_4, 'Which branch?')).toEqual({
      client_operation_id: UUID_4,
      question_text: 'Which branch?'
    })
    expect(answerDelegationBody(UUID_4, 'main')).toEqual({
      client_operation_id: UUID_4,
      answer_text: 'main'
    })
    expect(
      completeDelegationBody(UUID_4, {
        resultText: 'All verified.',
        resultAttachmentIds: ['att-1']
      })
    ).toEqual({
      client_operation_id: UUID_4,
      result_text: 'All verified.',
      result_attachment_ids: ['att-1']
    })
    expect(declineDelegationBody(UUID_4, 'Out of office')).toEqual({
      client_operation_id: UUID_4,
      reason: 'Out of office'
    })
    expect(passToPersonDelegationBody(UUID_4, 'Needs repo access')).toEqual({
      client_operation_id: UUID_4,
      note: 'Needs repo access'
    })
    expect(failDelegationBody(UUID_4, 'Sandbox blocked')).toEqual({
      client_operation_id: UUID_4,
      reason: 'Sandbox blocked'
    })
    expect(withdrawDelegationBody(UUID_4)).toEqual({
      client_operation_id: UUID_4
    })
  })

  it('parses HTTP responses and delegation sync events', () => {
    const created = parseCreateDelegationResponse({
      delegation: sampleDelegationWire(),
      message: sampleMessageWire(),
      event: sampleEventWire(),
      run_id: UUID_5
    })
    expect(created.run_id).toBe(UUID_5)

    const mutated = parseDelegationMutationResponse({
      delegation: { ...sampleDelegationWire(), state: 'accepted', version: 2 },
      event: {
        ...sampleEventWire(),
        event_kind: 'accepted',
        from_state: 'requested',
        to_state: 'accepted'
      }
    })
    expect(mutated.delegation.state).toBe('accepted')

    const got = parseGetDelegationResponse({
      delegation: sampleDelegationWire(),
      events: [sampleEventWire()]
    })
    expect(got.events).toHaveLength(1)

    const listed = parseListDelegationsResponse({ delegations: [sampleDelegationWire()] })
    expect(listed).toHaveLength(1)

    const syncEvent = SyncEventWire.parse({
      stream_seq: 12,
      event_id: UUID_5,
      protocol_version: 2,
      type: 'delegation.updated',
      critical: true,
      conversation_id: UUID_2,
      entity_id: UUID_1,
      entity_version: 2,
      occurred_at: '2026-12-07T20:01:00Z',
      payload: {
        delegation: { ...sampleDelegationWire(), state: 'accepted', version: 2 },
        event: {
          ...sampleEventWire(),
          event_kind: 'accepted',
          from_state: 'requested',
          to_state: 'accepted'
        }
      }
    })
    const parsed = parseSyncEventPayload(syncEvent)
    expect(parsed.kind).toBe('delegation.updated')
    if (parsed.kind === 'delegation.updated') {
      expect(parsed.delegation.state).toBe('accepted')
    }
  })

  it('rejects malformed delegation payloads', () => {
    expect(() =>
      DelegationSnapshotWire.parse({ ...sampleDelegationWire(), state: 'bogus_state' })
    ).toThrow()
    expect(() => DelegationSnapshotWire.parse({ ...sampleDelegationWire(), subject: '' })).toThrow()
  })
})
