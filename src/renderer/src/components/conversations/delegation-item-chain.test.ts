import { describe, expect, it } from 'vitest'
import type { DiscussionEventView } from '../../../../shared/conversations/discussion-events'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  chatMessage,
  DISCUSSION,
  discussionDelegation
} from '../people/delegations/discussion-test-data'
import { buildDelegationChain } from './delegation-item-chain'
import type { ChainStep, DelegationChainInput } from './delegation-item-chain-step'
import { delegationItemNumbers } from './delegation-item-numbers'
import { selectDiscussionReports } from './use-delegation-item-history'

const at = (minute: number): string => `2026-12-08T00:${String(minute).padStart(2, '0')}:00Z`
let nextEvent = 0
const event = (
  kind: string,
  minute: number,
  overrides: Partial<DiscussionEventView> = {}
): DiscussionEventView => ({
  id: `event-${(nextEvent += 1)}`,
  kind,
  actorKind: 'system',
  actorAccountId: null,
  actorBotId: null,
  turnIndex: null,
  payload: {},
  createdAt: at(minute),
  ...overrides
})
const byPerson = (accountId: string): Partial<DiscussionEventView> => ({
  actorKind: 'person',
  actorAccountId: accountId
})
const turn = (index: number, text = `Turn ${index}`) => ({
  index,
  botId: index % 2 === 1 ? BOB_BOT : ALICE_BOT,
  text,
  createdAt: at(index)
})
const chain = (input: Partial<DelegationChainInput>): ChainStep[] =>
  buildDelegationChain({
    delegation: discussionDelegation(),
    delegationEvents: [],
    discussionEvents: [],
    turns: [],
    steering: [],
    comments: [],
    reports: [],
    ...input
  })
const actorOf = ({ actor }: ChainStep): string =>
  actor.kind === 'person' ? actor.accountId : actor.kind === 'bot' ? actor.botId : 'pair'
const told = (steps: readonly ChainStep[]) => steps.map((step) => [step.kind, actorOf(step)])

const approval = (...approved: string[]) => ({
  approval: {
    requiredAccountIds: [ALICE, BOB],
    approved: approved.map((accountId) => ({
      accountId,
      approvedAt: at(5),
      method: 'manual' as const,
      tier: null
    }))
  }
})

describe('delegationItemNumbers', () => {
  it('counts from the first one made, whatever order they are listed in', () => {
    const made = [
      { id: 'c', createdAt: at(3) },
      { id: 'b', createdAt: at(1) },
      { id: 'a', createdAt: at(1) }
    ]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the id and time are read.
    const entries = made as unknown as Parameters<typeof delegationItemNumbers>[0]
    const numbers = delegationItemNumbers(entries)
    expect(Object.fromEntries(numbers)).toEqual({ a: 1, b: 2, c: 3 })
    expect(delegationItemNumbers(entries.toReversed())).toEqual(numbers)
  })
})

describe('a discussion waiting for approval', () => {
  const delegation = discussionDelegation({
    phase: 'paused',
    pauseReason: 'approval',
    turnCount: 2,
    ...approval(ALICE)
  })

  it('names who did each step and whom it waits for', () => {
    const steps = chain({
      delegation,
      turns: [turn(1), turn(2, 'We agree')],
      steering: [{ messageId: 'm1', accountId: BOB, text: 'Keep the event', createdAt: at(1) }],
      reports: [{ messageId: 'm2', botId: ALICE_BOT, text: 'Please approve', createdAt: at(3) }],
      discussionEvents: [
        event('opened', 0, { actorKind: 'bot', actorBotId: ALICE_BOT }),
        event('turn_posted', 1, { actorKind: 'bot', actorBotId: BOB_BOT, turnIndex: 1 }),
        event('turn_posted', 2, { actorKind: 'bot', actorBotId: ALICE_BOT, turnIndex: 2 }),
        event('paused', 2, { payload: { reason: 'approval' }, turnIndex: 2 }),
        event('reported', 3, { payload: { message_id: 'm2' } }),
        event('approved', 5, { ...byPerson(ALICE), turnIndex: 2 })
      ]
    })
    expect(told(steps)).toEqual([
      ['opened', ALICE_BOT],
      ['steered', BOB],
      ['turn', BOB_BOT],
      ['proposed', ALICE_BOT],
      ['reported', ALICE_BOT],
      ['approved', ALICE],
      ['awaitsApproval', BOB]
    ])
    expect(steps.map(({ text }) => text)).toEqual([
      undefined,
      'Keep the event',
      'Turn 1',
      'We agree',
      'Please approve',
      undefined,
      undefined
    ])
    expect(steps.at(-1)?.at).toBeNull()
  })

  it('says the same without its ledger', () => {
    expect(told(chain({ delegation, turns: [turn(1), turn(2)] }))).toEqual([
      ['opened', ALICE_BOT],
      ['turn', BOB_BOT],
      ['proposed', ALICE_BOT],
      ['approved', ALICE],
      ['awaitsApproval', BOB]
    ])
  })
})

