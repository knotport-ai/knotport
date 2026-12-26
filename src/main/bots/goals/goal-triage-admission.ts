// Whether a bot may start a triage run now. Pure: every reading is handed in, so each row of the
// rules can be tested, and nothing a finding says can reach it.
import { goalDigestDueAt, type GoalCadence } from '../../../shared/bots/bot-goal-cadence'
import { startOfLocalDay } from '../../../shared/automations/scheduling/automation-cron-occurrence'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import type { GovernorState } from '../../../shared/orchestration/scheduler'
import type { GoalTriageRecord, GoalTriageRunCounts } from './goal-runs'

export type GoalTriageAsk = 'delta' | 'urgent'

export type GoalAdmissionReading = {
  fullWake: boolean
  pressure: GovernorState['pressureState']
  /** The only pressure is running on battery. */
  batteryOnly: boolean
  /** The bot's agent hit its usage limit and has not reset. */
  usageLimited: boolean
  /** Another turn or background run of this bot is going. */
  busy: boolean
  /** The last runs failed, and the next try is not due. */
  coolingDown: boolean
  runsToday: GoalTriageRunCounts
  /** A digest is due soon enough that waiting any longer would miss it. */
  lastChance: boolean
}

export type GoalAdmission =
  | { admit: true }
  /** `toDigest`: today's urgent budget is spent, so the news waits for a digest instead. */
  | { admit: false; reason: GoalDeferral; toDigest?: true }

export type GoalDeferral =
  | 'asleep'
  | 'pressure'
  | 'battery'
  | 'unknown'
  | 'usage_limit'
  | 'cooling_down'
  | 'busy'
  | 'budget'

export function admitGoalTriage(ask: GoalTriageAsk, at: GoalAdmissionReading): GoalAdmission {
  const defer = (reason: GoalDeferral): GoalAdmission => ({ admit: false, reason })
  if (!at.fullWake) {
    return defer('asleep')
  }
  if (at.usageLimited) {
    return defer('usage_limit')
  }
  if (at.coolingDown) {
    return defer('cooling_down')
  }
  if (at.busy) {
    return defer('busy')
  }
  if (at.pressure === 'unknown') {
    return defer('unknown')
  }
  if (at.pressure === 'urgent') {
    return defer('pressure')
  }
  if (ask === 'urgent') {
    return at.runsToday.urgent >= GOAL_LIMITS.urgentTriageRunsPerDay
      ? { admit: false, reason: 'budget', toDigest: true }
      : { admit: true }
  }
  if (at.runsToday.total >= GOAL_LIMITS.triageRunsPerDay) {
    return defer('budget')
  }
  if (at.pressure === 'pressure') {
    // On battery, everything found is read once, just before a digest needs it.
    return at.batteryOnly ? (at.lastChance ? { admit: true } : defer('battery')) : defer('pressure')
  }
  return { admit: true }
}

const MINUTE_MS = 60 * 1000
/** How long the next try waits after one failed run, two, and three or more in a row. */
export const TRIAGE_RETRY_MS = [5 * MINUTE_MS, 15 * MINUTE_MS, 60 * MINUTE_MS] as const

/** When a run may be tried again after the last ones failed; null when none did. */
export function goalTriageRetryAt(
  record: Pick<GoalTriageRecord, 'failures' | 'lastFailedAt'>
): number | null {
  const wait = TRIAGE_RETRY_MS[Math.min(record.failures, TRIAGE_RETRY_MS.length) - 1]
  return wait === undefined || record.lastFailedAt === null ? null : record.lastFailedAt + wait
}

/** How long before a digest its findings are read at the latest. */
export const DIGEST_TRIAGE_LEAD_MS = 45 * 60 * 1000

/** Whether `now` is just before the next digest, or one is due that has not gone out. */
export function digestNeedsTriage(
  cadence: Pick<GoalCadence, 'digest' | 'weekdaysOnly'>,
  now: number,
  delivered: (slotKey: string) => boolean
): boolean {
  const due = goalDigestDueAt(cadence, now)
  if (due && !delivered(due.key)) {
    return true
  }
  const next = goalDigestDueAt(cadence, now + DIGEST_TRIAGE_LEAD_MS)
  return next !== null && next.at > now && next.key !== due?.key
}

/** When the local day `now` falls on began: budgets are counted from there. */
export const goalBudgetDayStart = (now: number): number => startOfLocalDay(now)
