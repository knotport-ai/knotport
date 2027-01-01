import { describe, expect, it } from 'vitest'
import { GOAL_CADENCE_DEFAULTS, type GoalCadence } from '../bots/bot-goal-cadence'
import {
  isStartingQuiet,
  learnedGoalHours,
  OWN_GOAL_HOURS,
  ownQuietUntil,
  quietSpan,
  tellBy,
  type GoalNews,
  type LearnedQuiet
} from './quiet-hours'
import { computeRhythmProfile, learnedSleepAt } from './rhythm-model'
import type { RhythmProfile } from './rhythm-profile'
import { at, dayAfter, signalsOf, steadyDays, wallClockQuiet } from './rhythm.test-fixture'
import { computerTimeZone } from './zoned-clock'

const ZONE = 'Asia/Riyadh'
const HOUR = 60 * 60_000
/** A Wednesday. */
const DAY = '2026-02-18'
const NIGHT = at(ZONE, DAY, '03:00')
const NOON = at(ZONE, DAY, '12:00')

/** What is known of someone with these hours for `days` days up to DAY. */
const profileOf = (timeZone: string, wake: string, sleep: string, days = 42) =>
  computeRhythmProfile({
    signals: signalsOf(steadyDays({ timeZone, from: dayAfter(DAY, -days), days, wake, sleep })),
    timeZone,
    now: at(timeZone, DAY, '00:00')
  })
const KNOWN = profileOf(ZONE, '08:00', '23:30')

type Cadence = Pick<GoalCadence, 'quiet'>
/** The hours a goal starts with, or ones the owner chose. */
const starting: Cadence = { quiet: GOAL_CADENCE_DEFAULTS.quiet }
const chosen: Cadence = { quiet: { from: '13:00', to: '15:00' } }

/** A goal's quiet with holding on and its owner away, whatever `over` says else. */
const hoursOf = (base: Pick<LearnedQuiet, 'profile' | 'timeZone'>, over: Partial<LearnedQuiet>) =>
  learnedGoalHours(() => ({
    ...base,
    settings: { holding: true, letThrough: [] },
    desktopAway: true,
    ...over
  }))

describe('quiet hours the owner set', () => {
  it('begin and end on the clock in the zone, over midnight as well', () => {
    const night = { from: '22:00', to: '06:30' }
    expect(quietSpan(night, NIGHT, ZONE)).toEqual({
      from: at(ZONE, dayAfter(DAY, -1), '22:00'),
      until: at(ZONE, DAY, '06:30')
    })
    expect(quietSpan(night, at(ZONE, DAY, '22:15'), ZONE)).toEqual({
      from: at(ZONE, DAY, '22:00'),
      until: at(ZONE, dayAfter(DAY, 1), '06:30')
    })
    expect(quietSpan(night, at(ZONE, DAY, '06:30'), ZONE)).toBeNull()
    expect(quietSpan({ from: '09:00', to: '09:00' }, NOON, ZONE)).toBeNull()
  })

  it('count for a bot only while each of its goals keeps hours the owner chose', () => {
    const lunch = { from: '11:00', to: '13:00' }
    const long = { from: '11:00', to: '15:00' }
    expect(ownQuietUntil([lunch, long], NOON, ZONE)).toBe(at(ZONE, DAY, '13:00'))
    expect(ownQuietUntil([lunch, null], NOON, ZONE)).toBeNull()
    expect(ownQuietUntil([lunch, { from: '08:00', to: '09:00' }], NOON, ZONE)).toBeNull()
    expect(ownQuietUntil([], NOON, ZONE)).toBeNull()
    // The hours every goal starts with were nobody's choice.
    expect(isStartingQuiet(GOAL_CADENCE_DEFAULTS.quiet)).toBe(true)
    expect(ownQuietUntil([GOAL_CADENCE_DEFAULTS.quiet], NIGHT, ZONE)).toBeNull()
  })
})

/** The clocks in New York go forward at 02:00 on the eighth of March 2026, and back at 02:00 on the first
 *  of November. */
