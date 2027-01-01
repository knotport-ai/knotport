import { describe, expect, it } from 'vitest'
import { replayAttention, type PastAlert } from './attention-replay'
import {
  attentionApplies,
  BLOCKING_OF,
  DEADLINE_LEAD_MS,
  routeAttention,
  type AttentionEvent,
  type AttentionMoment
} from './attention-router'
import {
  ATTENTION_CATEGORIES,
  ATTENTION_SETTINGS_DEFAULTS,
  readAttentionSettings,
  type AttentionCategory
} from './attention-settings'
import { computeRhythmProfile } from './rhythm-model'
import { at, DAY_MS, dayAfter, signalsOf, steadyDays } from './rhythm.test-fixture'

const ZONE = 'Asia/Riyadh'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** A Wednesday. */
const DAY = '2026-02-18'

/** What is known of someone here from 08:00 to 23:30 for `days` days up to the evening before DAY. */
const profileAfter = (days: number, timeZone = ZONE) =>
  computeRhythmProfile({
    signals: signalsOf(
      steadyDays({
        timeZone,
        from: dayAfter(DAY, -days),
        days,
        wake: '08:00',
        sleep: '23:30'
      })
    ),
    timeZone,
    now: at(timeZone, DAY, '00:00')
  })

const KNOWN = profileAfter(42)
const NIGHT = at(ZONE, DAY, '03:00')
const NOON = at(ZONE, DAY, '12:00')
/** The learned night ends a quarter hour before 08:00. */
const MORNING = at(ZONE, DAY, '07:45')

const moment = (over: Partial<AttentionMoment> = {}): AttentionMoment => ({
  now: NIGHT,
  timeZone: ZONE,
  profile: KNOWN,
  settings: ATTENTION_SETTINGS_DEFAULTS,
  desktopAway: true,
  ...over
})
const question: AttentionEvent = { category: 'questions', blocking: 'soft' }
const settings = (over: Partial<typeof ATTENTION_SETTINGS_DEFAULTS>) => ({
  ...ATTENTION_SETTINGS_DEFAULTS,
  ...over
})

describe('an alert at night', () => {
  it('waits until the learned night ends, whatever it is about', () => {
    for (const category of ATTENTION_CATEGORIES) {
      for (const blocking of ['soft', 'note'] as const) {
        expect(routeAttention({ category, blocking }, moment())).toEqual({
          hold: true,
          reason: 'asleep',
          until: MORNING
        })
      }
    }
    expect(routeAttention(question, moment({ now: NOON })).hold).toBe(false)
    expect(routeAttention(question, moment({ now: MORNING - 1 })).hold).toBe(true)
    expect(routeAttention(question, moment({ now: MORNING })).hold).toBe(false)
  })

  it('goes out while the owner is at this computer, or it can’t be told', () => {
    expect(routeAttention(question, moment({ desktopAway: false })).hold).toBe(false)
    expect(routeAttention(question, moment({ desktopAway: undefined })).hold).toBe(false)
  })

  it('goes out while little is known, or it is only half believed', () => {
    expect(routeAttention(question, moment({ profile: null })).hold).toBe(false)
    expect(routeAttention(question, moment({ profile: profileAfter(6) })).hold).toBe(false)
    const half = profileAfter(14)
    expect(half.sleep.weekday.confidence).toBe('low')
    expect(routeAttention(question, moment({ profile: half })).hold).toBe(false)
  })

  it('goes out when the owner asked for it, or let its kind through', () => {
    expect(routeAttention({ ...question, ownerAsked: true }, moment())).toEqual({
      hold: false,
      reason: 'owner_asked'
    })
    const chosen = moment({ settings: settings({ letThrough: ['people'] }) })
    expect(routeAttention({ category: 'people', blocking: 'note' }, chosen)).toEqual({
      hold: false,
      reason: 'let_through'
    })
    expect(routeAttention(question, chosen).hold).toBe(true)
  })
})

