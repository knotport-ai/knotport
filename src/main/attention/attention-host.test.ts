import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ATTENTION_CATEGORIES,
  ATTENTION_SETTINGS_DEFAULTS
} from '../../shared/attention/attention-settings'
import { GOAL_CADENCE_DEFAULTS } from '../../shared/bots/bot-goal-cadence'
import { GoalDraftSchema } from '../../shared/bots/bot-goals'
import { at, DAY_MS, dayAfter, wallClockQuiet } from '../../shared/attention/rhythm.test-fixture'
import { GoalStore } from '../bots/goals/goal-store'
import { madeGoal } from '../bots/goals/goal-store.test-fixture'
import type { AttentionAlert } from './attention-alert'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  cardIds,
  DAY,
  HOUR,
  MINUTE,
  MORNING,
  NIGHT,
  NOON,
  question,
  ZONE,
  type AttentionNight
} from './attention-night.test-fixture'

const DESKTOP = { desktop: true, phone: false }
const PHONE = { desktop: false, phone: true }
const NOWHERE = { desktop: false, phone: false }
const EVENING = at(ZONE, dayAfter(DAY, -1), '23:50')

let night: AttentionNight
beforeEach(() => {
  night = attentionNight()
})
afterEach(() => {
  vi.restoreAllMocks()
  night.dispose()
})

/** Both sides agree on what waits: the store is written a moment after the alert was kept. */
const written = (count = 1): Promise<void> =>
  vi.waitFor(() => expect(night.store.state().waiting).toHaveLength(count))

describe('with holding off, as it starts', () => {
  beforeEach(() => {
    night.settings = ATTENTION_SETTINGS_DEFAULTS
  })

  it('lets every alert out as before, day and night, and keeps none', async () => {
    const host = await night.knowing()
    for (const now of [EVENING, NIGHT, MORNING, NOON]) {
      night.now = now
      for (const category of ATTENTION_CATEGORIES) {
        expect(host.admits(question(`${category}-${now}`, { category }))).toBe(true)
      }
      await host.tick()
    }
    expect(night.sent).toEqual([])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    expect(await host.card()).toBeNull()
  })

  it('leaves every goal’s quiet hours as they were', async () => {
    const host = await night.knowing()
    for (let hour = 0; hour < 24; hour++) {
      const time = at(ZONE, DAY, '00:00') + hour * HOUR
      expect(host.goalHours.quiet(GOAL_CADENCE_DEFAULTS, time, { as: 'questions' })).toBe(
        wallClockQuiet(GOAL_CADENCE_DEFAULTS.quiet, time, ZONE)
      )
    }
  })

  it('counts what went out, to show what would have waited', async () => {
    const host = await night.knowing()
    host.went(question(), 'phone')
    night.now = NOON
    host.went(question('noon'), 'phone')
    const { preview, waiting } = await host.view()
    expect(preview).toMatchObject({ alerts: 2, asleep: 1, held: 1 })
    expect(waiting).toEqual([])
  })
})

it('holds nothing in its first week, whatever the hour and wherever the owner is', async () => {
  const host = await night.knowing(6)
  for (const away of [true, false, undefined]) {
    for (let hour = 0; hour < 24; hour++) {
      night.now = at(ZONE, DAY, '00:00') + hour * HOUR
      night.away = away
      for (const category of ATTENTION_CATEGORIES) {
        expect(host.admits(question(`${hour}`, { category }))).toBe(true)
        expect(host.goalHours.quiet(GOAL_CADENCE_DEFAULTS, night.now, { as: 'questions' })).toBe(
          wallClockQuiet(GOAL_CADENCE_DEFAULTS.quiet, night.now, ZONE)
        )
      }
    }
  }
  expect(night.store.state().waiting).toEqual([])
})

it('keeps a goal quiet through a morning its owner sleeps, and not while they are here', async () => {
  const host = await night.knowing(42, { wake: '10:00', sleep: '26:00' })
  const morning = at(ZONE, DAY, '08:30')
  for (const away of [true, false, undefined]) {
    night.away = away
    expect(host.goalHours.quiet(GOAL_CADENCE_DEFAULTS, morning, { as: 'questions' })).toBe(
      away === true
    )
  }
})

