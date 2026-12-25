import { describe, expect, it } from 'vitest'
import { GOAL_CADENCE_DEFAULTS, goalDigestDueAt } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, GOAL_TIMES } from '../../../shared/bots/bot-goals'
import {
  admitGoalTriage,
  digestNeedsTriage,
  type GoalAdmissionReading,
  type GoalTriageAsk
} from './goal-triage-admission'
import { triageAskOf } from './goal-triage-runner'
import { matchesUrgentPredicate, reviewUrgentProposal } from './goal-urgent-gate'

const ready: GoalAdmissionReading = {
  fullWake: true,
  pressure: 'steady',
  batteryOnly: false,
  usageLimited: false,
  coolingDown: false,
  busy: false,
  runsToday: { total: 0, urgent: 0 },
  lastChance: false
}
const spent = {
  total: GOAL_LIMITS.triageRunsPerDay,
  urgent: GOAL_LIMITS.urgentTriageRunsPerDay
}
const battery = { pressure: 'pressure', batteryOnly: true } as const

describe('when a triage run may start', () => {
  it.each<[string, GoalTriageAsk, Partial<GoalAdmissionReading>, string]>([
    ['idle', 'delta', {}, 'admit'],
    ['idle', 'urgent', {}, 'admit'],
    ['asleep', 'delta', { fullWake: false }, 'asleep'],
    ['asleep', 'urgent', { fullWake: false }, 'asleep'],
    ['at a usage limit', 'urgent', { usageLimited: true }, 'usage_limit'],
    ['after failed runs', 'delta', { coolingDown: true }, 'cooling_down'],
    ['after failed runs', 'urgent', { coolingDown: true }, 'cooling_down'],
    ['in another turn', 'urgent', { busy: true }, 'busy'],
    ['with no reading', 'delta', { pressure: 'unknown' }, 'unknown'],
    ['critically loaded', 'urgent', { pressure: 'urgent' }, 'pressure'],
    ['loaded', 'delta', { pressure: 'pressure' }, 'pressure'],
    ['loaded', 'urgent', { pressure: 'pressure' }, 'admit'],
    ['on battery', 'delta', battery, 'battery'],
    ['on battery before a digest', 'delta', { ...battery, lastChance: true }, 'admit'],
    ['on battery', 'urgent', battery, 'admit'],
    ['out of runs', 'delta', { runsToday: spent }, 'budget'],
    ['out of urgent runs', 'urgent', { runsToday: spent }, 'budget'],
    ['out of ordinary runs only', 'urgent', { runsToday: { ...spent, urgent: 0 } }, 'admit']
  ])('%s, %s', (_state, ask, over, expected) => {
    const answer = admitGoalTriage(ask, { ...ready, ...over })
    expect(answer.admit ? 'admit' : answer.reason).toBe(expected)
  })

  it('hands urgent news to the digest once its own budget is spent', () => {
    expect(admitGoalTriage('urgent', { ...ready, runsToday: spent })).toEqual({
      admit: false,
      reason: 'budget',
      toDigest: true
    })
  })

  it('waits for enough to read, or for a digest', () => {
    const light = { weight: 1, urgentCandidate: false }
    expect(triageAskOf([], true)).toBeNull()
    expect(triageAskOf([light], false)).toBeNull()
    expect(triageAskOf([light], true)).toBe('delta')
    expect(triageAskOf([light, light, light], false)).toBe('delta')
    expect(triageAskOf([{ ...light, urgentCandidate: true }], false)).toBe('urgent')
  })
})

// Built from local clock parts, so they hold in any time zone.
const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 5, day, hour, minute).getTime()