describe('a night that moves the clock', () => {
  const zone = 'America/New_York'
  const utc = (clock: string): number => Date.parse(`${clock}Z`)

  it('leaves quiet hours on the clock on the wall', () => {
    const night = { from: '22:00', to: '08:00' }
    for (const day of ['2026-03-08', '2026-11-01']) {
      expect(quietSpan(night, at(zone, day, '05:00'), zone)).toEqual({
        from: at(zone, dayAfter(day, -1), '22:00'),
        until: at(zone, day, '08:00')
      })
    }
  })

  it('ends quiet hours when the clock skips their end, never before it', () => {
    const night = { from: '22:00', to: '02:30' }
    const span = { from: utc('2026-03-08T03:00'), until: utc('2026-03-08T07:00') }
    for (const inside of ['2026-03-08T06:31', '2026-03-08T06:59']) {
      expect(quietSpan(night, utc(inside), zone)).toEqual(span)
    }
    expect(quietSpan(night, span.until, zone)).toBeNull()
    expect(quietSpan({ from: '02:30', to: '04:00' }, utc('2026-03-08T07:10'), zone)).toEqual({
      from: utc('2026-03-08T07:00'),
      until: utc('2026-03-08T08:00')
    })
  })

  it('keeps them through the hour the clock shows twice', () => {
    const early = { from: '22:00', to: '01:30' }
    const span = { from: utc('2026-11-01T02:00'), until: utc('2026-11-01T06:30') }
    // 01:10, and then 01:10 again an hour later.
    for (const inside of ['2026-11-01T05:10', '2026-11-01T05:45', '2026-11-01T06:10']) {
      expect(quietSpan(early, utc(inside), zone)).toEqual(span)
    }
    expect(quietSpan(early, span.until, zone)).toBeNull()
    expect(quietSpan({ from: '01:30', to: '03:00' }, utc('2026-11-01T06:05'), zone)).toEqual({
      from: utc('2026-11-01T05:30'),
      until: utc('2026-11-01T08:00')
    })
  })

  it('keeps a goal quiet by them through that hour, whoever reads its hours', () => {
    const cadence: Cadence = { quiet: { from: '22:00', to: '01:30' } }
    const read = {
      learned: hoursOf({ profile: profileOf(zone, '08:00', '23:30'), timeZone: zone }, {}),
      'not yet': hoursOf({ profile: null, timeZone: zone }, {}),
      // The computer's own zone is whatever this runs in, which has such an hour only here.
      ...(computerTimeZone() === zone ? { own: OWN_GOAL_HOURS } : {})
    }
    for (const [by, { quiet, silent }] of Object.entries(read)) {
      for (const [clock, inside] of [
        ['2026-11-01T01:59', false],
        ['2026-11-01T02:00', true],
        // 01:45 for the first time: the clock on the wall is past their end, but shows it once more.
        ['2026-11-01T05:45', true],
        ['2026-11-01T06:29', true],
        ['2026-11-01T06:30', false]
      ] as const) {
        const said = [quiet, silent].map((hours) => hours(cadence, utc(clock), { as: 'questions' }))
        expect({ by, clock, said }).toEqual({ by, clock, said: [inside, inside] })
      }
    }
  })

  it('ends a learned night the same way', () => {
    const known = profileOf(zone, '08:00', '23:30')
    const window = { from: -5 * 60, to: 2 * 60 + 30, nights: 30, spread: 0 }
    const night = { ...known.sleep.weekend, confidence: 'high' as const, window }
    const profile: RhythmProfile = { ...known, sleep: { weekday: night, weekend: night } }
    // Both nights end on a Sunday.
    expect(learnedSleepAt(profile, utc('2026-03-08T06:45'), zone)).toMatchObject({
      until: utc('2026-03-08T07:00')
    })
    expect(learnedSleepAt(profile, utc('2026-03-08T07:00'), zone)).toBeNull()
    const twice = { ...night, window: { ...window, to: 90 } }
    const autumn: RhythmProfile = { ...known, sleep: { weekday: twice, weekend: twice } }
    expect(learnedSleepAt(autumn, utc('2026-11-01T06:10'), zone)).toMatchObject({
      until: utc('2026-11-01T06:30')
    })
  })
})

