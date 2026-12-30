import { describe, expect, it } from 'vitest'
import { goalRollupSuperagent, goalRollupTarget, type GoalRollupBot } from './bot-goal-rollup'
import {
  GoalPlanCardSchema,
  GoalRollupCardSchema,
  goalPlanBody,
  goalRollupBody,
  goalRollupCounts,
  type GoalRollupCard
} from './bot-goal-rollup-cards'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG as SUPER } from './chief-of-staff-policy'

const bot = (id: string, over: Partial<GoalRollupBot> = {}): GoalRollupBot => ({
  id,
  paused: false,
  chatSessionId: `home-${id}`,
  ...over
})
const chief = bot('chief', { chiefOfStaff: SUPER })
const docs = bot('docs')

describe('where a bot’s proposals go', () => {
  it('is the one Superagent’s briefing, unless the bot is set to its own chat', () => {
    expect(goalRollupTarget(docs, [docs, chief])).toBe(chief)
    expect(goalRollupTarget(bot('docs', { goalRollup: 'superagent' }), [docs, chief])).toBe(chief)
    expect(goalRollupTarget(bot('docs', { goalRollup: 'direct' }), [docs, chief])).toBeNull()
  })

  it('is the Superagent’s own briefing for what it proposes itself, whatever it is set to', () => {
    expect(goalRollupTarget(chief, [docs, chief])).toBe(chief)
    expect(goalRollupTarget({ ...chief, goalRollup: 'direct' }, [docs, chief])).toBe(chief)
  })

  it.each([
    ['no Superagent', []],
    ['two', [chief, { ...chief, id: 'second' }]],
    ['one that is paused', [{ ...chief, paused: true }]],
    ['one with no Home Chat', [{ ...chief, chatSessionId: null }]],
    ['one that is off', [{ ...chief, chiefOfStaff: { ...SUPER, enabled: false } }]],
    [
      'one that may not read bots',
      [{ ...chief, chiefOfStaff: { ...SUPER, scopes: { ...SUPER.scopes, bots: false } } }]
    ]
  ])('is its own chat with %s', (_what, others) => {
    expect(goalRollupSuperagent([docs, ...others])).toBeNull()
    expect(goalRollupTarget(docs, [docs, ...others])).toBeNull()
  })

  it('never makes one coordinator report to another', () => {
    const paused = { ...chief, id: 'second', paused: true }
    expect(goalRollupTarget(paused, [docs, chief, paused])).toBeNull()
  })
})

const ref = (botId: string, id: string, title: string) => ({
  botId,
  botName: botId[0]!.toUpperCase() + botId.slice(1),
  id,
  title
})
const card: GoalRollupCard = {
  botId: 'chief',
  rollupId: 'r1',
  briefing: 'morning',
  rows: [{ ...ref('docs', 'p1', 'Update the guide'), also: [ref('api', 'p2', 'Fix the guide')] }],
  more: [ref('api', 'p3', 'Cache the config')],
  filtered: [{ ...ref('web', 'p4', 'Fix a typo'), reason: 'routine' }],
  waiting: 0,
  handled: [],
  handledCount: 0
}

describe('the cards on a client that cannot draw them', () => {
  it('say everything a briefing asks in one line', () => {
    expect(goalRollupCounts(card)).toEqual({ proposals: 4, bots: 3 })
    expect(goalRollupBody(card).text).toBe(
      'Morning briefing: 4 from 3 bots. Update the guide (Docs) + Fix the guide (Api) · Cache the config (Api) · 1 filtered'
    )
    expect(goalRollupBody({ ...card, briefing: 'urgent' }).text).toBe(
      'From Docs, sooner than the briefing: Update the guide'
    )
  })

  it('say what a plan would do, and that nothing is done yet', () => {
    expect(
      goalPlanBody({
        botId: 'chief',
        planId: 'pl1',
        actions: [
          { ...card.rows[0]!, action: 'accept' },
          { ...ref('web', 'p4', 'Fix a typo'), action: 'not_now' }
        ]
      }).text
    ).toBe(
      'Waiting for you to confirm. Go ahead: Update the guide (Docs) + Fix the guide (Api) · Not now: Fix a typo (Web)'
    )
  })
})

describe('a card from a newer host', () => {
  it('still reads when it gives a reason this one has no words for', () => {
    const newer = { ...card, filtered: [{ ...card.filtered[0], reason: 'tomorrow' }], extra: 1 }
    expect(GoalRollupCardSchema.parse(newer).filtered[0]!.reason).toBe('routine')
  })

  it('is no plan when it holds an answer only the owner gives', () => {
    const action = { ...ref('docs', 'p1', 'Update the guide'), action: 'less_like_this' }
    expect(
      GoalPlanCardSchema.safeParse({ botId: 'chief', planId: 'pl1', actions: [action] }).success
    ).toBe(false)
  })
})