describe('an alert that all of some work stands still for', () => {
  const approval: AttentionEvent = { category: 'approvals', blocking: 'hard' }

  it('is every approval and nothing else', () => {
    expect(ATTENTION_CATEGORIES.filter((category) => BLOCKING_OF[category] === 'hard')).toEqual([
      'approvals'
    ])
  })

  it('never waits for a night or for a bot’s quiet hours, though nothing was let through', () => {
    expect(ATTENTION_SETTINGS_DEFAULTS.letThrough).toEqual([])
    expect(routeAttention(approval, moment())).toEqual({ hold: false, reason: 'hard_block' })
    const atNoon = moment({ now: NOON })
    expect(routeAttention({ ...approval, quietUntil: NOON + HOUR }, atNoon)).toEqual({
      hold: false,
      reason: 'hard_block'
    })
    expect(routeAttention({ ...question, quietUntil: NOON + HOUR }, atNoon).hold).toBe(true)
  })

  it('waits for the owner’s own Do Not Disturb, and no longer than its deadline allows', () => {
    const quiet = moment({
      now: NOON,
      settings: settings({ doNotDisturbUntil: NOON + 2 * HOUR })
    })
    expect(routeAttention(approval, quiet)).toMatchObject({ reason: 'do_not_disturb' })
    expect(routeAttention({ ...approval, deadlineAt: NOON + 90 * MINUTE }, quiet)).toEqual({
      hold: true,
      reason: 'do_not_disturb',
      until: NOON + 30 * MINUTE
    })
    expect(routeAttention({ ...approval, deadlineAt: NOON + HOUR }, quiet)).toEqual({
      hold: false,
      reason: 'deadline'
    })
  })
})

describe('an alert with a deadline', () => {
  it('stops waiting an hour before it, and goes out at once when that has passed', () => {
    const deadlineAt = at(ZONE, DAY, '05:00')
    const before = routeAttention({ ...question, deadlineAt }, moment())
    expect(before).toEqual({ hold: true, reason: 'asleep', until: deadlineAt - DEADLINE_LEAD_MS })
    expect(DEADLINE_LEAD_MS).toBe(HOUR)
    for (const now of [deadlineAt - HOUR, deadlineAt - 1, deadlineAt + 1]) {
      expect(routeAttention({ ...question, deadlineAt }, moment({ now }))).toEqual({
        hold: false,
        reason: 'deadline'
      })
    }
  })

  it('goes out by another time when it says one, sooner than that hour or later', () => {
    const deadlineAt = at(ZONE, DAY, '05:00')
    for (const tellBy of [deadlineAt - 90 * MINUTE, deadlineAt - 30 * MINUTE]) {
      const alert = { ...question, deadlineAt, tellBy }
      expect(routeAttention(alert, moment({ now: tellBy - 1 }))).toEqual({
        hold: true,
        reason: 'asleep',
        until: tellBy
      })
      expect(routeAttention(alert, moment({ now: tellBy }))).toEqual({
        hold: false,
        reason: 'deadline'
      })
    }
  })

  it('waits no longer than the night when the deadline is further off', () => {
    const deadlineAt = NOON
    expect(routeAttention({ ...question, deadlineAt }, moment())).toMatchObject({ until: MORNING })
  })

  it('goes out in time under Do Not Disturb as well', () => {
    const quiet = moment({
      now: NOON,
      settings: settings({ doNotDisturbUntil: NOON + 2 * HOUR })
    })
    expect(routeAttention({ ...question, deadlineAt: NOON + 90 * MINUTE }, quiet)).toEqual({
      hold: true,
      reason: 'do_not_disturb',
      until: NOON + 30 * MINUTE
    })
  })
})

describe('Do Not Disturb', () => {
  it('holds even at the computer, with nothing learned, and until it ends', () => {
    const until = NOON + 2 * HOUR
    const quiet = {
      profile: null,
      desktopAway: false,
      settings: settings({ doNotDisturbUntil: until })
    }
    expect(routeAttention(question, moment({ ...quiet, now: NOON }))).toEqual({
      hold: true,
      reason: 'do_not_disturb',
      until
    })
    expect(routeAttention(question, moment({ ...quiet, now: until })).hold).toBe(false)
  })
})

describe('quiet hours the owner set for a bot', () => {
  const quietUntil = NOON + HOUR

  it('hold what it asks once enough is known, and only while the owner is away', () => {
    const asked = { ...question, quietUntil }
    expect(routeAttention(asked, moment({ now: NOON }))).toEqual({
      hold: true,
      reason: 'quiet_hours',
      until: quietUntil
    })
    expect(routeAttention(asked, moment({ now: NOON, profile: profileAfter(6) })).hold).toBe(false)
    expect(routeAttention(asked, moment({ now: NOON, desktopAway: false })).hold).toBe(false)
    expect(routeAttention(asked, moment({ now: quietUntil })).hold).toBe(false)
  })
})

