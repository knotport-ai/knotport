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
  const dropped: string[] = []
  const note = vi.fn(async (_bot: unknown, _card: unknown, _id: string) => true)
  const alert = vi.fn(async () => undefined)
  const remote = remoteOf(store)
  return {
    carried,
    dropped,
    note,
    alert,
    presenter: new GoalPresenter({
      store: () => remote,
      carry: async (_bot, proposal) => {
        await carry(proposal.id)
        carried.push(proposal.itemUid ?? '')
      },
      drop: async (proposal) => {
        dropped.push(proposal.itemUid ?? '')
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
    expect(store.digestBegun('bot-1', '2026-06-10:morning')).toBe(false)
    expect([shown.carried, shown.note.mock.calls, shown.alert.mock.calls]).toEqual([[], [], []])
  })

  it('still brings a goal made later in a slot that had nothing to say', async () => {
    const older = madeGoal(store, { title: 'Older' }, WEDNESDAY - DAY)
    const shown = presenter()
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    const newer = madeGoal(store, { title: 'Newer' }, WEDNESDAY + 1)
    now = WEDNESDAY + 60 * 60 * 1000
    propose(newer, 'Its first proposal')
    propose(older, 'Waits for the afternoon')
    expect(await shown.presenter.digest(goalBot())).toBe(1)
    expect(shown.note.mock.calls[0]?.[1]).toMatchObject({
      goalDigest: { proposals: [{ title: 'Its first proposal' }] }
    })
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    now = WEDNESDAY + 4 * 60 * 60 * 1000
    expect(await shown.presenter.digest(goalBot())).toBe(1)
  })

  it('stays open for findings no run could read yet', async () => {
    const goal = madeGoal(store, {}, WEDNESDAY - DAY)
    foundIn(store, goal, { key: 'overnight' }, WEDNESDAY - DAY / 2)
    const shown = presenter()
    expect(await shown.presenter.digest(goalBot())).toBe(0)
    now = WEDNESDAY + 5 * 60 * 1000
    propose(goal, 'Read a little later')
    expect(await shown.presenter.digest(goalBot())).toBe(1)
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

describe('a restart before the card and the alert', () => {
  /** Everything stored as presented, and then the app quit. */
  async function cutShort(goal: Goal, title: string, urgent = false) {
    const id = propose(goal, title, 1, urgent)
    const cut = presenter()
    cut.note.mockRejectedValueOnce(new Error('quit'))
    const work = urgent ? cut.presenter.urgent(goalBot()) : cut.presenter.digest(goalBot())
    await expect(work).rejects.toThrow('quit')
    expect(cut.alert).not.toHaveBeenCalled()
    expect(store.proposal(id)?.state).toBe('presented')
    return { id, cardId: cut.note.mock.calls[0]?.[2] }
  }

  it('brings a digest’s card and alert once, under the id they had', async () => {
    const { id, cardId } = await cutShort(madeGoal(store), 'First')
    const next = presenter()
    await next.presenter.recover(goalBot())
    await next.presenter.recover(goalBot())
    expect(await next.presenter.digest(goalBot())).toBe(0)
    expect(next.note).toHaveBeenCalledExactlyOnceWith(
      goalBot(),
      expect.objectContaining({
        goalDigest: expect.objectContaining({ proposals: [{ id, title: 'First' }] })
      }),
      cardId
    )
    expect(next.alert).toHaveBeenCalledExactlyOnceWith(goalBot(), expect.objectContaining({ id }))
  })

  it('brings an urgent one’s too', async () => {
    const { id } = await cutShort(madeGoal(store), 'Now', true)
    const next = presenter()
    await next.presenter.recover(goalBot())
    expect(next.note.mock.calls[0]?.[1]).toMatchObject({ goalUrgent: { proposal: { id } } })
    expect(next.alert).toHaveBeenCalledOnce()
  })

  it('alerts for none that was not to, nor in quiet hours, nor once it was answered', async () => {
    await cutShort(madeGoal(store, { calibrates: true }), 'Quiet one')
    const quiet = presenter()
    await quiet.presenter.recover(goalBot())
    expect([quiet.note.mock.calls.length, quiet.alert.mock.calls.length]).toEqual([1, 0])

    now = WEDNESDAY + 4 * 60 * 60 * 1000
    await cutShort(madeGoal(store, { title: 'Second' }), 'At night')
    now = new Date(2026, 5, 10, 23, 0).getTime()
    const night = presenter()
    await night.presenter.recover(goalBot())
    expect([night.note.mock.calls.length, night.alert.mock.calls.length]).toEqual([1, 0])

    now = WEDNESDAY + DAY
    const { id } = await cutShort(madeGoal(store, { title: 'Third' }), 'Answered')
    store.respond('bot-1', id, 'not_now', { kind: 'owner', device: 'desktop' }, false, now)
    const after = presenter()
    await after.presenter.recover(goalBot())
    expect([after.note.mock.calls.length, after.alert.mock.calls.length]).toEqual([0, 0])
    expect(store.unsentDigests('bot-1')).toEqual([])
  })

  it('frees a slot it only claimed', async () => {
    propose(madeGoal(store), 'Still to come')
    store.claimDigest('bot-1', '2026-06-10:morning', now)
    const next = presenter()
    await next.presenter.recover(goalBot())
    expect(next.note).not.toHaveBeenCalled()
    expect(await next.presenter.digest(goalBot())).toBe(1)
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
