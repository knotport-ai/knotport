// Events pushed for goals, and what the owner's answers teach.
import { describe, expect, it } from 'vitest'
import { CONNECTOR_CLIENT_LIMITS } from '../../../shared/connectors/connector-cloud-contract'
import { GOAL_TIMES } from '../../../shared/bots/bot-goals'
import {
  buildGoalTriggers,
  goalFindingsOfDelivery,
  type OwnedGoalProbe
} from './goal-connector-triggers'
import { goalPreferenceTexts, settledFeedbackIds } from './goal-feedback-memory'
import { responseOnItem } from './goal-item-settlement'
import { WEDNESDAY } from './goal-store.test-fixture'

const probe = (over: Partial<OwnedGoalProbe> = {}): OwnedGoalProbe => ({
  id: 'b1',
  goalId: 'g1',
  botId: 'bot-1',
  adapter: 'connector_event',
  target: { source: 'github', events: ['ci_failed'], in: ['acme/api'] },
  watermark: String(WEDNESDAY),
  watermarkAt: WEDNESDAY,
  polledAt: WEDNESDAY,
  urgentWhen: [{ event: 'ci_failed' }],
  failures: 0,
  backoffUntil: null,
  ...over
})
const bots = [{ id: 'bot-1' }, { id: 'bot-2', paused: true }]

describe('pushed events', () => {
  it('listen once for goals that want the same thing, and not for a paused bot', () => {
    const triggers = buildGoalTriggers(
      [probe(), probe({ id: 'b2', goalId: 'g2' }), probe({ id: 'b3', botId: 'bot-2' })],
      bots,
      0
    )
    expect(triggers).toHaveLength(1)
    expect(triggers[0]).toMatchObject({ automationId: 'bot-goal:bot-1', event: 'ci_failed' })
  })

  it('take only the places the owner’s automations leave', () => {
    const many = Array.from({ length: 5 }, (_, index) =>
      probe({
        id: `b${index}`,
        target: { source: 'github', events: ['ci_failed'], in: [`acme/r${index}`] }
      })
    )
    const max = CONNECTOR_CLIENT_LIMITS.maxHelloTriggers
    expect(buildGoalTriggers(many, bots, max - 2)).toHaveLength(2)
    expect(buildGoalTriggers(many, bots, max + 1)).toEqual([])
  })

  const deliver = (occurredAt: number, probes = [probe(), probe({ id: 'b2', goalId: 'g2' })]) => {
    const [trigger] = buildGoalTriggers(probes, bots, 0)
    return goalFindingsOfDelivery(probes, {
      automationId: trigger!.automationId,
      triggerId: trigger!.id,
      botId: 'bot-1',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fact is built from these fields only.
      event: { key: 'e1', place: 'acme/api', subject: 'acme/api#1', occurredAt } as never
    })
  }

  it('become one finding per goal that listens', () => {
    expect(deliver(WEDNESDAY + 1)).toMatchObject([
      { key: 'e1', goalIds: ['g1'], urgentCandidate: true },
      { key: 'e1', goalIds: ['g2'] }
    ])
  })

  it('from before the goal bring nothing in', () => {
    expect(deliver(WEDNESDAY - 1)).toBeNull()
  })
})

describe('what answers teach', () => {
  const said = (id: number, kind: 'not_now' | 'less_like_this' | 'accepted', at = WEDNESDAY) => ({
    id,
    goalId: 'g1',
    kind,
    title: `Title ${id}`,
    at
  })

  it('takes two "not now" for a preference and one "less like this"', () => {
    expect(goalPreferenceTexts([said(1, 'not_now')])).toEqual([])
    expect(goalPreferenceTexts([said(1, 'not_now'), said(2, 'not_now')])).toHaveLength(1)
    expect(goalPreferenceTexts([said(1, 'less_like_this')])[0]?.text).toContain('fewer')
  })

  it('keeps a lone recent "not now" until another gives it a meaning', () => {
    expect(settledFeedbackIds([said(1, 'not_now'), said(2, 'accepted')], WEDNESDAY)).toEqual([2])
    expect(settledFeedbackIds([said(1, 'not_now'), said(2, 'not_now')], WEDNESDAY)).toEqual([1, 2])
    expect(settledFeedbackIds([said(1, 'not_now')], WEDNESDAY + GOAL_TIMES.notNow + 1)).toEqual([1])
  })
})

describe('an answer given on the item', () => {
  const owner = { kind: 'owner' } as const
  it('is read from the words, or from closing it', () => {
    const event = (kind: string, data: Record<string, unknown>) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the kind, actor and data are read.
      ({ kind, actor: owner, data }) as never
    const moved = event('status', { to: 'working' })
    expect(responseOnItem({ status: 'needs_you' }, [event('commented', { text: 'x' })])).toBeNull()
    expect(
      responseOnItem({ status: 'working' }, [event('commented', { text: 'Not now' }), moved])
    ).toBe('not_now')
    expect(responseOnItem({ status: 'working' }, [event('commented', { text: 'Sure' })])).toBe(
      'accept'
    )
    expect(responseOnItem({ status: 'canceled' }, [event('status', { to: 'canceled' })])).toBe(
      'not_now'
    )
    expect(responseOnItem({ status: 'done' }, [])).toBeNull()
  })
})