describe('a night with holding on', () => {
  it('gives the owner one banner in the morning for all that waited', async () => {
    const host = await night.knowing()
    expect(await host.admits(question('one'))).toBe(false)
    expect(await host.admits(question('two', { category: 'people' }))).toBe(false)
    night.now = MORNING - 1
    await host.tick()
    expect(night.sent).toEqual([])
    expect((await host.view()).waiting.map(({ id, releaseAt }) => [id, releaseAt])).toEqual([
      ['one', MORNING],
      ['two', MORNING]
    ])

    night.now = MORNING
    await host.tick()
    await host.tick()
    expect(night.sent).toHaveLength(1)
    expect(night.wakes()).toMatchObject([{ title: 'While you were away' }])
    expect(await cardIds(host)).toEqual(['one', 'two'])
  })

  it('ends as soon as the owner is back at this computer', async () => {
    const host = await night.knowing()
    host.admits(question())
    night.away = false
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })

  it('lets by what the owner asked for or let through', async () => {
    night.settings = { ...night.settings, letThrough: ['people'] }
    const host = await night.knowing()
    expect(host.admits(question('asked', { ownerAsked: true }))).toBe(true)
    expect(host.admits(question('person', { category: 'people' }))).toBe(true)
    expect(await host.admits(question())).toBe(false)
  })

  it('gives out what waits once the owner turns holding off', async () => {
    const host = await night.knowing()
    host.admits(question())
    night.settings = ATTENTION_SETTINGS_DEFAULTS
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })

  it('gives it out at the owner’s word, without a banner over what they look at', async () => {
    const host = await night.knowing()
    host.admits(question())
    await written()
    await host.deliverNow()
    expect(await cardIds(host)).toEqual(['q'])
    expect(night.sent).toEqual([])
    await night.restart().tick()
    expect(night.sent).toEqual([])
  })

  it('still gives it out when the owner’s rhythm can’t be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    host.admits(question())
    night.broken.add('learn')
    night.broken.add('quietHours')
    night.now = MORNING
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })

  it('lets an alert out when asking the rules fails', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    night.failing = true
    expect(host.admits(question())).toBe(true)
    expect(warned).toHaveBeenCalledOnce()
    night.failing = false
    night.now = MORNING
    await host.tick()
    expect(night.sent).toEqual([])
  })

  it('sends back what it could not put away, and forgets it', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    night.broken.add('hold')
    expect(await host.admits(question())).toBe(true)
    expect(warned).toHaveBeenCalledOnce()
    night.now = MORNING
    await host.tick()
    expect(night.sent).toEqual([])
    expect(night.store.state().waiting).toEqual([])
  })

  it('sends back nothing its owner dealt with while it was being put away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    night.broken.add('hold')
    const answer = host.admits(question())
    host.settle(({ id }) => id === 'q')
    expect(await answer).toBe(false)
  })
})

describe('an approval, which all of some work stands still for', () => {
  const approval = (id: string, over: Partial<AttentionAlert> = {}) =>
    question(id, { category: 'approvals', ...over })

  it('comes at once at any hour, with nothing let through', async () => {
    const host = await night.knowing()
    expect(night.settings.letThrough).toEqual([])
    for (let hour = 0; hour < 24; hour++) {
      night.now = at(ZONE, DAY, '00:00') + hour * HOUR
      expect(host.admits(approval(`${hour}`, { deadlineAt: night.now + 24 * HOUR }))).toBe(true)
    }
    expect(night.store.state().waiting).toEqual([])
  })

  it('waits while its owner asked for quiet, and never until it runs out', async () => {
    night.now = NOON
    night.settings = { ...night.settings, doNotDisturbUntil: NOON + 2 * HOUR }
    const host = await night.knowing()
    // One that runs out within the hour has no time to wait at all.
    expect(host.admits(approval('short', { deadlineAt: NOON + 45 * MINUTE }))).toBe(true)
    expect(await host.admits(approval('long', { deadlineAt: NOON + 90 * MINUTE }))).toBe(false)
    night.now = NOON + 30 * MINUTE
    await host.tick()
    expect(night.sent.map(({ id }) => id)).toEqual(['long'])
  })
})