describe('digest slots', () => {
  it('follow the morning and afternoon, and catch up the same day only', () => {
    expect(goalDigestDueAt(GOAL_CADENCE_DEFAULTS, at(10, 7, 59))).toBeNull()
    expect(goalDigestDueAt(GOAL_CADENCE_DEFAULTS, at(10, 8))?.key).toBe('2026-06-10:morning')
    expect(goalDigestDueAt(GOAL_CADENCE_DEFAULTS, at(10, 23))?.key).toBe('2026-06-10:afternoon')
    expect(goalDigestDueAt(GOAL_CADENCE_DEFAULTS, at(11, 1))).toBeNull()
  })

  it('skip weekends unless the goal runs every day', () => {
    const saturday = at(13, 9)
    expect(goalDigestDueAt(GOAL_CADENCE_DEFAULTS, saturday)).toBeNull()
    expect(goalDigestDueAt({ ...GOAL_CADENCE_DEFAULTS, weekdaysOnly: false }, saturday)?.slot).toBe(
      'morning'
    )
  })

  it('ask for a run shortly before, and until the due one went out', () => {
    const none = (): boolean => false
    expect(digestNeedsTriage(GOAL_CADENCE_DEFAULTS, at(10, 7), none)).toBe(false)
    expect(digestNeedsTriage(GOAL_CADENCE_DEFAULTS, at(10, 7, 20), none)).toBe(true)
    expect(digestNeedsTriage(GOAL_CADENCE_DEFAULTS, at(10, 9), none)).toBe(true)
    expect(digestNeedsTriage(GOAL_CADENCE_DEFAULTS, at(10, 9), () => true)).toBe(false)
  })
})

describe('the urgent gate', () => {
  const noon = at(10, 12)
  const goal = { cadence: GOAL_CADENCE_DEFAULTS, observeUntil: null, status: 'active' } as const
  const proposal = { urgency: 'urgent', expiresAt: noon + GOAL_TIMES.urgentFreshness } as const
  const candidate = [{ urgentCandidate: true }]
  const history = { presentedToday: 0, quieted: false }

  it('presents what a probe matched, a run judged urgent and the host allows', () => {
    expect(reviewUrgentProposal(goal, proposal, candidate, history, noon)).toEqual({
      verdict: 'present'
    })
  })

  it.each([
    [
      'the run alone calls it urgent',
      () => reviewUrgentProposal(goal, proposal, [{ urgentCandidate: false }], history, noon),
      'not_a_candidate'
    ],
    [
      'the goal is in its first week',
      () =>
        reviewUrgentProposal(
          { ...goal, observeUntil: noon + 1 },
          proposal,
          candidate,
          history,
          noon
        ),
      'calibrating'
    ],
    [
      'it is over four hours old',
      () => reviewUrgentProposal(goal, proposal, candidate, history, proposal.expiresAt),
      'stale'
    ],
    [
      'the last ones were passed on',
      () => reviewUrgentProposal(goal, proposal, candidate, { ...history, quieted: true }, noon),
      'passed_on'
    ],
    [
      'two already interrupted today',
      () =>
        reviewUrgentProposal(goal, proposal, candidate, { ...history, presentedToday: 2 }, noon),
      'daily_limit'
    ]
  ])('leaves it to the digest when %s', (_why, review, reason) => {
    expect(review()).toEqual({ verdict: 'digest', reason })
  })

  it('waits out quiet hours past midnight, unless the goal may speak in them', () => {
    const late = { urgency: 'urgent', expiresAt: null } as const
    for (const time of [at(10, 22), at(10, 23, 59), at(11, 0), at(11, 7, 59)]) {
      expect(reviewUrgentProposal(goal, late, candidate, history, time)).toEqual({
        verdict: 'wait'
      })
    }
    expect(reviewUrgentProposal(goal, late, candidate, history, at(11, 8)).verdict).toBe('present')
    const allowed = { ...goal, cadence: { ...GOAL_CADENCE_DEFAULTS, urgentDuringQuiet: true } }
    expect(reviewUrgentProposal(allowed, late, candidate, history, at(10, 23)).verdict).toBe(
      'present'
    )
  })

  it('matches typed fields exactly and never reads text', () => {
    const when = [{ event: 'ci_failed', where: { branch_is_default: true } }]
    const fact = (fields: Record<string, string | boolean>, event = 'ci_failed') =>
      matchesUrgentPredicate(when, { event, fields })
    expect(fact({ branch_is_default: true })).toBe(true)
    expect(fact({ branch_is_default: false })).toBe(false)
    expect(fact({ branch_is_default: 'true' })).toBe(false)
    expect(fact({ text: 'ci_failed branch_is_default true' }, 'message')).toBe(false)
  })
})
