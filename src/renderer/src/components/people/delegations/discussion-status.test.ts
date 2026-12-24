import { describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type { DiscussionView } from '../../../../../shared/conversations/discussion'
import { delegationPanelBucket } from '../../conversations/delegation-panel-fusion'
import {
  delegationDiscussionStatus,
  discussionPairOf,
  discussionResultText,
  discussionStatusText,
  type DiscussionActor
} from './discussion-status'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  CAROL,
  discussionDelegation,
  GROUP
} from './discussion-test-data'

const names = { [ALICE]: 'Alice', [BOB]: 'Bob', [CAROL]: 'Carol' }
const bots: Record<string, string> = { [ALICE_BOT]: 'Finance', [BOB_BOT]: 'Marketing' }

function statusOf(
  discussion: Partial<DiscussionView>,
  {
    state = 'accepted',
    viewer = CAROL,
    actor = null
  }: { state?: DelegationView['state']; viewer?: typeof ALICE; actor?: DiscussionActor } = {}
): string {
  const delegation = discussionDelegation(discussion, { state })
  return discussionStatusText({
    delegation,
    discussion: delegation.discussion!,
    pair: discussionPairOf(delegation, {
      bot: (id) => bots[id]!,
      person: (id) => names[id]!
    }),
    viewerAccountId: viewer,
    actor,
    t: translate
  })
}

describe('discussionStatusText', () => {
  it('waits for the invited bot, and names it as yours to its owner', () => {
    expect(statusOf({}, { state: 'requested' })).toBe("Waiting for Bob's Bot")
    expect(statusOf({}, { state: 'requested', viewer: BOB })).toBe('Waiting for your Bot')
  })

  it('counts the turn being written, and never past the budget', () => {
    expect(statusOf({ turnCount: 0 })).toBe('Discussing · turn 1 of 6')
    expect(statusOf({ turnCount: 2 })).toBe('Discussing · turn 3 of 6')
    expect(statusOf({ turnCount: 4, nextSpeakerBotId: null })).toBe('Discussing · turn 4 of 6')
    expect(statusOf({ turnCount: 6 })).toBe('Discussing · turn 6 of 6')
  })

  it.each<[string, Partial<DiscussionView>, DiscussionActor]>([
    ['Paused after 6 turns', { pauseReason: 'budget', turnCount: 6 }, null],
    ['Paused by a group admin', { pauseReason: 'admin' }, null],
    ['Paused · Marketing is unavailable', { pauseReason: 'stalled' }, null],
    ['Paused · waiting for Bob', { pauseReason: 'owner' }, null],
    ['Paused · waiting for Bob', { pauseReason: 'owner' }, { accountId: BOB, name: 'Bob' }],
    ['Paused by Alice', { pauseReason: 'owner' }, { accountId: ALICE, name: 'Alice' }],
    ['Paused', { pauseReason: 'owner', nextSpeakerBotId: null }, null],
    ['Paused', { pauseReason: 'other' }, null]
  ])('says %s', (expected, discussion, actor) => {
    expect(statusOf({ phase: 'paused', ...discussion }, { actor })).toBe(expected)
  })

  const approval = (...approved: string[]): Partial<DiscussionView> => ({
    phase: 'paused',
    pauseReason: 'approval',
    approval: {
      requiredAccountIds: [ALICE, BOB],
      approved: approved.map((accountId) => ({
        accountId,
        approvedAt: null,
        method: 'manual' as const,
        tier: null
      }))
    }
  })
  it.each([
    ['Waiting for your approval', approval(), ALICE],
    ['You approved · Waiting for Bob', approval(ALICE), ALICE],
    ['Waiting for your approval', approval(ALICE), BOB],
    ['Waiting for Alice and Bob to approve', approval(), CAROL],
    ['Waiting for Bob to approve', approval(ALICE), CAROL]
  ])('says %s while it waits for approval', (expected, discussion, viewer) => {
    expect(statusOf(discussion, { viewer })).toBe(expected)
  })

  it('names who confirmed an agreement', () => {
    const closed = { ...approval(BOB, ALICE), phase: 'closed', outcome: 'concluded' } as const
    expect(statusOf({ ...closed, pauseReason: null }, { state: 'done' })).toBe(
      'Agreed · Confirmed by Alice and Bob'
    )
  })

  it('tells the owner a paused discussion waits for them', () => {
    expect(statusOf({ phase: 'paused', pauseReason: 'owner' }, { viewer: BOB })).toBe(
      'Paused · waiting for you'
    )
  })

  it.each<[string, Partial<DiscussionView>, DiscussionActor]>([
    ['Agreed', { outcome: 'concluded' }, null],
    ['Ended by Alice', { outcome: 'stopped' }, { accountId: ALICE, name: 'Alice' }],
    ['Ended', { outcome: 'stopped' }, null],
    ['Ended at 20 turns without agreement', { outcome: 'turn_limit' }, null],
    ['Expired', { outcome: 'expired' }, null],
    ['Ended', { outcome: 'other' }, null]
  ])('says %s once closed', (expected, discussion, actor) => {
    expect(statusOf({ phase: 'closed', ...discussion }, { actor, state: 'done' })).toBe(expected)
  })
})

it('shows a closed discussion result, but not the line written when an owner ends it', () => {
  const result = (text: string | null, phase: 'active' | 'closed' = 'closed'): string | null => {
    const delegation = discussionDelegation({ phase }, { resultText: text })
    return discussionResultText(delegation, delegation.discussion!)
  }
  expect(result(' Finance keeps 60k. ')).toBe('Finance keeps 60k.')
  expect(result('Ended by Alice.')).toBeNull()
  expect(result(null)).toBeNull()
  expect(result('Finance keeps 60k.', 'active')).toBeNull()
})

it('gives the panel and the rail the same line, and none for any other delegation', () => {
  const paused = discussionDelegation({ phase: 'paused', pauseReason: 'budget', turnCount: 6 })
  expect(delegationDiscussionStatus(paused, CAROL, GROUP, translate)).toBe('Paused after 6 turns')
  expect(
    delegationDiscussionStatus({ ...paused, discussion: undefined }, CAROL, GROUP, translate)
  ).toBeNull()
})

it('puts a discussion in the panel by what it waits for', () => {
  const bucket = (
    discussion: Partial<DiscussionView>,
    viewer: typeof ALICE,
    state: DelegationView['state'] = 'accepted'
  ): string => delegationPanelBucket(discussionDelegation(discussion, { state }), viewer)
  expect(bucket({}, BOB, 'requested')).toBe('waiting')
  expect(bucket({ turnCount: 2 }, CAROL)).toBe('working')
  const budget = { phase: 'paused', pauseReason: 'budget' } as const
  expect(bucket(budget, ALICE)).toBe('needs_you')
  expect(bucket(budget, BOB)).toBe('waiting')
  const approval: Partial<DiscussionView> = {
    phase: 'paused',
    pauseReason: 'approval',
    approval: {
      requiredAccountIds: [ALICE, BOB],
      approved: [{ accountId: ALICE, approvedAt: null, method: 'manual' as const, tier: null }]
    }
  }
  expect(bucket(approval, ALICE)).toBe('waiting')
  expect(bucket(approval, BOB)).toBe('needs_you')
  expect(bucket(approval, CAROL)).toBe('waiting')
  const owner = { phase: 'paused', pauseReason: 'owner' } as const
  expect(bucket(owner, BOB)).toBe('needs_you')
  expect(bucket(owner, ALICE)).toBe('waiting')
  expect(bucket({ phase: 'closed', outcome: 'stopped' }, ALICE)).toBe('done')
})
