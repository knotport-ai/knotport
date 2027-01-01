// Quiet hours written on a goal, beside what was learned. Hours the owner set stand as they are; the
// ones every goal starts with give way to the night they really keep.
import { GOAL_CADENCE_DEFAULTS, type GoalCadence } from '../bots/bot-goal-cadence'
import { DEADLINE_LEAD_MS, type QuietHours } from './attention-router'
import type { AttentionSettings } from './attention-settings'
import { learnedSleepAt } from './rhythm-model'
import { isColdStart, type RhythmProfile } from './rhythm-profile'
import {
  computerTimeZone,
  DAY_MINUTES,
  instantOf,
  localDayOf,
  localMinutes,
  zoneOffsetMinutes
} from './zoned-clock'

export type LearnedQuiet = {
  profile: RhythmProfile | null
  timeZone: string
  settings: Pick<AttentionSettings, 'holding' | 'letThrough'>
  /** False: at this computer now. Undefined: it can't be told. */
  desktopAway: boolean | undefined
}

/** What a goal would tell its owner of: a question of its own bot's, or a line of a briefing. */
export type GoalNews = {
  as: 'questions' | 'briefings'
  /** When it stops being news. */
  deadlineAt?: number | null
}

type GoalQuiet = (cadence: Pick<GoalCadence, 'quiet'>, at: number, news: GoalNews) => boolean

export type GoalHours = {
  /** Whether a goal begins nothing at `at`. */
  quiet: GoalQuiet
  /** Whether what it already began comes without its alert. Only its own hours do that. For a night that
   *  was learned the alert is sent on: it waits on disk like all others, and goes out in time. */
  silent: GoalQuiet
  /** By when its owner should be told of what stops being news at `deadlineAt`. That is only how long an
   *  alert may wait: what it is told of still runs out when it does. */
  tellBy: (
    cadence: Pick<GoalCadence, 'quiet'>,
    at: number,
    deadlineAt: number,
    as: GoalNews['as']
  ) => number
}

const inOwnHours = (quiet: QuietHours | null, at: number, timeZone: string): boolean =>
  quiet !== null && quietSpan(quiet, at, timeZone) !== null

/** A goal that goes by its own hours alone. */
export const OWN_GOAL_HOURS: GoalHours = {
  quiet: ({ quiet }, at) => inOwnHours(quiet, at, computerTimeZone()),
  silent: ({ quiet }, at) => inOwnHours(quiet, at, computerTimeZone()),
  tellBy: ({ quiet }, at, deadlineAt) => tellBy(quiet, at, deadlineAt, computerTimeZone())
}

/** The hours every goal starts with, which nobody chose. */
export function isStartingQuiet(quiet: QuietHours | null): boolean {
  const start = GOAL_CADENCE_DEFAULTS.quiet
  return quiet !== null && quiet.from === start?.from && quiet.to === start.to
}

/** A goal's hours, with the learned night in place of the starting ones once the owner turned holding
 *  on. Half believed, the night only ends the quiet sooner. */
export function learnedGoalHours(read: () => LearnedQuiet): GoalHours {
  /** Null while nothing learned speaks for this goal. */
  const learned = ({ quiet }: Pick<GoalCadence, 'quiet'>, at: number, as: GoalNews['as']) => {
    const { profile, timeZone, settings, desktopAway } = read()
    if (
      !settings.holding ||
      !profile ||
      isColdStart(profile) ||
      !quiet ||
      !isStartingQuiet(quiet)
    ) {
      return null
    }
    const starting = inOwnHours(quiet, at, timeZone)
    const sleep = learnedSleepAt(profile, at, timeZone)
    // Both kinds of night are known and this is neither: the owner is up.
    const up =
      !sleep && Object.values(profile.sleep).every(({ confidence }) => confidence !== 'none')
    return {
      starting: starting && !up,
      gaveWay: starting && up,
      /** The same grounds the exits hold this kind of alert on. */
      kept:
        sleep?.confidence === 'high' && desktopAway === true && !settings.letThrough.includes(as),
      timeZone
    }
  }
  return {
    quiet: (cadence, at, { as, deadlineAt }) => {
      const now = learned(cadence, at, as)
      if (!now) {
        return inOwnHours(cadence.quiet, at, read().timeZone)
      }
      const mayWait =
        typeof deadlineAt !== 'number' || at < tellBy(cadence.quiet, at, deadlineAt, now.timeZone)
      return now.starting || (now.kept && mayWait)
    },
    silent: (cadence, at, { as }) => {
      const now = learned(cadence, at, as)
      return now ? now.starting && !now.kept : inOwnHours(cadence.quiet, at, read().timeZone)
    },
    tellBy: (cadence, at, deadlineAt, as) => {
      // Hours that gave way close over nothing any more.
      const own = learned(cadence, at, as)?.gaveWay ? null : cadence.quiet
      return tellBy(own, at, deadlineAt, read().timeZone)
    }
  }
}

/** By when to tell of something that runs out at `deadlineAt`, beside these hours: an hour before, unless
 *  they last then. Said while they last, that is as they end, if it is still open then. If it is not, or
 *  they have yet to begin, it is an hour before they do. One that is late for that, because it could not
 *  be told when it should have been, is told at once. */
export function tellBy(
  quiet: QuietHours | null,
  at: number,
  deadlineAt: number,
  timeZone: string
): number {
  const usual = deadlineAt - DEADLINE_LEAD_MS
  const own = quiet && quietSpan(quiet, usual, timeZone)
  if (!own) {
    return usual
  }
  return at >= own.from && own.until < deadlineAt ? own.until : own.from - DEADLINE_LEAD_MS
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

/** These hours around `at`, if it is inside them. On a night the clocks change they begin the first time
 *  the clock shows them, and end the last. */
export function quietSpan(
  quiet: QuietHours,
  at: number,
  timeZone: string
): { from: number; until: number } | null {
  const today = localDayOf(localMinutes(at, zoneOffsetMinutes(timeZone, at))) * DAY_MINUTES
  const starts = minutesOf(quiet.from)
  const length = (minutesOf(quiet.to) - starts + DAY_MINUTES) % DAY_MINUTES
  if (length === 0) {
    return null
  }
  const spans = [today - DAY_MINUTES + starts, today + starts].map((start) => ({
    from: instantOf(start, timeZone, 'first'),
    until: instantOf(start + length, timeZone, 'last')
  }))
  return spans.find(({ from, until }) => at >= from && at < until) ?? null
}

/** Until when a bot's questions keep to hours the owner set for it: only while every goal of its is in
 *  such hours, so one that may speak now is never kept back by another. */
export function ownQuietUntil(
  goals: readonly (QuietHours | null)[],
  at: number,
  timeZone: string
): number | null {
  const ends = goals.map((quiet) =>
    quiet && !isStartingQuiet(quiet) ? (quietSpan(quiet, at, timeZone)?.until ?? null) : null
  )
  const known = ends.filter((end) => end !== null)
  return known.length > 0 && known.length === ends.length ? Math.min(...known) : null
}
