// The two ways an alert that waited goes out, each on its own: what one of them took is never sent there
// again, and what the other could not take is tried again there alone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at } from '../../shared/attention/rhythm.test-fixture'
import type { AlertChannel, AlertOutcome, AttentionAlert } from './attention-alert'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  cardIds,
  DAY,
  HOUR,
  MINUTE,
  MORNING,
  question,
  ZONE,
  type AttentionNight
} from './attention-night.test-fixture'

const FIVE = at(ZONE, DAY, '05:00')
const RUNS_OUT = MORNING + 2 * HOUR
const NOWHERE = { desktop: false, phone: false }

let night: AttentionNight
/** What becomes of a banner here, and of a push. */
let ways: Record<AlertChannel, AlertOutcome>
beforeEach(() => {
  night = attentionNight()
  ways = { desktop: 'sent', phone: 'sent' }
  night.send = async (notices, by) => {
    night.gaveOut(notices, by)
    return ways[by]
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  night.dispose()
})

const told = (): number[] => [night.sent.length, night.pushed.length]
/** Since when somebody has each of what is on the cards, as the disk has it. */
const hadSince = (): (number | undefined)[] =>
  night.store.state().wakes.flatMap(({ alerts }) => alerts.map(({ announcedAt }) => announcedAt))
const nextMinute = async (host: AttentionHost): Promise<void> => {
  night.now += MINUTE
  await host.tick()
}

/** These are on a morning's card, the app starts again, and every way out works just as the first of them
 *  runs out. */
async function restartsUntilItRunsOut(...also: AttentionAlert[]): Promise<void> {
  const host = await night.knowing()
  for (const alert of [question('first', { deadlineAt: RUNS_OUT }), ...also]) {
    expect(await host.admits(alert)).toBe(false)
  }
  night.now = MORNING
  await host.tick()
  expect(told()).toEqual([1, 1])
  const again = night.restart()
  ways = { desktop: 'sent', phone: 'sent' }
  night.now = RUNS_OUT
  await again.tick()
  await nextMinute(again)
  expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
}

describe.each([
  ['the banner', 'desktop', 'phone'],
  ['the push', 'phone', 'desktop']
] as const)('when only %s went out', (_, went, missed) => {
  const once = (tries: number): number[] => (went === 'desktop' ? [1, tries] : [tries, 1])
  beforeEach(() => {
    ways[missed] = 'failed'
  })

  it('a morning’s card is told by the other way alone, over a restart too', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.now = MORNING
    await host.tick()
    expect(told()).toEqual([1, 1])
    expect(night.store.state().wakes).toMatchObject([{ due: { ...NOWHERE, [missed]: true } }])
    await nextMinute(host)
    expect(told()).toEqual(once(2))
    const again = night.restart()
    await nextMinute(again)
    expect(told()).toEqual(once(3))
    ways[missed] = 'sent'
    await nextMinute(again)
    await nextMinute(again)
    await nextMinute(night.restart())
    expect(told()).toEqual(once(4))
    expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE, alerts: [{ id: 'q' }] }])
  })

  it('one that goes out alone waits for the other way, and is on no card after it', async () => {
    const host = await night.knowing()
    await host.admits(question('urgent', { deadlineAt: FIVE }))
    night.now = FIVE - HOUR
    await host.tick()
    expect(told()).toEqual([1, 1])
    expect(night.store.state().waiting).toMatchObject([
      { id: 'urgent', to: { ...NOWHERE, [missed]: true } }
    ])
    const again = night.restart()
    await nextMinute(again)
    expect(told()).toEqual(once(2))
    ways[missed] = 'sent'
    await nextMinute(again)
    await nextMinute(again)
    expect(told()).toEqual(once(3))
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('one that went out alone is on its card for the other way only, though that is not on disk', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    await host.admits(question('urgent', { deadlineAt: MORNING + 30 * MINUTE }))
    night.broken.add('delivered')
    night.now = MORNING - 30 * MINUTE
    await host.tick()
    expect(told()).toEqual([1, 1])
    expect(night.store.state().waiting).toMatchObject([{ to: { desktop: true, phone: true } }])
    night.now = MORNING
    await host.tick()
    expect(told()).toEqual(once(2))
    expect(await cardIds(host)).toEqual(['urgent'])
    night.broken.clear()
    ways[missed] = 'sent'
    await nextMinute(host)
    await nextMinute(host)
    expect(told()).toEqual(once(3))
    expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
  })

  it('it is not told by the other way once it was answered', async () => {
    const host = await night.knowing()
    await host.admits(question('urgent', { deadlineAt: FIVE }))
    night.now = FIVE - HOUR
    await host.tick()
    host.settle(({ id }) => id === 'urgent')
    await nextMinute(host)
    expect(told()).toEqual([1, 1])
    expect(night.store.state().waiting).toEqual([])
  })

  it('the other way is given up on when it runs out, and makes no card of what was shown', async () => {
    const host = await night.knowing()
    await host.admits(question('urgent', { deadlineAt: FIVE }))
    for (const now of [FIVE - HOUR, FIVE - MINUTE, FIVE, FIVE + MINUTE, MORNING]) {
      night.now = now
      await host.tick()
    }
    expect(told()).toEqual(once(2))
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('the other way is not told once it ran out, though quiet ends just then', async () => {
    const host = await night.knowing()
    await host.admits(question('urgent', { deadlineAt: MORNING }))
    for (const now of [MORNING - HOUR, MORNING - MINUTE]) {
      night.now = now
      await host.tick()
    }
    ways[missed] = 'sent'
    night.now = MORNING
    await host.tick()
    expect(told()).toEqual(once(2))
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('the other way is told nothing of a card that ran out, over a restart too', async () => {
    await restartsUntilItRunsOut(question('second', { deadlineAt: RUNS_OUT }))
    expect(told()).toEqual([1, 1])
  })

  it('the other way is told what is left of a card, over a restart too', async () => {
    await restartsUntilItRunsOut(question('second', { deadlineAt: RUNS_OUT + MINUTE }))
    expect(told()).toEqual(once(2))
    const { body } = (missed === 'phone' ? night.pushed : night.sent).at(-1)!
    expect(body).toBe('Which one for second?')
  })

  describe.each([
    ['as the app runs on', false],
    ['over a restart', true]
  ])('of a card whose alerts each go one way, %s', (_, restarts) => {
    const ONLY = { went: { ...NOWHERE, [went]: true }, missed: { ...NOWHERE, [missed]: true } }

    /** What is on it in the morning, until the other way is back just as these run out. */
    async function untilTheyRunOut(...alerts: AttentionAlert[]): Promise<string[]> {
      let host = await night.knowing()
      for (const alert of alerts) {
        await host.admits(alert)
      }
      night.now = MORNING
      await host.tick()
      expect(told()).toEqual([1, 1])
      host = restarts ? night.restart() : host
      ways[missed] = 'sent'
      night.now = RUNS_OUT
      night.sent.length = 0
      night.pushed.length = 0
      await host.tick()
      await nextMinute(host)
      expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
      expect((went === 'phone' ? night.pushed : night.sent).length).toBe(0)
      return (missed === 'phone' ? night.pushed : night.sent).map(({ body }) => body)
    }

    it('the other way is still told what nobody has, though that ran out', async () => {
      const late = await untilTheyRunOut(
        question('had', { to: ONLY.went }),
        question('unheard', { to: ONLY.missed, deadlineAt: RUNS_OUT })
      )
      expect(late).toEqual(['Which one for unheard?'])
      expect(hadSince()).toEqual([MORNING, RUNS_OUT])
    })

    it('the other way is told nothing of what both tell, beside what nobody has', async () => {
      const late = await untilTheyRunOut(
        question('both', { deadlineAt: RUNS_OUT }),
        question('had', { to: ONLY.went, deadlineAt: RUNS_OUT }),
        question('unheard', { to: ONLY.missed, deadlineAt: RUNS_OUT })
      )
      expect(late).toEqual(['Which one for unheard?'])
    })
  })

  describe.each([
    ['as the app runs on', false],
    ['over a restart', true]
  ])('of one that went out alone, %s', (_, restarts) => {
    const since = (host: AttentionHost): AttentionHost => (restarts ? night.restart() : host)
    /** When one that runs out half an hour into the morning goes out alone. */
    const BEFORE = MORNING - 30 * MINUTE
    const LATER = MORNING + 30 * MINUTE

    it('the other way is told nothing when it is back just as that runs out', async () => {
      let host = await night.knowing()
      await host.admits(question('urgent', { deadlineAt: FIVE }))
      night.now = FIVE - HOUR
      await host.tick()
      host = since(host)
      night.now = FIVE - MINUTE
      await host.tick()
      expect(told()).toEqual(once(2))
      host = since(host)
      ways[missed] = 'sent'
      night.now = FIVE
      await host.tick()
      await nextMinute(host)
      expect(told()).toEqual(once(2))
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    it('the other way is told nothing once fourteen hours passed since then', async () => {
      let host = await night.knowing()
      await host.admits(question('urgent', { tellBy: FIVE, deadlineAt: FIVE + 48 * HOUR }))
      night.now = FIVE
      await host.tick()
      expect(told()).toEqual([1, 1])
      host = since(host)
      ways[missed] = 'sent'
      night.now = FIVE + 14 * HOUR
      await host.tick()
      expect(told()).toEqual([1, 1])
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    /** It goes on a card with these in the morning, and the other way is back just as it runs out. */
    async function runsOutOnCard(...beside: AttentionAlert[]): Promise<void> {
      let host = await night.knowing()
      for (const alert of [question('urgent', { deadlineAt: LATER }), ...beside]) {
        await host.admits(alert)
      }
      night.now = BEFORE
      await host.tick()
      host = since(host)
      night.now = MORNING
      await host.tick()
      expect(await cardIds(host)).toContain('urgent')
      host = since(host)
      ways[missed] = 'sent'
      night.now = LATER
      night.sent.length = 0
      night.pushed.length = 0
      await host.tick()
      await nextMinute(host)
      expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
    }

    it('a card for the other way tells nothing of it once it ran out', async () => {
      await runsOutOnCard()
      expect(told()).toEqual([0, 0])
    })

    it('a card for the other way tells only of what is left beside it', async () => {
      await runsOutOnCard(question('second', { to: { ...NOWHERE, [missed]: true } }))
      const late = missed === 'phone' ? night.pushed : night.sent
      expect(late.map(({ body }) => body)).toEqual(['Which one for second?'])
      expect(told()).toEqual(missed === 'phone' ? [0, 1] : [1, 0])
    })
  })

  it('the other way is not told of a card after fourteen hours', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.now = MORNING
    await host.tick()
    night.now = MORNING + 14 * HOUR - MINUTE
    await host.tick()
    expect(told()).toEqual(once(2))
    ways[missed] = 'sent'
    await nextMinute(host)
    await nextMinute(host)
    expect(told()).toEqual(once(2))
    expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE, alerts: [{ id: 'q' }] }])
  })
})

it.each([
  ['could not go out', 'failed', [2, 2]],
  ['had nobody to go to', 'none', [1, 1]]
] as const)('counts a card as told to nobody while its banner %s', async (_, outcome, tries) => {
  ways = { desktop: outcome, phone: outcome }
  const host = await night.knowing()
  await host.admits(question('first', { deadlineAt: RUNS_OUT }))
  night.now = MORNING
  await host.tick()
  expect(hadSince()).toEqual([undefined])
  const again = night.restart()
  night.now = RUNS_OUT
  await again.tick()
  expect(told()).toEqual(tries)
  expect(hadSince()).toEqual([undefined])
})

it('still tells all of a card that ran out before anybody had it, over a restart too', async () => {
  ways = { desktop: 'failed', phone: 'failed' }
  await restartsUntilItRunsOut(question('second'))
  expect(told()).toEqual([2, 2])
  for (const way of [night.sent, night.pushed]) {
    expect(way.at(-1)?.body).toBe('2 alerts waited for you')
  }
})

it.each([
  ['as the app runs on', false],
  ['over a restart', true]
])(
  'tells all of one that ran out before anybody had it, though not what is beside it, %s',
  async (_, restarts) => {
    const { send } = night
    let isBack = false
    // Nobody takes anything but the first, and that only here.
    night.send = async (notices, by, took) => {
      const outcome = await send(notices, by, took)
      return isBack || (by === 'desktop' && notices[0]?.id === 'had') ? outcome : 'failed'
    }
    const deadlineAt = MORNING + 30 * MINUTE
    let host = await night.knowing()
    await host.admits(question('had', { deadlineAt }))
    await host.admits(question('unheard', { deadlineAt }))
    for (const now of [MORNING - 30 * MINUTE, MORNING]) {
      night.now = now
      await host.tick()
    }
    expect(await cardIds(host)).toEqual(['had', 'unheard'])
    host = restarts ? night.restart() : host
    isBack = true
    night.now = deadlineAt
    night.sent.length = 0
    night.pushed.length = 0
    await host.tick()
    await nextMinute(host)
    for (const way of [night.sent, night.pushed]) {
      expect(way.map(({ body }) => body)).toEqual(['Which one for unheard?'])
    }
  }
)

it('takes a way out that breaks as one that failed', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const host = await night.knowing()
  await host.admits(question())
  night.now = MORNING
  const { send } = night
  night.send = (notices, by, took) => {
    if (by === 'phone') {
      throw new Error('No push service')
    }
    return send(notices, by, took)
  }
  await host.tick()
  expect(warned).toHaveBeenCalledOnce()
  night.send = send
  await nextMinute(host)
  expect(told()).toEqual([1, 1])
  expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE }])
})

