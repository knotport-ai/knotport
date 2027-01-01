import { describe, expect, it } from 'vitest'
import { computeRhythmProfile, learnedSleepAt } from './rhythm-model'
import type { RhythmMoment, RhythmProfile } from './rhythm-profile'
import { at, dayAfter, isWeekend, moment, signalsOf, steadyDays } from './rhythm.test-fixture'
import { localDayOf, localMinutes, zoneOffsetMinutes } from './zoned-clock'

// Monday the 2nd of March 2026.
const START = '2026-03-02'
const ZONES = ['Asia/Riyadh', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'UTC']

const profileOf = (
  active: readonly RhythmMoment[],
  timeZone: string,
  zoneChangedAt?: number
): RhythmProfile =>
  computeRhythmProfile({
    signals: signalsOf(active),
    timeZone,
    now: at(timeZone, dayAfter(START, 60), '12:00'),
    zoneChangedAt
  })

describe('the learned night', () => {
  it.each(ZONES)('is read on the wall clock of %s', (timeZone) => {
    const profile = profileOf(
      steadyDays({ timeZone, from: START, days: 40, wake: '08:00', sleep: '23:30', wobble: 20 }),
      timeZone
    )

    expect(profile.activeDays).toBe(40)
    for (const kind of ['weekday', 'weekend'] as const) {
      const { window, confidence } = profile.sleep[kind]
      expect(confidence).toBe('high')
      // A quarter of an hour inside the night on both ends, and within the wobble of the days.
      expect(Math.abs(window!.from - (-30 + 15))).toBeLessThanOrEqual(20)
      expect(Math.abs(window!.to - (8 * 60 - 15))).toBeLessThanOrEqual(20)
    }
  })

  it('stays within 45 minutes of the week that follows it', () => {
    const timeZone = 'Asia/Riyadh'
    const all = steadyDays({
      timeZone,
      from: START,
      days: 49,
      wake: '08:30',
      sleep: '24:20',
      wobble: 60
    })
    const cut = at(timeZone, dayAfter(START, 42), '04:00')
    const window = profileOf(
      all.filter((one) => one.at < cut),
      timeZone
    ).sleep.weekday.window!
    const missed: number[] = []
    for (let index = 43; index < 49; index++) {
      const morning = at(timeZone, dayAfter(START, index), '00:00')
      const times = all.map((one) => (one.at - morning) / 60_000)
      const fell = Math.max(...times.filter((minute) => minute < 4 * 60))
      const woke = Math.min(...times.filter((minute) => minute >= 4 * 60))
      missed.push(Math.abs(window.from - fell), Math.abs(window.to - woke))
    }
    const middle = missed.toSorted((a, b) => a - b)[Math.floor(missed.length / 2)]!

    expect(middle).toBeLessThanOrEqual(45)
  })

  it('keeps a night owl’s and a night worker’s hours apart from midnight', () => {
    const owl = profileOf(
      steadyDays({ timeZone: 'UTC', from: START, days: 40, wake: '12:00', sleep: '28:00' }),
      'UTC'
    )
    expect(owl.sleep.weekday).toMatchObject({
      confidence: 'high',
      window: { from: 4 * 60 + 15, to: 12 * 60 - 15 }
    })

    const nightWorker = profileOf(
      steadyDays({ timeZone: 'UTC', from: START, days: 40, wake: '17:00', sleep: '33:00' }),
      'UTC'
    )
    expect(nightWorker.sleep.weekday).toMatchObject({
      confidence: 'high',
      window: { from: 9 * 60 + 15, to: 17 * 60 - 15 }
    })
  })

  it('reads weekday and weekend mornings apart', () => {
    const timeZone = 'America/New_York'
    const active = [
      ...steadyDays({
        timeZone,
        from: START,
        days: 42,
        wake: '07:00',
        sleep: '23:00',
        skip: isWeekend
      }),
      ...steadyDays({
        timeZone,
        from: START,
        days: 42,
        wake: '10:00',
        sleep: '23:00',
        skip: (day) => !isWeekend(day)
      })
    ]
    const { sleep } = profileOf(active, timeZone)

    expect(sleep.weekday.window?.to).toBe(7 * 60 - 15)
    expect(sleep.weekend.window?.to).toBe(10 * 60 - 15)
  })

  it('is not moved by one night without sleep', () => {
    const timeZone = 'UTC'
    const steady = steadyDays({ timeZone, from: START, days: 30, wake: '08:00', sleep: '23:00' })
    const sleepless = steadyDays({
      timeZone,
      from: dayAfter(START, 20),
      days: 1,
      wake: '23:00',
      sleep: '32:00'
    })

    const usual = profileOf(steady, timeZone).sleep.weekday.window!

    expect(profileOf([...steady, ...sleepless], timeZone).sleep.weekday.window).toEqual({
      from: -60 + 15,
      to: 8 * 60 - 15,
      nights: usual.nights - 1,
      spread: 0
    })
  })

  it('learns nothing from a holiday, and forgets nothing over it', () => {
    const timeZone = 'Asia/Riyadh'
    const before = steadyDays({ timeZone, from: START, days: 30, wake: '08:00', sleep: '23:30' })
    // Three weeks with one message each early afternoon, then nothing at all for a month.
    const away = Array.from({ length: 21 }, (_, index) =>
      moment(timeZone, at(timeZone, dayAfter(START, 30 + index), '14:00'))
    )
    const learned = profileOf(before, timeZone)

    expect(profileOf([...before, ...away], timeZone).sleep.weekday.window).toMatchObject({
      from: learned.sleep.weekday.window!.from,
      to: learned.sleep.weekday.window!.to
    })
    const later = computeRhythmProfile({
      signals: signalsOf(before),
      timeZone,
      now: at(timeZone, dayAfter(START, 80), '12:00')
    })
    expect({ ...later, computedAt: 0 }).toEqual({ ...learned, computedAt: 0 })
  })

  it('is still the usual one a few odd days after two months away', () => {
    const timeZone = 'Asia/Riyadh'
    const before = steadyDays({ timeZone, from: START, days: 40, wake: '08:00', sleep: '23:30' })
    const back = steadyDays({
      timeZone,
      from: dayAfter(START, 98),
      days: 4,
      wake: '11:00',
      sleep: '26:00'
    })
    const { from, to } = profileOf(before, timeZone).sleep.weekday.window!

    expect(profileOf([...before, ...back], timeZone).sleep.weekday.window).toMatchObject({
      from,
      to
    })
  })

  it('follows hours that really changed within weeks', () => {
    const timeZone = 'UTC'
    const old = steadyDays({ timeZone, from: START, days: 40, wake: '07:00', sleep: '22:00' })
    const now = steadyDays({
      timeZone,
      from: dayAfter(START, 40),
      days: 21,
      wake: '10:00',
      sleep: '25:00'
    })

    expect(profileOf([...old, ...now], timeZone).sleep.weekday.window).toMatchObject({
      from: 60 + 15,
      to: 10 * 60 - 15
    })
  })
})