describe('a goal’s own quiet', () => {
  const quiet = (over: Partial<LearnedQuiet> = {}) => {
    const hours = hoursOf({ profile: KNOWN, timeZone: ZONE }, over)
    return (cadence: Cadence, time: number) => hours.quiet(cadence, time, { as: 'questions' })
  }
  const off = quiet({ settings: { holding: false, letThrough: [] } })
  const hours = Array.from({ length: 24 }, (_, hour) => at(ZONE, DAY, '00:00') + hour * HOUR)

  it('stays the hours it had until holding is on and something was learned', () => {
    const few = profileOf(ZONE, '08:00', '23:30', 6)
    for (const cadence of [starting, chosen, { quiet: null }]) {
      for (const time of hours) {
        const before = wallClockQuiet(cadence.quiet, time, ZONE)
        for (const read of [off, quiet({ profile: null }), quiet({ profile: few })]) {
          expect(read(cadence, time)).toBe(before)
        }
        const unknown = hoursOf({ profile: null, timeZone: ZONE }, {})
        expect(unknown.silent(cadence, time, { as: 'briefings' })).toBe(before)
        const here = wallClockQuiet(cadence.quiet, time, computerTimeZone())
        for (const own of [OWN_GOAL_HOURS.quiet, OWN_GOAL_HOURS.silent]) {
          expect(own(cadence, time, { as: 'briefings' })).toBe(here)
        }
      }
    }
  })

  it('becomes the learned night for the hours it started with, never for chosen ones', () => {
    expect(quiet()(starting, NIGHT)).toBe(true)
    expect(quiet()(starting, at(ZONE, DAY, '22:30'))).toBe(false)
    expect(quiet()(starting, at(ZONE, DAY, '07:50'))).toBe(false)
    for (const time of hours) {
      expect(quiet()(chosen, time)).toBe(off(chosen, time))
      expect(quiet()({ quiet: null }, time)).toBe(false)
    }
  })
})

/** Someone asleep from 21:00 to 06:00, in zones on both sides of UTC, whose goals keep to 22:00 to 08:00
 *  as every goal starts out. */