it('keeps one nobody took for as long as it may wait, and then puts it on a card', async () => {
  ways = { desktop: 'failed', phone: 'failed' }
  const host = await night.knowing()
  await host.admits(question('urgent', { deadlineAt: FIVE }))
  night.now = FIVE + HOUR
  await host.tick()
  expect(night.store.state()).toMatchObject({ waiting: [{ id: 'urgent' }], wakes: [] })
  night.now += 14 * HOUR
  await host.tick()
  expect(await cardIds(host)).toEqual(['urgent'])
})

it('tries a card’s banner that nobody took once more after fourteen hours, and then stops', async () => {
  ways = { desktop: 'failed', phone: 'failed' }
  const host = await night.knowing()
  await host.admits(question())
  night.now = MORNING
  await host.tick()
  night.now = MORNING + 14 * HOUR
  await host.tick()
  expect(told()).toEqual([2, 2])
  await nextMinute(host)
  expect(told()).toEqual([2, 2])
  expect(night.store.state().wakes).toMatchObject([{ due: NOWHERE, alerts: [{ id: 'q' }] }])
})

it('sends nothing twice while it is on its way, and keeps no other alert waiting for it', async () => {
  let arrive: (outcome: AlertOutcome) => void = () => undefined
  const { send } = night
  night.send = (notices, by, took) => {
    void send(notices, by, took)
    return by === 'phone' ? new Promise((resolve) => (arrive = resolve)) : 'sent'
  }
  const host = await night.knowing()
  await host.admits(question('first', { deadlineAt: FIVE }))
  night.now = FIVE - HOUR
  const ticks = [host.tick(), host.tick()]
  await vi.waitFor(() => expect(told()).toEqual([1, 1]))
  expect(await host.admits(question('second'))).toBe(false)
  expect((await host.view()).waiting.map(({ id }) => id)).toEqual(['first', 'second'])
  expect(told()).toEqual([1, 1])
  arrive('sent')
  await Promise.all(ticks)
  expect(night.store.state().waiting.map(({ id }) => id)).toEqual(['second'])
})