describe('something with a deadline', () => {
  it('goes out by itself an hour before it, in the middle of the night', async () => {
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    expect(await host.admits(question('urgent', { deadlineAt }))).toBe(false)
    expect(await host.admits(question('other'))).toBe(false)
    night.now = deadlineAt - HOUR - 1
    await host.tick()
    expect(night.sent).toEqual([])
    night.now = deadlineAt - HOUR
    await host.tick()
    expect(night.sent).toMatchObject([{ id: 'urgent' }])
    expect((await host.view()).waiting.map(({ id }) => id)).toEqual(['other'])
  })

  it('does so once, over a restart too, and is not on the morning’s card', async () => {
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    host.admits(question('urgent', { deadlineAt }))
    await written()
    const again = night.restart()
    night.now = deadlineAt - HOUR
    await again.tick()
    await night.restart().tick()
    night.now = MORNING
    await night.restart().tick()
    expect(night.sent.map(({ id }) => id)).toEqual(['urgent'])
  })

  it('never waits when less than that is left', async () => {
    const host = await night.knowing()
    expect(host.admits(question('urgent', { deadlineAt: NIGHT + HOUR }))).toBe(true)
  })

  it('is on the card after all when it could not be sent alone', async () => {
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    await host.admits(question('urgent', { deadlineAt, to: DESKTOP }))
    await host.admits(question('other'))
    night.now = deadlineAt - HOUR
    night.send = ([notice]) => (notice?.id === 'urgent' ? 'none' : 'sent')
    await host.tick()
    expect(await cardIds(host)).toEqual(['urgent'])
    expect(night.store.state().waiting.map(({ id }) => id)).toEqual(['other'])
  })
})

describe('a restart', () => {
  it('during the night loses nothing and tells of it once', async () => {
    const host = await night.knowing()
    host.admits(question('one'))
    host.admits(question('two'))
    await written(2)

    night.now = NIGHT + HOUR
    await night.restart().tick()
    expect(night.sent).toEqual([])
    night.now = MORNING
    const morning = night.restart()
    await morning.tick()
    expect(night.wakes()).toHaveLength(1)
    expect(await cardIds(morning)).toEqual(['one', 'two'])

    const later = night.restart()
    await later.tick()
    expect(night.wakes()).toHaveLength(1)
    // The card stays until the owner closes it.
    expect(await cardIds(later)).toEqual(['one', 'two'])
    await later.close((await later.card())!.wakes)
    const last = night.restart()
    await last.tick()
    expect(await last.card()).toBeNull()
    expect(night.sent).toHaveLength(1)
  })

  it('right after an alert was put away finds it, though its sender never heard so', async () => {
    const host = await night.knowing()
    night.lastWords.add('hold')
    let heard = false
    void Promise.resolve(host.admits(question())).then(() => (heard = true))
    await written()
    expect(heard).toBe(false)
    night.now = MORNING
    const again = night.restart()
    await again.tick()
    expect(night.wakes()).toHaveLength(1)
    expect(await cardIds(again)).toEqual(['q'])
  })

  /** Starts over and over, each start a minute after the last, until nothing more is sent. */
  async function startsAgain(): Promise<string[]> {
    for (let round = 0; round < 3; round++) {
      night.now += MINUTE
      await night.restart().tick()
    }
    return night.sent.map(({ id }) => id)
  }

  it('between the card and its banner sends that banner, once', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.lastWords.add('giveOut')
    night.now = MORNING
    void host.tick()
    await vi.waitFor(() => expect(night.store.state().wakes).toHaveLength(1))
    expect(night.sent).toEqual([])
    expect(await startsAgain()).toHaveLength(1)
    expect(await cardIds(night.restart())).toEqual(['q'])
  })

  it('between the banner and its receipt sends it again, under the same id, and then no more', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.broken.add('delivered')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    night.now = MORNING
    await host.tick()
    expect(night.sent).toHaveLength(1)
    const ids = await startsAgain()
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(1)
    expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE, alerts: [{ id: 'q' }] }])
  })

  it('does the same for one that goes out alone', async () => {
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    await host.admits(question('urgent', { deadlineAt }))
    night.broken.add('delivered')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    night.now = deadlineAt - HOUR
    await host.tick()
    expect(night.store.state().waiting).toHaveLength(1)
    expect(await startsAgain()).toEqual(['urgent', 'urgent'])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })
})

