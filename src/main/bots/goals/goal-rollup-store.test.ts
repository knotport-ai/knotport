// What a briefing may take, however much else is stored: nothing waits for good behind what it may not.
import { beforeEach, expect, it } from 'vitest'
import type { GoalStore } from './goal-store'
import {
  DAY,
  foundIn,
  madeGoal,
  openGoalStore,
  proposalInput,
  WEDNESDAY
} from './goal-store.test-fixture'

const MANY = 510
let store: GoalStore
beforeEach(() => {
  store = openGoalStore()
})

/** Many proposals in front of the owner that rank before the last one, which is as old as any. */
function manyBeforeOne(): string {
  const goal = madeGoal(store)
  const evidence = [foundIn(store, goal)]
  const ids = Array.from({ length: MANY + 1 }, (_, index) => {
    const input = proposalInput(goal.id, evidence, { title: `Look at part ${index}` })
    const outcome = store.draftProposal('bot-1', input, {}, WEDNESDAY)
    return outcome.ok ? outcome.proposal.id : ''
  })
  store['db'].prepare("UPDATE goal_proposals SET state = 'presented', rank = 5").run()
  const last = ids.at(-1)!
  store['db'].prepare('UPDATE goal_proposals SET rank = 1 WHERE id = ?').run(last)
  return last
}
const others = (last: string, set: string, ...values: (string | number)[]) =>
  store['db'].prepare(`UPDATE goal_proposals SET ${set} WHERE id <> ?`).run(...values, last)
const takes = () => {
  const { standing, woken } = store.rollupCandidates('chief', ['bot-1'], WEDNESDAY)
  return { standing: standing.map(({ id }) => id), woken: woken.map(({ id }) => id) }
}
const briefedBy = (superagentId: string): void => {
  store['db']
    .prepare(
      `INSERT INTO goal_rollups (id, bot_id, slot, session_id, card, alerts, created_at)
       VALUES ('r_1', ?, 'morning', NULL, '{}', 0, 0)`
    )
    .run(superagentId)
}

it('takes one that waits behind any number that were put off', () => {
  const last = manyBeforeOne()
  others(last, 'snoozed_until = ?', WEDNESDAY + DAY)
  expect(takes()).toEqual({ standing: [last], woken: [] })
})

it('takes one that waits behind any number it shows already, and one that wakes there', () => {
  const last = manyBeforeOne()
  briefedBy('chief')
  others(last, "rollup_id = 'r_1'")
  expect(takes()).toEqual({ standing: [last], woken: [] })
  store['db'].prepare("UPDATE goal_proposals SET rollup_id = 'r_1', snoozed_until = 1").run()
  others(last, 'snoozed_until = NULL')
  expect(takes()).toEqual({ standing: [], woken: [last] })
})

it('reads every one there is, as the items may say that none of the first may be taken', () => {
  const last = manyBeforeOne()
  briefedBy('gone')
  others(last, "rollup_id = 'r_1'")
  expect(takes().standing).toHaveLength(MANY + 1)
  expect(takes().standing.at(-1)).toBe(last)
})