describe('how far it is believed', () => {
  const timeZone = 'Asia/Riyadh'
  const days = (count: number, more: Partial<Parameters<typeof steadyDays>[0]> = {}) =>
    steadyDays({ timeZone, from: START, days: count, wake: '08:00', sleep: '23:30', ...more })
  const night = at(timeZone, '2026-06-02', '03:00')

  it.each([
    [1, 'none', null],
    [6, 'none', null],
    [7, 'low', 'low'],
    [21, 'low', 'low'],
    [22, 'high', 'high']
  ] as const)('after %i active days: %s', (count, confidence, acting) => {
    const profile = profileOf(days(count), timeZone)

    expect(profile.sleep.weekday.confidence).toBe(confidence)
    expect(learnedSleepAt(profile, night, timeZone)?.confidence ?? null).toBe(acting)
  })

  it('is low for days that scatter', () => {
    const scattered = Array.from({ length: 40 }, (_, index) =>
      steadyDays({
        timeZone,
        from: dayAfter(START, index),
        days: 1,
        wake: ['06:00', '09:30', '12:00'][index % 3]!,
        sleep: ['21:00', '24:30', '23:00'][index % 3]!
      })
    ).flat()

    expect(profileOf(scattered, timeZone).sleep.weekday.confidence).toBe('low')
  })

  it('is low for someone only here in office hours', () => {
    const { sleep } = profileOf(days(40, { wake: '09:00', sleep: '18:00' }), timeZone)

    expect(sleep.weekday.window!.to - sleep.weekday.window!.from).toBeGreaterThan(11 * 60)
    expect(sleep.weekday.confidence).toBe('low')
  })

  it('drops one step after a move to another zone, and keeps the clock it learned', () => {
    const moved = 'America/New_York'
    const movedOn = dayAfter(START, 40)
    const zoneChangedAt = at(moved, movedOn, '09:00')
    const after = (count: number) => [
      ...days(40),
      ...steadyDays({ timeZone: moved, from: movedOn, days: count, wake: '08:00', sleep: '23:30' })
    ]

    const early = profileOf(after(3), moved, zoneChangedAt)
    expect(early.zoneShifted).toBe(true)
    expect(early.sleep.weekday).toMatchObject({
      confidence: 'low',
      window: { from: -15, to: 8 * 60 - 15 }
    })
    expect(learnedSleepAt(early, at(moved, '2026-06-02', '03:00'), moved)?.until).toBe(
      at(moved, '2026-06-02', '07:45')
    )

    const settled = profileOf(after(8), moved, zoneChangedAt)
    expect(settled.zoneShifted).toBe(false)
    expect(settled.sleep.weekday.confidence).toBe('high')
  })
})