describe('what went out', () => {
  it('is sent once by one run, however long its receipt can’t be written', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '07:00')
    await host.admits(question('urgent', { deadlineAt }))
    await host.admits(question())
    night.broken.add('delivered')
    for (const now of [deadlineAt - HOUR, MORNING, MORNING + MINUTE]) {
      night.now = now
      await host.tick()
    }
    expect(night.sent.map(({ id }) => id)).toEqual(['urgent', 'attention-wake:1'])
    expect(night.store.state()).toMatchObject({
      waiting: [{ id: 'urgent' }],
      wakes: [{ due: { desktop: true, phone: true } }]
    })
    night.broken.clear()
    await host.tick()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [{ due: NOWHERE }] })
    expect(night.sent).toHaveLength(2)
  })

  it('waits anew when the same alert comes again before its receipt was written', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    await host.admits(question('urgent', { deadlineAt }))
    night.broken.add('delivered')
    night.now = deadlineAt - HOUR
    await host.tick()
    await host.admits(question('urgent'))
    night.broken.clear()
    await host.tick()
    expect(night.store.state().waiting.map(({ id }) => id)).toEqual(['urgent'])
  })

  it('is tried again each minute until its banner could be shown', async () => {
    const host = await night.knowing()
    await host.admits(question('q', { to: DESKTOP }))
    night.now = MORNING
    let tried = 0
    night.send = () => (++tried < 3 ? 'failed' : 'sent')
    for (let round = 0; round < 5; round++) {
      night.now += MINUTE
      await host.tick()
      expect(night.store.state().wakes[0]!.due.desktop).toBe(tried < 3)
    }
    expect(tried).toBe(3)
  })

  it('needs no banner later when the owner had alerts switched off', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.now = MORNING
    night.send = () => 'none'
    await host.tick()
    expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
    expect(await cardIds(host)).toEqual(['q'])
  })
})

describe('where it goes', () => {
  const told = () => ({
    desktop: night.sent.map(({ id, body }) => `${id} ${body}`),
    phone: night.pushed.map(({ id, body }) => `${id} ${body}`)
  })

  it('is only where each alert would have gone, so a phone hears of no chat kept from it', async () => {
    const host = await night.knowing()
    await host.admits(question('Sam', { category: 'people', to: DESKTOP, title: 'Sam wrote' }))
    await host.admits(question('one', { to: DESKTOP }))
    await host.admits(question('access', { to: PHONE, title: 'Kim asks' }))
    night.now = MORNING
    await host.tick()
    expect(told()).toEqual({
      desktop: ['attention-wake:1 2 alerts waited for you'],
      phone: ['attention-wake:1 Kim asks']
    })
    expect(await cardIds(host)).toHaveLength(3)
  })

  it('is nowhere else when all of them would have gone to one place', async () => {
    const host = await night.knowing()
    await host.admits(question('Sam', { category: 'people', to: DESKTOP, title: 'Sam wrote' }))
    night.now = MORNING
    await host.tick()
    expect(told()).toEqual({ desktop: ['attention-wake:1 Sam wrote'], phone: [] })
  })

  it('stays so for one that goes out alone, over a restart too', async () => {
    const host = await night.knowing()
    const deadlineAt = at(ZONE, DAY, '05:00')
    await host.admits(question('here', { deadlineAt, to: DESKTOP }))
    await host.admits(question('phone', { deadlineAt, to: PHONE }))
    await host.admits(question('both', { deadlineAt }))
    night.now = deadlineAt - HOUR
    await night.restart().tick()
    expect(told()).toEqual({ desktop: ['both ', 'here '], phone: ['both ', 'phone '] })
  })

  it.each([
    ['on a card', MORNING, PHONE, DESKTOP],
    ['alone', NIGHT + HOUR, PHONE, DESKTOP],
    ['alone', NIGHT + HOUR, DESKTOP, PHONE]
  ])('is both once a window and the phones told of the same one, %s', async (_, now, ...ways) => {
    const host = await night.knowing()
    for (const to of ways) {
      await host.admits(question('turn', { to, deadlineAt: now + HOUR }))
    }
    night.now = now
    await host.tick()
    expect([night.sent, night.pushed]).toMatchObject([[{}], [{}]])
  })
})

