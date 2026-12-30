import { afterEach, beforeEach, expect, it } from 'vitest'
import { LOOK_AROUND_DEFAULTS } from '../../../shared/bots/bot-look-around'
import { EMPTY_BOT_LOOK, type BotLookState } from '../bot-look-around-state'
import { syncDefaultGoal } from './goal-look-around-migration'
import type { GoalStore } from './goal-store'
import { DAY, goalBot, openGoalStore, remoteOf, WEDNESDAY } from './goal-store.test-fixture'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'

let store: GoalStore
beforeEach(() => {
  store = openGoalStore()
})
afterEach(() => store.dispose())

const suggestion = (title: string, over: Record<string, unknown> = {}) => ({
  id: title,
  title,
  why: 'It waits.',
  ask: `${title}.`,
  status: 'open' as const,
  createdAt: WEDNESDAY - DAY,
  sessionId: 'run-1',
  ...over
})
const look: BotLookState = {
  ...EMPTY_BOT_LOOK,
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the migration reads only these fields of a suggestion.
  suggestions: [
    suggestion('Review the open pull request', { link: 'https://github.com/acme/api/pull/1' }),
    suggestion('Old one', { createdAt: WEDNESDAY - 10 * DAY }),
    suggestion('Already started', { status: 'started' })
  ] as never,
  dismissals: [{ title: 'Tidy the docs', at: WEDNESDAY - DAY }]
}
const bot = goalBot({
  lookAround: { ...LOOK_AROUND_DEFAULTS, focus: 'Release blockers', weekdaysOnly: false }
})

it('carries a Look around over once, with what was open and dismissed', async () => {
  const remote = remoteOf(store)
  expect(await syncDefaultGoal(remote, bot, look, WEDNESDAY)).toBe('made')
  expect(await syncDefaultGoal(remote, bot, look, WEDNESDAY)).toBe('kept')
  const [goal, ...others] = store.goals('bot-1')
  expect(others).toEqual([])
  expect(goal).toMatchObject({
    kind: 'default',
    intent: 'Release blockers',
    autonomy: 'observe',
    observeUntil: null,
    cadence: { weekdaysOnly: false }
  })
  expect(store.listProposals('bot-1')).toMatchObject([
    { title: 'Review the open pull request', state: 'queued' }
  ])
  expect(
    store.draftProposal(
      'bot-1',
      {
        goalId: goal!.id,
        title: 'Tidy the docs',
        why: 'They drifted.',
        ask: 'Tidy them.',
        actionKind: 'suggest',
        urgency: 'digest',
        evidence: []
      },
      { suggestion: { id: 'su-docs' } },
      WEDNESDAY
    )
  ).toEqual({ ok: false, refusal: GOAL_PROPOSAL_REFUSALS.declined })
})

it('follows a later change to the setting, from any client', async () => {
  const remote = remoteOf(store)
  await syncDefaultGoal(remote, bot, look, WEDNESDAY)
  const off = goalBot({ lookAround: { ...LOOK_AROUND_DEFAULTS, on: false, focus: '' } })
  expect(await syncDefaultGoal(remote, off, look, WEDNESDAY)).toBe('updated')
  expect(store.defaultGoal('bot-1')?.status).toBe('paused')
  expect(store.goals('bot-1')).toHaveLength(1)
})