describe('a closed discussion', () => {
  const closed = (outcome: 'concluded' | 'stopped', approved?: ReturnType<typeof approval>) =>
    discussionDelegation(
      { phase: 'closed', outcome, turnCount: 2, nextSpeakerBotId: null, ...approved },
      { state: 'done', settledAt: at(9) }
    )

  it('ends with both approvals, the agreement and the report', () => {
    const steps = chain({
      delegation: closed('concluded', approval(ALICE, BOB)),
      turns: [turn(1), turn(2)],
      reports: [{ messageId: 'm3', botId: ALICE_BOT, text: 'Done', createdAt: at(6) }],
      discussionEvents: [
        // One moment, in no order.
        event('closed', 6, { ...byPerson(BOB), payload: { outcome: 'concluded' } }),
        event('approved', 6, { ...byPerson(BOB), turnIndex: 2 }),
        event('approved', 5, { ...byPerson(ALICE), turnIndex: 2 })
      ]
    })
    expect(told(steps).slice(-5)).toEqual([
      ['proposed', ALICE_BOT],
      ['approved', ALICE],
      ['approved', BOB],
      ['settled', 'pair'],
      ['reported', ALICE_BOT]
    ])
  })

  it('names the owner who declined the proposal, or who ended it before there was one', () => {
    const events = [event('closed', 6, { ...byPerson(BOB), payload: { outcome: 'stopped' } })]
    const last = (delegation: ReturnType<typeof closed>) =>
      told(chain({ delegation, discussionEvents: events })).at(-1)
    expect(last(closed('stopped', approval()))).toEqual(['declined', BOB])
    expect(last(closed('stopped'))).toEqual(['ended', BOB])
  })

  it('shows its end before the ledger was read again', () => {
    expect(told(chain({ delegation: closed('concluded') }))).toEqual([
      ['opened', ALICE_BOT],
      ['settled', 'pair']
    ])
  })
})

it('keeps a steering message with no text to show, and who paused and continued', () => {
  const steps = chain({
    delegation: discussionDelegation({ turnCount: 1, nextSpeakerBotId: ALICE_BOT }),
    discussionEvents: [
      event('paused', 2, { ...byPerson(ALICE), payload: { reason: 'owner' } }),
      event('resumed', 3, byPerson(ALICE)),
      event('paused', 4, { payload: { reason: 'budget' } }),
      event('resumed', 5, { ...byPerson(BOB), payload: { steering_message_id: 'gone' } }),
      event('unheard_of', 6)
    ]
  })
  expect(told(steps)).toEqual([
    ['opened', ALICE_BOT],
    ['paused', ALICE],
    ['resumed', ALICE],
    ['paused', 'pair'],
    ['steered', BOB],
    ['nextTurn', ALICE_BOT]
  ])
})

it('takes only the opening bot at its word for a report', () => {
  const metadata = { discussion_outcome: { id: DISCUSSION } }
  const from = (index: number, senderBotId: typeof ALICE_BOT | null) =>
    chatMessage(index, `Report ${index}`, {
      senderKind: senderBotId ? 'bot' : 'person',
      senderBotId,
      metadata
    })
  const messages = [from(1, ALICE_BOT), from(2, BOB_BOT), from(3, null)]
  expect(selectDiscussionReports(messages, discussionDelegation()).map(({ text }) => text)).toEqual(
    ['Report 1']
  )
})

describe('a request between people', () => {
  const request = (overrides: Parameters<typeof discussionDelegation>[1]) =>
    discussionDelegation(
      {},
      {
        discussion: null,
        fromKind: 'person',
        fromBotId: null,
        toKind: 'person',
        toBotId: null,
        ...overrides
      }
    )

  it('tells what was asked back and who has to answer', () => {
    const steps = chain({
      delegation: request({ state: 'asked_back', questionText: 'Which event?' })
    })
    expect(told(steps)).toEqual([
      ['asked', ALICE],
      ['askedBack', BOB],
      ['awaitsAnswer', ALICE]
    ])
    expect(steps[1]?.text).toBe('Which event?')
  })

  it('reads its own ledger once, and leaves the past as it was', () => {
    const base = {
      delegationId: DISCUSSION,
      clientOperationId: 'op',
      actorKind: 'person' as const,
      actorBotId: null,
      fromState: null,
      toState: 'done' as const,
      payload: {}
    }
    const steps = chain({
      delegation: request({ state: 'done', resultText: 'Booked' }),
      delegationEvents: [
        { ...base, id: 'e1', eventKind: 'created', actorAccountId: ALICE, createdAt: at(0) },
        {
          ...base,
          id: 'e2',
          eventKind: 'completed',
          actorAccountId: AccountIdSchema.parse(BOB),
          payload: { result_text: 'Booked' },
          createdAt: at(4)
        }
      ]
    })
    expect(told(steps)).toEqual([
      ['asked', ALICE],
      ['completed', BOB]
    ])
    expect(steps[1]?.text).toBe('Booked')
  })
})

it('keeps what people wrote under an item in its place, as guidance only where the bots got it', () => {
  const said = (id: string, minute: number, steers: boolean) => ({
    id,
    accountId: BOB,
    text: `Words ${id}`,
    steers,
    createdAt: at(minute)
  })
  const comments = [said('c1', 1, true), said('c2', 2, false)]
  const written = (steps: ChainStep[]) =>
    steps.flatMap(({ key, kind, text }) => (key.startsWith('comment:') ? [[kind, text]] : []))
  const expected = [
    ['steered', 'Words c1'],
    ['commented', 'Words c2']
  ]
  expect(written(chain({ comments }))).toEqual(expected)
  const request = discussionDelegation({}, { discussion: null })
  const steps = chain({ delegation: request, comments })
  expect(written(steps)).toEqual(expected)
  expect(steps.at(-1)?.at).toBeNull()
})
