import { describe, expect, it } from 'vitest'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { discussionView } from '../people/delegations/discussion-test-data'
import {
  delegationPanelBucket,
  discussionSpeaksForItem,
  fuseDelegationsWithBotItems
} from './delegation-panel-fusion'

const SHU = AccountIdSchema.parse('acct-shu')
const LIN = AccountIdSchema.parse('acct-lin')
const CONV = ConversationIdSchema.parse('0193a700-1111-7000-8000-000000000010')
const BOT = BotIdSchema.parse('bot-remember')

function makeDelegation(idSuffix: string, overrides: Partial<DelegationView> = {}): DelegationView {
  return {
    id: DelegationIdSchema.parse(`0193a700-1111-7000-8000-0000000000${idSuffix}`),
    conversationId: CONV,
    originMessageId: ServerMessageIdSchema.parse(`0193a700-1111-7000-8000-0000000001${idSuffix}`),
    clientOperationId: `0193a700-1111-7000-8000-0000000002${idSuffix}`,
    fromKind: 'person',
    fromAccountId: LIN,
    fromBotId: null,
    toKind: 'person',
    toAccountId: SHU,
    toBotId: null,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: 'Review release notes',
    details: '',
    passToOwner: false,
    state: 'requested',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: null,
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    createdAt: '2026-12-07T20:00:00Z',
    updatedAt: '2026-12-07T20:00:00Z',
    settledAt: null,
    ...overrides
  }
}

function makeBotItemWithDelegation(
  uid: string,
  delegationId: string
): Pick<BotItem, 'uid' | 'links'> {
  return {
    uid,
    links: [{ kind: 'delegation', ref: delegationId }]
  }
}

describe('delegation-panel-fusion', () => {
  it('deduplicates Bot-targeted delegations that already have a linked BotItem', () => {
    const botDelegation = makeDelegation('01', {
      toKind: 'bot',
      toAccountId: SHU,
      toBotId: BOT,
      state: 'accepted'
    })
    const personRequestToShu = makeDelegation('02', {
      fromAccountId: LIN,
      toKind: 'person',
      toAccountId: SHU,
      state: 'requested'
    })
    const askedBackToShu = makeDelegation('03', {
      fromAccountId: SHU,
      toKind: 'person',
      toAccountId: LIN,
      state: 'asked_back',
      questionText: 'EN only?'
    })
    const waitingOnLin = makeDelegation('04', {
      fromAccountId: SHU,
      toKind: 'person',
      toAccountId: LIN,
      state: 'requested'
    })
    const doneDelegation = makeDelegation('05', {
      fromAccountId: SHU,
      toKind: 'person',
      toAccountId: LIN,
      state: 'done',
      resultText: 'Looks good'
    })

    const item = makeBotItemWithDelegation('item-1', botDelegation.id)
    const fused = fuseDelegationsWithBotItems(
      [botDelegation, personRequestToShu, askedBackToShu, waitingOnLin, doneDelegation],
      [item],
      SHU
    )

    // Bot delegation is absorbed into the BotItem row, not duplicated
    expect(fused.deduplicatedIds.has(botDelegation.id)).toBe(true)
    expect(fused.delegationByItemUid.get('item-1')?.id).toBe(botDelegation.id)
    expect(fused.buckets.working).toHaveLength(0)

    // Remaining delegations land in the right buckets
    expect(fused.buckets.needs_you.map((d) => d.id)).toEqual([
      personRequestToShu.id,
      askedBackToShu.id
    ])
    expect(fused.buckets.waiting.map((d) => d.id)).toEqual([waitingOnLin.id])
    expect(fused.buckets.done.map((d) => d.id)).toEqual([doneDelegation.id])
    expect(fused.additionalNeedsYou).toBe(2)
    expect(fused.additionalWorking).toBe(0)
  })

  it('places accepted person-targeted delegations for viewer in working', () => {
    const acceptedByShu = makeDelegation('06', {
      fromAccountId: LIN,
      toKind: 'person',
      toAccountId: SHU,
      state: 'accepted'
    })
    expect(delegationPanelBucket(acceptedByShu, SHU)).toBe('working')
    expect(delegationPanelBucket(acceptedByShu, LIN)).toBe('waiting')
  })

  it('places unaccepted (requested) Bot delegations in waiting and only accepted Bot delegations in working', () => {
    const requestedBot = makeDelegation('07', {
      fromAccountId: SHU,
      toKind: 'bot',
      toAccountId: LIN,
      toBotId: BOT,
      state: 'requested'
    })
    const acceptedBot = makeDelegation('08', {
      fromAccountId: SHU,
      toKind: 'bot',
      toAccountId: LIN,
      toBotId: BOT,
      state: 'accepted'
    })

    expect(delegationPanelBucket(requestedBot, SHU)).toBe('waiting')
    expect(delegationPanelBucket(requestedBot, LIN)).toBe('waiting')
    expect(delegationPanelBucket(acceptedBot, SHU)).toBe('working')
    expect(delegationPanelBucket(acceptedBot, LIN)).toBe('working')

    const fused = fuseDelegationsWithBotItems([requestedBot, acceptedBot], [], SHU)
    expect(fused.buckets.waiting.map((d) => d.id)).toEqual([requestedBot.id])
    expect(fused.buckets.working.map((d) => d.id)).toEqual([acceptedBot.id])
    expect(fused.additionalWorking).toBe(1)
  })

  it('lets a discussion stand for the item about it, until that item asks its owner something', () => {
    const approval = { requiredAccountIds: [SHU, LIN], approved: [] }
    const speaks = (
      status: BotItem['status'],
      discussion: Parameters<typeof discussionView>[0] | null
    ): boolean => {
      const delegation = makeDelegation('07', {
        discussion: discussion && discussionView(discussion)
      })
      const item = { ...makeBotItemWithDelegation('item-7', delegation.id), status }
      return discussionSpeaksForItem(item, new Map([[delegation.id, delegation]]), SHU)
    }
    expect(speaks('working', {})).toBe(true)
    expect(speaks('done', { phase: 'closed' })).toBe(true)
    expect(speaks('needs_you', { phase: 'paused', pauseReason: 'owner' })).toBe(false)
    expect(speaks('needs_you', { phase: 'paused', pauseReason: 'approval', approval })).toBe(true)
    // A plain request keeps its bot's item, which holds that work.
    expect(speaks('working', null)).toBe(false)
  })
})