describe('the night a moment falls in', () => {
  const timeZone = 'America/New_York'
  const profile = profileOf(
    steadyDays({ timeZone, from: '2026-02-01', days: 40, wake: '08:00', sleep: '23:30' }),
    timeZone
  )

  it.each([
    ['23:40', '2026-03-03', null],
    ['23:50', '2026-03-03', '2026-03-04'],
    ['00:10', '2026-03-04', '2026-03-04'],
    ['07:40', '2026-03-04', '2026-03-04'],
    ['07:45', '2026-03-04', null],
    ['13:00', '2026-03-04', null]
  ])('at %s on %s', (clock, day, morning) => {
    expect(learnedSleepAt(profile, at(timeZone, day, clock), timeZone)?.until ?? null).toBe(
      morning && at(timeZone, morning, '07:45')
    )
  })

  it('ends at the same time on the wall when the clocks change overnight', () => {
    // Clocks went forward at 02:00 on the 8th of March 2026, and back at 02:00 on the 1st of November.
    expect(learnedSleepAt(profile, at(timeZone, '2026-03-08', '00:30'), timeZone)?.until).toBe(
      at(timeZone, '2026-03-08', '07:45')
    )
    expect(learnedSleepAt(profile, at(timeZone, '2026-11-01', '00:30'), timeZone)?.until).toBe(
      at(timeZone, '2026-11-01', '07:45')
    )
  })
})

describe('the curves that are only shown', () => {
  const timeZone = 'Asia/Riyadh'
  const active = steadyDays({ timeZone, from: START, days: 20, wake: '08:00', sleep: '23:00' })
  const on = (index: number, clock: string) =>
    moment(timeZone, at(timeZone, dayAfter(START, index), clock))
  const each = (count: number, clock: string) =>
    Array.from({ length: count }, (_, index) => on(index, clock))

  it('finds when questions go unanswered, when they are answered, and when they are cleared', () => {
    const profile = computeRhythmProfile({
      signals: signalsOf(active, {
        asked: [...each(6, '14:10'), ...each(5, '09:20')],
        answeredSoon: [...each(1, '14:10'), ...each(4, '09:20')],
        decided: Array.from({ length: 4 }, (_, index) => [
          on(index, '18:00'),
          { ...on(index, '18:10'), count: 2 }
        ]).flat()
      }),
      timeZone,
      now: at(timeZone, dayAfter(START, 21), '12:00')
    })

    expect(profile.focus).toEqual({ from: 14, to: 15, seen: 6 })
    expect(profile.responsive).toEqual({ from: 9, to: 10, seen: 5 })
    expect(profile.batch).toEqual({ from: 18, to: 19, seen: 4 })
  })

  it('says nothing from a handful', () => {
    const profile = computeRhythmProfile({
      signals: signalsOf(active, { asked: each(2, '14:10'), decided: each(9, '18:00') }),
      timeZone,
      now: 0
    })

    expect([profile.focus, profile.batch, profile.responsive]).toEqual([null, null, null])
  })
})

it('reads offsets in the zone asked for, not the one the process runs in', () => {
  const winter = Date.parse('2026-01-15T12:00:00Z')
  const summer = Date.parse('2026-07-15T12:00:00Z')

  expect(zoneOffsetMinutes('Asia/Riyadh', winter)).toBe(180)
  expect(zoneOffsetMinutes('America/New_York', winter)).toBe(-300)
  expect(zoneOffsetMinutes('America/New_York', summer)).toBe(-240)
  expect(zoneOffsetMinutes('Asia/Kolkata', summer)).toBe(330)
  expect(localDayOf(localMinutes(Date.parse('2026-01-15T23:30:00Z'), 180))).toBe(
    localDayOf(localMinutes(Date.parse('2026-01-16T12:00:00Z'), 180))
  )
})