describe('something the owner dealt with elsewhere', () => {
  it('is on no card and in no banner', async () => {
    const host = await night.knowing()
    host.admits(question('answered'))
    host.admits(question('open'))
    night.answered.push('answered')
    night.now = MORNING
    await host.tick()
    expect(await cardIds(host)).toEqual(['open'])
    expect(night.wakes()).toMatchObject([{ body: 'Which one for open?' }])

    night.answered.push('open')
    await host.tick()
    expect(await host.card()).toBeNull()
    expect(await night.restart().card()).toBeNull()
  })

  it('makes no banner at all when nothing else waited', async () => {
    const host = await night.knowing()
    host.admits(question())
    night.answered.push('q')
    night.now = MORNING
    await host.tick()
    expect(night.sent).toEqual([])
    expect(await host.card()).toBeNull()
  })

  it.each([
    [
      'a restart that finds a card without its banner',
      async () => {
        night.lastWords.add('giveOut')
        night.now = MORNING
        void night.start().tick()
        await vi.waitFor(() => expect(night.store.state().wakes).toHaveLength(1))
        night.answered.push('q')
        const again = night.restart()
        await again.tick()
        return again
      }
    ],
    [
      'a restart in the morning',
      async () => {
        night.answered.push('q')
        night.now = MORNING
        const again = night.restart()
        await again.tick()
        return again
      }
    ],
    [
      'its owner asking for what waits',
      async (host: AttentionHost) => {
        night.answered.push('q')
        await host.deliverNow()
        expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
        return host
      }
    ],
    [
      'a window reading the card',
      async (host: AttentionHost) => {
        await host.deliverNow()
        expect(await cardIds(host)).toEqual(['q'])
        night.answered.push('q')
        return host
      }
    ]
  ])('is not brought up by %s', async (_, go) => {
    const host = await night.knowing()
    await host.admits(question())
    const after = await go(host)
    expect(await after.card()).toBeNull()
    expect(night.sent).toEqual([])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('counts even before the store was read after a restart', async () => {
    const host = await night.knowing()
    host.admits(question('seen'))
    host.admits(question('open'))
    await written(2)
    const again = night.restart()
    again.settle(({ target }) => target.notificationId === 'seen')
    night.now = MORNING
    await again.tick()
    expect(await cardIds(again)).toEqual(['open'])
  })
})

it('takes news of something off the card it was on while it waits again', async () => {
  const host = await night.knowing()
  host.admits(question('one'))
  host.admits(question('two'))
  night.now = MORNING
  await host.tick()
  night.now = NIGHT + DAY_MS
  host.admits(question('one', { title: 'Asked again' }))
  await written()
  expect(await cardIds(host)).toEqual(['two'])
  expect(await cardIds(night.restart())).toEqual(['two'])
})

describe('Do Not Disturb', () => {
  beforeEach(() => {
    night.now = NOON
    night.away = false
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
  })

  it('works in the first week, with holding off, and ends by itself', async () => {
    const host = night.start()
    await host.tick()
    expect(await host.admits(question())).toBe(false)
    await host.tick()
    expect(night.sent).toEqual([])
    night.now = NOON + 2 * HOUR
    await host.tick()
    expect(night.wakes()).toMatchObject([{ body: 'Which one for q?' }])
    expect((await host.card())?.reason).toBe('do_not_disturb')
  })

  it('ends when the owner ends it', async () => {
    const host = night.start()
    await host.tick()
    host.admits(question())
    night.settings = ATTENTION_SETTINGS_DEFAULTS
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })

  it('never keeps anything longer than fourteen hours, whatever its end says', async () => {
    night.settings = { ...night.settings, doNotDisturbUntil: NOON + 9 * DAY_MS }
    const host = night.start()
    await host.tick()
    host.admits(question())
    night.now = NOON + 14 * HOUR - 1
    await host.tick()
    expect(night.sent).toEqual([])
    night.now++
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })
})

describe('a bot whose owner gave it quiet hours', () => {
  it('waits with its questions until they end, and no other bot does', async () => {
    const goals = GoalStore.open(night.profile.goals)
    madeGoal(goals, {
      botId: 'quiet-bot',
      draft: GoalDraftSchema.parse({
        title: 'Watch releases',
        intent: 'Say when a release is blocked.',
        cadence: { quiet: { from: '11:00', to: '13:00' } }
      })
    })
    goals.dispose()
    night.now = NOON
    const host = await night.knowing()
    expect(await host.admits(question('q', { target: { botId: 'quiet-bot' } }))).toBe(false)
    expect(host.admits(question('other', { target: { botId: 'other-bot' } }))).toBe(true)
    night.now = at(ZONE, DAY, '13:00')
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
  })

  it('shows what they would have changed while holding is off', async () => {
    const goals = GoalStore.open(night.profile.goals)
    madeGoal(goals, {
      botId: 'quiet-bot',
      draft: GoalDraftSchema.parse({
        title: 'Watch releases',
        intent: 'Say when a release is blocked.',
        cadence: { quiet: { from: '11:00', to: '13:00' } }
      })
    })
    goals.dispose()
    night.now = NOON
    night.settings = ATTENTION_SETTINGS_DEFAULTS
    const host = await night.knowing()
    host.went(question('quiet', { target: { botId: 'quiet-bot' } }), 'phone')
    host.went(question('other', { target: { botId: 'other-bot' } }), 'phone')
    host.went(question('asked', { ownerAsked: true, target: { botId: 'quiet-bot' } }), 'phone')
    host.went(question('yes', { category: 'approvals', target: { botId: 'quiet-bot' } }), 'phone')
    night.now++
    expect((await host.view()).preview).toMatchObject({ alerts: 4, held: 1 })
  })
})

describe('forgetting', () => {
  it('holds nothing more by what was known, and still gives out what waits', async () => {
    const host = await night.knowing()
    host.admits(question())
    await host.forget()
    expect(night.store.state().profile).toBeNull()
    expect(host.admits(question('later'))).toBe(true)
    await host.tick()
    expect(night.wakes()).toHaveLength(1)
    expect(await host.view()).toMatchObject({ learnedSince: NIGHT, profile: null })
    // Nor does it come back with the next start.
    const again = night.restart()
    night.now = NIGHT + DAY_MS
    await again.tick()
    expect(again.admits(question('next'))).toBe(true)
  })
})

describe('counting', () => {
  const counted = async (host: AttentionHost) => {
    night.now++
    return (await host.view()).preview.alerts
  }

  it('takes one alert once, though a window and the phones both tell of it', async () => {
    const host = await night.knowing()
    host.went(question(), 'banner')
    host.went(question(), 'phone')
    expect(await counted(host)).toBe(1)
  })

  it('takes note of by when it had to be told, which shows it could not have waited', async () => {
    const host = await night.knowing()
    const deadlineAt = NIGHT + 24 * HOUR
    host.went(question('usual', { deadlineAt }), 'banner')
    host.went(question('sooner', { deadlineAt, tellBy: NIGHT }), 'banner')
    night.now++
    expect((await host.view()).preview).toMatchObject({ alerts: 2, held: 1 })
  })

  it('leaves out what only reached a phone that kept still', async () => {
    const host = await night.knowing()
    night.away = false
    host.went(question('phone'), 'phone')
    host.went(question('banner'), 'banner')
    expect(await counted(host)).toBe(1)
  })

  it('stops with learning, as reading does', async () => {
    night.settings = { ...night.settings, learning: false }
    night.livedHere(42)
    const host = night.start()
    host.went(question(), 'banner')
    expect(await counted(host)).toBe(0)
    expect((await host.view()).profile).toBeNull()
  })
})