describe('a decision', () => {
  it('changes nothing until the owner turns holding on, save their own Do Not Disturb', () => {
    const asleep = routeAttention(question, moment())
    expect(attentionApplies(asleep, { holding: false })).toBe(false)
    expect(attentionApplies(asleep, { holding: true })).toBe(true)
    const quiet = routeAttention(
      question,
      moment({ settings: settings({ doNotDisturbUntil: NIGHT + HOUR }) })
    )
    expect(attentionApplies(quiet, { holding: false })).toBe(true)
  })

  it('is the same every time for the same moment', () => {
    const [first, second] = [routeAttention(question, moment()), routeAttention(question, moment())]
    expect(first).toEqual(second)
  })
})

describe('the owner’s choices', () => {
  it('start with nothing held, nothing let through and no presence kept', () => {
    expect(readAttentionSettings(undefined)).toEqual({
      holding: false,
      learning: true,
      doNotDisturbUntil: null,
      letThrough: [],
      presenceHistory: false
    })
  })

  it('fall back one by one when what is stored is damaged', () => {
    expect(
      readAttentionSettings({
        holding: 'yes',
        learning: 0,
        doNotDisturbUntil: Number.POSITIVE_INFINITY,
        letThrough: ['approvals', 'everything', 3],
        presenceHistory: 1
      })
    ).toEqual({ ...ATTENTION_SETTINGS_DEFAULTS, letThrough: ['approvals'] })
    for (const damaged of [null, 'on', [], 4]) {
      expect(readAttentionSettings(damaged)).toEqual(ATTENTION_SETTINGS_DEFAULTS)
    }
  })
})

describe('past alerts put through the rules', () => {
  const since = at(ZONE, DAY, '00:00')
  const past = (category: AttentionCategory) => ({ category, blocking: BLOCKING_OF[category] })
  const replay = (alerts: PastAlert[], over = {}) =>
    replayAttention({
      alerts,
      since,
      until: since + DAY_MS,
      timeZone: ZONE,
      settings: ATTENTION_SETTINGS_DEFAULTS,
      profileAt: () => KNOWN,
      ...over
    })

  it('count what came, what came at night, what waits and how soon the owner answered', () => {
    expect(
      replay([
        { ...past('questions'), at: since - 1 },
        { ...past('questions'), at: NIGHT, answeredAt: MORNING },
        { ...past('people'), at: NIGHT + 1 },
        { ...past('updates'), at: NIGHT + 2, away: false },
        { ...past('questions'), at: NOON, answeredAt: NOON + 10 * MINUTE },
        { ...past('questions'), at: NOON, answeredAt: null },
        { ...past('questions'), at: since + DAY_MS }
      ])
    ).toMatchObject({
      days: 1,
      alerts: 5,
      asleep: 3,
      held: 2,
      byCategory: {
        questions: { alerts: 3, held: 1 },
        people: { alerts: 1, held: 1 },
        updates: { alerts: 1, held: 0 }
      },
      answerable: 3,
      answeredSoon: 1
    })
  })

  it('take someone who just did something as present, when nothing else says so', () => {
    const alert: PastAlert = { ...past('questions'), at: NIGHT }
    expect(replay([alert], { active: [NIGHT - 15 * MINUTE] }).held).toBe(0)
    expect(replay([alert], { active: [NIGHT - 16 * MINUTE] }).held).toBe(1)
    expect(replay([alert], { active: [NIGHT + 1] }).held).toBe(1)
  })

  it('leave a Do Not Disturb set today out of days gone by', () => {
    const until = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: since + 9 * DAY_MS }
    expect(replay([{ ...past('questions'), at: NOON }], { settings: until }).held).toBe(0)
  })

  it('go by what the owner asked for, a bot’s quiet hours and what stands still, as alerts do', () => {
    const held = (over: Partial<PastAlert>, atTime = NIGHT) =>
      replay([{ ...past('questions'), at: atTime, ...over }]).held
    expect(held({})).toBe(1)
    expect(held({ ownerAsked: true })).toBe(0)
    expect(held({ blocking: 'hard' })).toBe(0)
    expect(held({}, NOON)).toBe(0)
    expect(held({ quietUntil: NOON + HOUR }, NOON)).toBe(1)
  })

  it('show nothing held from before enough was known', () => {
    expect(
      replay([{ ...past('questions'), at: NIGHT }], { profileAt: () => profileAfter(6) })
    ).toMatchObject({ asleep: 0, held: 0 })
  })
})
