// Orders and repeats no single example covers: whatever arrives, however often and by whichever
// route, one fact stays one finding and one story one proposal.
import { afterEach, expect, it } from 'vitest'
import type { GoalStore } from './goal-store'
import {
  findingInput,
  madeGoal,
  openGoalStore,
  proposalInput,
  WEDNESDAY
} from './goal-store.test-fixture'

const stores: GoalStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

/** A small seeded generator, so a failure names the seed that made it. */
function random(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1)

it.each(SEEDS)('keeps one finding per fact and audience (seed %i)', (seed) => {
  const next = random(seed)
  const store = openGoalStore()
  stores.push(store)
  const goals = [madeGoal(store), madeGoal(store, { title: 'Another' })]
  const facts = Array.from({ length: 12 }, (_, index) => {
    const goal = goals[next(2)]!
    const audience = next(4) === 0 ? ('group:g1' as const) : ('personal' as const)
    return findingInput(goal.id, {
      key: `fact ${index}`,
      audience,
      goalIds: audience === 'personal' ? [goal.id] : [],
      ...(next(2) === 0 ? { anchor: `story ${next(3)}` } : {})
    })
  })
  const seen = new Set<string>()
  for (let step = 0; step < 60; step += 1) {
    const batch = Array.from({ length: 1 + next(4) }, () => facts[next(facts.length)]!)
    const before = seen.size
    batch.forEach(({ key }) => seen.add(key))
    expect(store.recordFindings('bot-1', batch, WEDNESDAY + step)).toBe(seen.size - before)
  }
  const kept = store.listFindings('bot-1')
  expect(kept).toHaveLength(seen.size)
  const audiences = new Map<string, string>()
  for (const { clusterId, audience } of kept) {
    if (clusterId) {
      expect(audiences.get(clusterId) ?? audience).toBe(audience)
      audiences.set(clusterId, audience)
    }
  }
  const pending = store.pendingFindings('bot-1')
  expect(pending.every(({ audience }) => audience === 'personal')).toBe(true)
  const drafts = pending.flatMap((finding) =>
    goals.flatMap((goal) => {
      const outcome = store.draftProposal(
        'bot-1',
        proposalInput(goal.id, [finding.id], { title: `About ${finding.clusterId ?? finding.id}` }),
        {},
        WEDNESDAY
      )
      return outcome.ok ? [`${goal.id} ${finding.clusterId ?? finding.id}`] : []
    })
  )
  expect(drafts.length > 0).toBe(pending.length > 0)
  expect(store.listProposals('bot-1', { limit: 500 })).toHaveLength(new Set(drafts).size)
})
