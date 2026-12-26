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
import { GOAL_ANSWERS } from '../../../shared/bots/bot-goal-answers'
import { answerOnItem } from './goal-item-settlement'
import { goalResponseOfReply } from './goal-proposal-item'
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
  const event = (
    kind: string,
    data: Record<string, unknown>,
    actor: Record<string, unknown> = { kind: 'owner' }
  ) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the kind, actor and data are read.
    ({ kind, actor, data }) as never
  const said = (text: string, device?: string) =>
    event('commented', { text }, { kind: 'owner', ...(device ? { device } : {}) })
  const moved = event('status', { to: 'working', cause: 'answer' })
  const responseTo = (text: string) =>
    answerOnItem({ status: 'working' }, [said(text), moved])?.response ?? null

  it.each([
    ['No', null],
    ['No, leave the parser alone.', null],
    ['\u4e0d\u8981\uff0c\u5148\u522b\u52a8\u3002', null],
    ['later', null],
    ['', null],
    ['Sure', null],
    ['Yes, but only on staging', null],
    ['go ahead', null],
    ['Go ahead and drop it', null],
    ['Not now, maybe never', null],
    ['Go ahead', 'accept'],
    ['  Go ahead\n', 'accept'],
    ['Go ahead: fix it', 'accept'],
    [GOAL_ANSWERS.auto_draft_next, 'accept'],
    [`${GOAL_ANSWERS.auto_draft_next}: fix it`, 'accept'],
    ['Not now', 'not_now'],
    ['Less like this', 'less_like_this']
  ])('reads "%s" as %s', (text, response) => {
    expect(goalResponseOfReply(text)).toBe(response)
    expect(responseTo(text)).toBe(response)
  })

  it('is the last thing the owner said, and nothing while the item still asks', () => {
    expect(answerOnItem({ status: 'needs_you' }, [said('Go ahead')])).toBeNull()
    expect(answerOnItem({ status: 'working' }, [said('Why?'), moved, said('Go ahead')])).toEqual({
      response: 'accept',
      actor: { kind: 'owner', device: 'desktop' }
    })
    expect(
      answerOnItem({ status: 'working' }, [
        said('No, wait'),
        event('commented', { text: 'Go ahead' }, { kind: 'bot', botId: 'b', chatId: 'c' })
      ])
    ).toBeNull()
  })

  it('is read from what the owner did with the item, when they said nothing', () => {
    const status = (to: string, cause?: string) => event('status', { to, cause })
    const did = (to: string, cause?: string) =>
      answerOnItem({ status: 'working' }, [status(to, cause)])?.response ?? null
    expect(did('working')).toBe('accept')
    expect(did('done', 'accept')).toBe('accept')
    expect(did('canceled')).toBe('not_now')
    expect(did('working', 'dismissed')).toBe('not_now')
    expect(did('planned')).toBeNull()
    expect(did('waiting')).toBeNull()
    expect(answerOnItem({ status: 'done' }, [])).toBeNull()
  })

  it('keeps which device it came from', () => {
    expect(answerOnItem({ status: 'working' }, [said('Not now', 'device-1')])?.actor).toEqual({
      kind: 'owner',
      device: 'phone'
    })
    const dismissed = event('status', { to: 'canceled' }, { kind: 'owner', device: 'device-1' })
    expect(answerOnItem({ status: 'canceled' }, [dismissed])?.actor.device).toBe('phone')
  })
})