describe.each(['UTC', 'Asia/Riyadh', 'America/Los_Angeles', 'Asia/Kolkata'])(
  'an early night in %s',
  (zone) => {
    const profile = profileOf(zone, '05:45', '21:15')
    const clock = (time: string, day = DAY) => at(zone, day, time)
    const TOMORROW = dayAfter(DAY, 1)
    const { sleep } = profile
    const half = {
      ...profile,
      sleep: {
        weekday: { ...sleep.weekday, confidence: 'low' as const },
        weekend: { ...sleep.weekend, confidence: 'low' as const }
      }
    }
    const reading =
      (read: 'quiet' | 'silent') =>
      (time: number, over: Partial<LearnedQuiet> = {}, news: Partial<GoalNews> = {}) =>
        hoursOf({ profile, timeZone: zone }, over)[read](starting, time, {
          as: 'questions',
          ...news
        })
    const quiet = reading('quiet')
    const silent = reading('silent')

    it('keeps a goal quiet before its own hours begin, when nothing runs out', () => {
      expect(sleep.weekday).toMatchObject({ confidence: 'high', window: { from: -150 } })
      expect(quiet(clock('21:35'))).toBe(true)
      expect(quiet(clock('21:35'), {}, { deadlineAt: clock('12:00', TOMORROW) })).toBe(true)
    })

    it('keeps none before then for a night only half believed', () => {
      expect(quiet(clock('21:35'), { profile: half })).toBe(false)
      expect(quiet(clock('22:05'), { profile: half })).toBe(true)
    })

    it('never keeps one until its own hours close over what runs out in them', () => {
      // Found at 21:35, news until 01:35: at 22:00 the goal falls quiet, and stays so until it is too late.
      const deadlineAt = clock('01:35', TOMORROW)
      expect(quiet(clock('21:35'), {}, { deadlineAt })).toBe(false)
      expect(tellBy(starting.quiet, clock('21:35'), deadlineAt, zone)).toBe(clock('21:00'))
      // Inside its own hours it was quiet before anything was learned, and still is.
      expect(quiet(clock('22:05'), {}, { deadlineAt })).toBe(true)
    })

    it('says by when to tell of what runs out, beside its own hours', () => {
      const from = clock('20:35')
      expect(tellBy(null, from, clock('01:35', TOMORROW), zone)).toBe(clock('00:35', TOMORROW))
      // An hour before 22:59 the goal may still speak; an hour before 23:00 it may not.
      expect(tellBy(starting.quiet, from, clock('22:59'), zone)).toBe(clock('21:59'))
      expect(tellBy(starting.quiet, from, clock('23:00'), zone)).toBe(clock('21:00'))
      // Said while they last, it is told as they end, if that is not too late.
      expect(tellBy(starting.quiet, clock('05:30'), clock('08:30'), zone)).toBe(clock('08:00'))
      expect(tellBy(starting.quiet, clock('05:30'), clock('08:00'), zone)).toBeLessThan(
        clock('05:30')
      )
    })

    it('has what could not be told before its own hours began told at once inside them', () => {
      // Said at 21:59 and once more at 22:01, news until 01:59.
      const deadlineAt = clock('01:59', TOMORROW)
      const { tellBy: by } = hoursOf({ profile, timeZone: zone }, {})
      for (const said of [clock('21:59'), clock('22:01'), clock('01:30', TOMORROW)]) {
        expect(by(starting, said, deadlineAt, 'questions')).toBe(clock('21:00'))
      }
    })

    it('reads those hours as gone once the owner is known to be up through them', () => {
      const late = profileOf(zone, '10:00', '26:00')
      const { tellBy: by } = hoursOf({ profile: late, timeZone: zone }, {})
      const deadlineAt = clock('02:30', TOMORROW)
      expect(by(starting, clock('22:30'), deadlineAt, 'questions')).toBe(clock('01:30', TOMORROW))
      expect(by(chosen, clock('12:00'), clock('14:30'), 'questions')).toBe(clock('12:00'))
    })

    it('holds a goal on the same grounds as an alert: its owner away, and that kind not let through', () => {
      const time = clock('21:35')
      expect(quiet(time, { desktopAway: false })).toBe(false)
      expect(quiet(time, { desktopAway: undefined })).toBe(false)
      const through = (named: 'questions' | 'briefings' | 'people') => ({
        settings: { holding: true, letThrough: [named] }
      })
      for (const [named, questions, briefings] of [
        ['questions', false, true],
        ['briefings', true, false],
        ['people', true, true]
      ] as const) {
        expect(quiet(time, through(named))).toBe(questions)
        expect(quiet(time, through(named), { as: 'briefings' })).toBe(briefings)
      }
      // Its own hours stand, whoever is at this computer.
      expect(quiet(clock('22:05'), { desktopAway: false })).toBe(true)
    })

    it('silences what already began only in its own hours, and not while that would wait on disk', () => {
      expect(quiet(clock('21:35'))).toBe(true)
      expect(silent(clock('21:35'))).toBe(false)
      expect(silent(clock('22:05'))).toBe(false)
      // Nothing holds these back later on, so its own hours have to.
      expect(silent(clock('22:05'), { desktopAway: false })).toBe(true)
      expect(silent(clock('22:05'), { profile: half })).toBe(true)
      const settings = { holding: true, letThrough: ['questions' as const] }
      expect(silent(clock('22:05'), { settings })).toBe(true)
      expect(silent(clock('22:05'), { settings }, { as: 'briefings' })).toBe(false)
      expect(silent(clock('21:35'), { settings })).toBe(false)
    })
  }
)
