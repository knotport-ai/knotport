// When a goal may speak: its digest slots, its quiet hours, and whether a digest may alert. All on
// the host's wall clock.
import * as z from 'zod'
import {
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter
} from '../automations/scheduling/automation-schedule-occurrences'
import { startOfLocalDay } from '../automations/scheduling/automation-cron-occurrence'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { LOOK_AROUND_EVERY } from './bot-look-around'

export const GOAL_DIGEST_SLOTS = ['morning', 'afternoon'] as const
export type GoalDigestSlot = (typeof GOAL_DIGEST_SLOTS)[number]

const [MORNING_HOUR = 8, AFTERNOON_HOUR = 13] = LOOK_AROUND_EVERY['twice-daily']
export const GOAL_DIGEST_HOURS: Record<GoalDigestSlot, number> = {
  morning: MORNING_HOUR,
  afternoon: AFTERNOON_HOUR
}

const ClockTime = lazyZodSchema(() =>
  z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM on a 24-hour clock')
)

export const GoalCadenceSchema = lazyZodSchema(() =>
  z
    .object({
      digest: z.array(z.enum(GOAL_DIGEST_SLOTS)).max(2).default(['morning', 'afternoon']),
      /** Null: no quiet hours. */
      quiet: z
        .object({ from: ClockTime, to: ClockTime })
        .strict()
        .nullable()
        .default({ from: '22:00', to: '08:00' }),
      weekdaysOnly: z.boolean().default(true),
      /** An urgent proposal may reach the owner in quiet hours. */
      urgentDuringQuiet: z.boolean().default(false),
      /** A digest alerts once, for its top proposal. */
      digestAlert: z.boolean().default(true)
    })
    .strict()
)
export type GoalCadence = z.infer<typeof GoalCadenceSchema>

export const GOAL_CADENCE_DEFAULTS: GoalCadence = {
  digest: ['morning', 'afternoon'],
  quiet: { from: '22:00', to: '08:00' },
  weekdaysOnly: true,
  urgentDuringQuiet: false,
  digestAlert: true
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

/** Whether `at` falls in the quiet hours, which may run past midnight. */
export function inQuietHours(cadence: Pick<GoalCadence, 'quiet'>, at: number): boolean {
  if (!cadence.quiet) {
    return false
  }
  const from = minutesOf(cadence.quiet.from)
  const to = minutesOf(cadence.quiet.to)
  const date = new Date(at)
  const minute = date.getHours() * 60 + date.getMinutes()
  return from === to
    ? false
    : from < to
      ? minute >= from && minute < to
      : minute >= from || minute < to
}

/** The local day a time falls on, as `YYYY-MM-DD`. */
export function localDayKey(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

type DigestTimes = Pick<GoalCadence, 'digest' | 'weekdaysOnly'>

function digestSchedule(cadence: DigestTimes): string {
  const hours = GOAL_DIGEST_SLOTS.filter((slot) => cadence.digest.includes(slot)).map(
    (slot) => GOAL_DIGEST_HOURS[slot]
  )
  return `0 ${hours.join(',')} * * ${cadence.weekdaysOnly ? '1-5' : '*'}`
}

/** When the next digest of any of these cadences comes. */
export function goalDigestNextAt(cadences: readonly DigestTimes[], now: number): number | null {
  const next = cadences
    .filter((cadence) => cadence.digest.length > 0)
    .map((cadence) => nextAutomationOccurrenceAfter(digestSchedule(cadence), now, now))
  return next.length > 0 ? Math.min(...next) : null
}

export type GoalDigestDue = { slot: GoalDigestSlot; key: string; at: number }

/** The digest slot in force now: the latest one today at or before `now`. One the host slept through
 *  is caught up the same day, never on a later one. */
export function goalDigestDueAt(cadence: DigestTimes, now: number): GoalDigestDue | null {
  if (cadence.digest.length === 0) {
    return null
  }
  const today = startOfLocalDay(now)
  const at = latestAutomationOccurrenceAtOrBefore(digestSchedule(cadence), today, now)
  if (at === null || at < today) {
    return null
  }
  const slot = new Date(at).getHours() >= GOAL_DIGEST_HOURS.afternoon ? 'afternoon' : 'morning'
  return { slot, key: `${localDayKey(at)}:${slot}`, at }
}
