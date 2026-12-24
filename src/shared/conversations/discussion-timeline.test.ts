import { describe, expect, it } from 'vitest'
import { discussionTriggerOf } from './discussion-trigger'
import { parseDiscussionTimeline } from './discussion-timeline'
import { parseSignoffChange } from './discussion-signoff-policy'
import { DelegationSnapshotWire, projectDelegationSnapshot } from './delegation-wire'
import { discussionAwaitsAnswerBy, discussionAwaitsApprovalBy } from './discussion'

const TEXT = '1. Launch in May.\n\n   2. Two   spaces stay.'
const draft = {
  version: 2,
  sha256: '9f2c',
  text: TEXT,
  turn_index: 4,
  has_key_actions: true,
  key_actions: ['money', 'from_the_future'],
  status: 'pending_signoff'
}
const delegation = {
  delegation_id: '0193a700-1111-7000-8000-000000000001',
  conversation_id: '0193a700-1111-7000-8000-000000000002',
  origin_message_id: '0193a700-1111-7000-8000-000000000003',
  client_operation_id: '0193a700-1111-7000-8000-000000000004',
  from_kind: 'bot',
  from_account_id: 'acct-ava',
  from_bot_id: 'bot_ava',
  to_kind: 'bot',
  to_account_id: 'acct-ben',
  to_bot_id: 'bot_ben',
  passed_from_bot_id: null,
  purpose: 'question',
  subject: 'Launch',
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
  discussion: {
    thread_id: 'disc_1',
    topic: 'Launch',
    phase: 'paused',
    pause_reason: 'approval',
    turn_count: 4,
    turn_budget: 12,
    max_turns: 40,
    initiator_bot_id: 'bot_ava',
    invitee_bot_id: 'bot_ben',
    expires_at: '2026-12-08T22:00:00Z',
    version: 9,
    revision: 2,
    round_budget: 6,
    max_rounds: 20,
    current_round: 3,
    question_counts: { open: 1, answered: 1, open_for_account_ids: ['acct-ben'] },
    final_draft: draft,
    approval: {
      required_account_ids: ['acct-ava', 'acct-ben'],
      approved: [{ account_id: 'acct-ava', method: 'automatic', tier: 'full_access' }],
      pending_account_ids: ['acct-ben'],
      final_draft_version: 2,
      final_draft_sha256: '9f2c'
    }
  }
}

describe('the revision 2 snapshot', () => {
  const { discussion } = projectDelegationSnapshot(DelegationSnapshotWire.parse(delegation))

  it('keeps the exact draft, its rounds and who still has to act', () => {
    expect(discussion).toMatchObject({
      revision: 2,
      currentRound: 3,
      roundBudget: 6,
      finalDraft: { text: TEXT, sha256: '9f2c', keyActions: ['money', 'from_the_future'] },
      approval: { approved: [{ accountId: 'acct-ava', method: 'automatic', tier: 'full_access' }] }
    })
    expect(discussionAwaitsApprovalBy(discussion!, 'acct-ava')).toBe(false)
    expect(discussionAwaitsApprovalBy(discussion!, 'acct-ben')).toBe(true)
    expect(discussionAwaitsAnswerBy(discussion!, 'acct-ben')).toBe(true)
    expect(discussionAwaitsAnswerBy(discussion!, 'acct-ava')).toBe(false)
  })
})

describe('parseDiscussionTimeline', () => {
  it('reads rounds, questions, the ledger and what the viewer may do', () => {
    const { timeline } = parseDiscussionTimeline({
      delegation,
      final_draft: draft,
      open_questions: [
        { id: 'q1', question: 'How many?', addressed_to: 'owner', status: 'open' },
        { id: 'q2', question: 'When?', addressed_to: 'bot', status: 'answered', answer: 'May' }
      ],
      rounds: [
        {
          round_index: 1,
          summary: 'Proposes May',
          turns: [
            {
              turn_index: 1,
              round_index: 1,
              speaker: { kind: 'person', account_id: 'acct-ava' },
              body: 'May?',
              created_at: '2026-12-07T20:00:00Z'
            }
          ]
        }
      ],
      events: [
        {
          event_id: 'e1',
          event_kind: 'a_kind_from_the_future',
          actor_kind: 'system',
          created_at: '2026-12-07T20:00:00Z'
        }
      ],
      viewer: {
        account_id: 'acct-ben',
        is_party: true,
        signoff: { tier: 'an_unknown_tier', source: 'pair' },
        actions: ['approve', 'an_unknown_action', 'stop']
      }
    })
    expect(timeline).toMatchObject({
      finalDraft: { text: TEXT },
      questions: [
        { id: 'q1', open: true, addressedTo: 'owner' },
        { id: 'q2', open: false, answer: 'May' }
      ],
      rounds: [{ turns: [{ speaker: { kind: 'person', accountId: 'acct-ava' }, final: false }] }],
      events: [{ kind: 'a_kind_from_the_future' }],
      viewer: {
        // A tier this build does not know is read as the one that always asks.
        signoff: { tier: 'ask_every_time', source: 'pair' },
        actions: ['approve', 'stop']
      }
    })
  })
})

describe('parseSignoffChange', () => {
  it('reads what a live switch settled, and a removal that settles nothing', () => {
    const effective = { tier: 'full_access', source: 'pair' }
    expect(
      parseSignoffChange({ effective, applied: [{ delegation_id: 'd1', result: 'agreed' }] })
    ).toMatchObject({ effective, applied: [{ delegationId: 'd1', result: 'agreed' }] })
    expect(parseSignoffChange({ deleted: true, effective }).applied).toEqual([])
  })
})

describe('discussionTriggerOf', () => {
  it('reads only a message’s own status', () => {
    expect(
      discussionTriggerOf({
        discussion_trigger: {
          version: 1,
          status: 'not_started',
          reason: 'PEER_VERSION_UNSUPPORTED',
          peer_bot_id: 'bot_ben',
          retryable: true
        }
      })
    ).toMatchObject({ status: 'not_started', reason: 'PEER_VERSION_UNSUPPORTED', retryable: true })
    expect(discussionTriggerOf({ nested: { discussion_trigger: { status: 'held' } } })).toBeNull()
    expect(discussionTriggerOf({ discussion_trigger: { status: 'someday' } })).toBeNull()
    expect(discussionTriggerOf(null)).toBeNull()
  })

  it('keeps a refusal whose reason it does not know', () => {
    expect(
      discussionTriggerOf({ discussion_trigger: { status: 'not_started', reason: 'NEW_ONE' } })
    ).toMatchObject({ status: 'not_started', reason: null, retryable: false })
  })
})
