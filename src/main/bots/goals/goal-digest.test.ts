import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GOAL_CADENCE_DEFAULTS } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, type Goal } from '../../../shared/bots/bot-goals'
import { GoalPresenter } from './goal-digest'
import type { GoalStore } from './goal-store'
import {
  DAY,
  foundIn,
  goalBot,
  goalInput,
  madeGoal,
  openGoalStore,
  proposalInput,
  remoteOf,
  WEDNESDAY
} from './goal-store.test-fixture'

let store: GoalStore
let now = WEDNESDAY
beforeEach(() => {
  now = WEDNESDAY
  store = openGoalStore()
})
afterEach(() => store.dispose())

function presenter(carry: (id: string) => Promise<void> = async () => undefined) {
  const carried: string[] = []
  const note = vi.fn()
  const alert = vi.fn(async () => undefined)
  const remote = remoteOf(store)
  return {
    carried,
    note,
    alert,
    presenter: new GoalPresenter({
      store: () => remote,
      carry: async (_bot, proposal) => {
        await carry(proposal.id)
        carried.push(proposal.itemUid ?? '')
      },
      note,
      alert,
      now: () => now
    })
  }
}

/** What is stored to alert, which a phone reads instead of being told. */
const alerting = (): string[] =>
  store.listProposals('bot-1').flatMap(({ alerts, title }) => (alerts ? [title] : []))

function propose(goal: Goal, title: string, weight = 1, urgent = false): string {
  const evidence = [foundIn(store, goal, { key: title, weight, urgentCandidate: urgent }, now)]
  const outcome = store.draftProposal(
    'bot-1',
    proposalInput(goal.id, evidence, { title, urgency: urgent ? 'urgent' : 'digest' }),
    {},
    now
  )
  if (!outcome.ok) {
    throw new Error(outcome.refusal)
  }
  return outcome.proposal.id
}

describe('a digest', () => {
  it('brings the best few once per slot, with one alert', async () => {
    const goal = madeGoal(store)
    for (let index = 1; index <= GOAL_LIMITS.digestProposals + 2; index += 1) {
      propose(goal, `Number ${index}`, index)
    }
    const shown = presenter()
    expect(await shown.presenter.digest(goalBot())).toBe(GOAL_LIMITS.digestProposals)
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    expect(new Set(shown.carried).size).toBe(GOAL_LIMITS.digestProposals)
    expect(shown.note).toHaveBeenCalledOnce()
    expect(shown.note.mock.calls[0]?.[1]).toMatchObject({
      text: 'From your goals: Number 5 · Number 4 · Number 3',
      goalDigest: {
        proposals: [{ title: 'Number 5' }, { title: 'Number 4' }, { title: 'Number 3' }]
      }
    })
    // The alert opens its item, so it goes out with the one it was given.
    expect(shown.alert).toHaveBeenCalledExactlyOnceWith(
      goalBot(),
      expect.objectContaining({ title: 'Number 5', itemUid: shown.carried[0] })
    )
    expect(alerting()).toEqual(['Number 5'])
    now = WEDNESDAY + 4 * 60 * 60 * 1000
    expect(await shown.presenter.digest(goalBot())).toBe(2)
  })

  it('says nothing and makes no item when nothing is worth it', async () => {
    const goal = madeGoal(store)
    foundIn(store, goal)
    const shown = presenter()
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    propose(goal, 'Too late for this one')
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    expect([shown.carried, shown.note.mock.calls, shown.alert.mock.calls]).toEqual([[], [], []])
  })

  it('does not alert for a goal in its first week, or one told not to', async () => {
    propose(madeGoal(store, { calibrates: true }), 'New goal')
    const { draft } = goalInput()
    propose(
      madeGoal(store, {
        draft: { ...draft, cadence: { ...GOAL_CADENCE_DEFAULTS, digestAlert: false } }
      }),
      'Quiet goal'
    )
    const shown = presenter()
    expect(await shown.presenter.digest(goalBot())).toBe(2)
    expect(shown.alert).not.toHaveBeenCalled()
    expect(alerting()).toEqual([])
  })

  it('finishes the same items after a restart cut it short', async () => {
    const goal = madeGoal(store)
    propose(goal, 'First', 2)
    propose(goal, 'Second', 1)
    const cut = presenter(async () => {
      throw new Error('quit')
    })
    await expect(cut.presenter.digest(goalBot())).rejects.toThrow('quit')
    const reserved = store.listProposals('bot-1').map(({ itemUid }) => itemUid)
    expect(reserved.every(Boolean)).toBe(true)
    const next = presenter()
    await next.presenter.recover(goalBot())
    await next.presenter.recover(goalBot())
    expect(await next.presenter.digest(goalBot())).toBe(0)
    expect(next.carried).toEqual(reserved)
    expect(store.listProposals('bot-1').every(({ state }) => state === 'presented')).toBe(true)
  })
})

describe('an urgent proposal', () => {
  it('waits out the quiet hours, and is brought once they end', async () => {
    const goal = madeGoal(store)
    now = new Date(2026, 5, 10, 23, 0).getTime()
    propose(goal, 'At night', 1, true)
    const shown = presenter()
    expect([
      await shown.presenter.urgent(goalBot()),
      await shown.presenter.digest(goalBot())
    ]).toEqual([0, 0])
    expect([shown.note.mock.calls, alerting()]).toEqual([[], []])
    now = new Date(2026, 5, 11, 2, 30).getTime()
    expect(await shown.presenter.urgent(goalBot())).toBe(0)
    now = new Date(2026, 5, 11, 8, 30).getTime()
    store.expireProposals(now)
    expect(await shown.presenter.digest(goalBot())).toBe(1)
    expect(alerting()).toEqual(['At night'])
  })

  it('is presented by itself, twice a day at most', async () => {
    const goal = madeGoal(store)
    for (const title of ['One', 'Two', 'Three']) {
      propose(goal, title, 1, true)
    }
    const shown = presenter()
    expect(await shown.presenter.urgent(goalBot())).toBe(2)
    expect(shown.alert).toHaveBeenCalledTimes(2)
    expect(alerting()).toHaveLength(2)
    expect(shown.note.mock.calls[0]?.[1]).toMatchObject({ goalUrgent: { botId: 'bot-1' } })
    expect(store.listProposals('bot-1', { states: ['queued'] })).toHaveLength(1)
  })

  it('waits for a digest after two in a row were passed on', async () => {
    const goal = madeGoal(store)
    const shown = presenter()
    for (const title of ['One', 'Two']) {
      const id = propose(goal, title, 1, true)
      await shown.presenter.urgent(goalBot())
      store.respond('bot-1', id, 'not_now', { kind: 'owner', device: 'desktop' }, false, now)
    }
    now += DAY
    propose(goal, 'Three', 1, true)
    expect(await shown.presenter.urgent(goalBot())).toBe(0)
    expect(store.listProposals('bot-1', { states: ['queued'] })).toMatchObject([
      { title: 'Three', urgency: 'digest' }
    ])
  })
})
