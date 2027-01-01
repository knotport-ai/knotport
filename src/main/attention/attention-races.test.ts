// Alerts that come, change or are answered while the host waits for its disk or for someone else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { at } from '../../shared/attention/rhythm.test-fixture'
import type { AttentionAlert } from './attention-alert'
import type { AttentionHost } from './attention-host'
import {
  answered,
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
const BOTH = { desktop: true, phone: true }

let night: AttentionNight
beforeEach(() => {
  night = attentionNight()
})
afterEach(() => {
  vi.restoreAllMocks()
  night.dispose()
})
const quietly = (): void => void vi.spyOn(console, 'warn').mockImplementation(() => undefined)

describe('the same alert, twice on its way to the disk', () => {
  const first = question('q', { title: 'First' })
  const second = question('q', { title: 'Second' })

  it('keeps the later one when the earlier could not be written', async () => {
    quietly()
    const host = await night.knowing()
    const { fail, reached } = night.holdsUp('hold')
    const earlier = host.admits(first)
    await reached
    expect(await host.admits(second)).toBe(false)
    fail()
    // Its owner hears of it from what waits, so neither goes out now.
    expect(await earlier).toBe(false)
    await vi.waitFor(() => expect(night.store.state().waiting).toMatchObject([{ title: 'Second' }]))
    night.now = MORNING
    await host.tick()
    expect((await host.card())?.alerts).toMatchObject([{ title: 'Second' }])
  })

  describe.each([
    ['would not take it', () => void night.broken.add('hold')],
    ['took it and could not say so', () => night.losesAnswers('hold')]
  ])('of which the disk has the earlier one, and %s', (_, breaks) => {
    let host: AttentionHost
    beforeEach(async () => {
      quietly()
      host = await night.knowing()
      expect(await host.admits(first)).toBe(false)
      breaks()
      expect(await host.admits(second)).toBe(true)
      await answered()
    })

    /** What waits under its id, as this process and the disk have it. */
    async function waits(): Promise<Pick<AttentionAlert, 'title' | 'to'>[]> {
      await answered()
      const onDisk = night.store.state().waiting.map(({ title, to }) => ({ title, to }))
      expect([host.find('q')].filter(Boolean)).toMatchObject(onDisk)
      return onDisk
    }

    it('keeps that until the later one, which goes out instead, got there', async () => {
      expect(await waits()).toEqual([{ title: 'First', to: BOTH }])
      host.went(second, 'banner', Promise.resolve('sent'))
      expect(await waits()).toEqual([])
      night.now = MORNING
      await host.tick()
      expect([night.sent, night.pushed]).toEqual([[], []])
    })

    it.each([
      ['as the app runs on', false],
      ['over a restart', true]
    ])('tells of that when the later one got nowhere either, %s', async (__, restarts) => {
      host.went(second, 'phone', Promise.resolve('failed'))
      expect(await waits()).toEqual([{ title: 'First', to: BOTH }])
      host = restarts ? night.restart() : host
      night.now = MORNING
      await host.tick()
      await host.tick()
      expect([night.sent, night.pushed]).toMatchObject([[{ body: 'First' }], [{ body: 'First' }]])
      expect(await cardIds(host)).toEqual(['q'])
    })

    it.each([
      ['as the app runs on', false],
      ['over a restart', true]
    ])(
      'tells only the phones of that when the later one was shown here, %s',
      async (__, restarts) => {
        host.went(second, 'banner', Promise.resolve('failed'))
        expect(await waits()).toEqual([{ title: 'First', to: PHONE }])
        host = restarts ? night.restart() : host
        night.now = MORNING
        await host.tick()
        expect([night.sent, night.pushed]).toMatchObject([[], [{ body: 'First' }]])
      }
    )
  })

  it('lets it out when neither could be written', async () => {
    quietly()
    const host = await night.knowing()
    const { fail, reached } = night.holdsUp('hold')
    const earlier = host.admits(first)
    await reached
    night.broken.add('hold')
    const later = host.admits(second)
    fail()
    expect([await earlier, await later]).toEqual([true, true])
    expect((await host.view()).waiting).toEqual([])
  })

  it('is written with a greater version each time, over a restart and a clock set back', async () => {
    const host = await night.knowing()
    await host.admits(first)
    const { version } = night.store.state().waiting[0]!
    const again = night.restart()
    night.now -= HOUR
    await again.tick()
    await again.admits(second)
    expect(night.store.state().waiting[0]!.version).toBeGreaterThan(version)
  })
})

describe('an alert that waits for one way out, when the disk fails for the other', () => {
  const phone = question('q', { to: PHONE, title: 'For the phone' })
  const desktop = question('q', { to: DESKTOP, title: 'For the desktop' })
  const onDisk = () =>
    night.store.state().waiting.map(({ title, to, version }) => ({ title, to, version }))
  /** What becomes of a write that was held up. */
  const fails = (write: ReturnType<AttentionNight['holdsUp']>): void => write.fail()
  const getsThereUnheard = (write: ReturnType<AttentionNight['holdsUp']>): void => {
    night.losesAnswers('hold')
    write.go()
  }

  /** The morning gives it out by the phone alone, once, whether the app ran on or not. */
  async function reachesThePhoneOnly(host: ReturnType<typeof night.start>): Promise<void> {
    night.now = MORNING
    await host.tick()
    await host.tick()
    expect(night.sent).toEqual([])
    expect(night.pushed).toMatchObject([{ body: 'For the phone' }])
  }

  it.each([
    ['would not take it', () => void night.broken.add('hold')],
    [
      'took it and could not say so',
      () => {
        night.after.hold = () => {
          throw new Error('The answer was lost')
        }
      }
    ]
  ])('waits on for the phone when the disk %s', async (_, breaks) => {
    quietly()
    const host = await night.knowing()
    expect(await host.admits(phone)).toBe(false)
    const before = onDisk()
    breaks()
    night.now += MINUTE
    expect(await host.admits(desktop)).toBe(true)
    await answered()
    expect(onDisk()).toEqual(before)
    expect([host.find('q')]).toMatchObject(before)
    await reachesThePhoneOnly(host)
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [{ due: { phone: false } }] })
  })

  it('is still there for the phone after a restart', async () => {
    quietly()
    const host = await night.knowing()
    await host.admits(phone)
    night.broken.add('hold')
    expect(await host.admits(desktop)).toBe(true)
    await answered()
    await reachesThePhoneOnly(night.restart())
  })

  describe.each([
    ['as the app runs on', false],
    ['over a restart', true]
  ])('and somebody had the other one all the same, %s', (_, restarts) => {
    const deadlineAt = MORNING + 90 * MINUTE
    const nothingIsTold = async (host: AttentionHost, by = deadlineAt): Promise<void> => {
      await answered()
      const again = restarts ? night.restart() : host
      night.now = by
      await again.tick()
      expect([night.sent, night.pushed]).toEqual([[], []])
    }

    it('is kept from the phone once it ran out', async () => {
      quietly()
      const host = await night.knowing()
      await host.admits({ ...phone, deadlineAt })
      night.broken.add('hold')
      expect(await host.admits(desktop)).toBe(true)
      host.went(desktop, 'banner')
      await nothingIsTold(host)
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    it('is kept from here once it ran out when only one phone had the other', async () => {
      quietly()
      const host = await night.knowing()
      await host.admits({ ...desktop, deadlineAt })
      night.broken.add('hold')
      const again = question('q', { to: PHONE, tryOf: 'again' })
      expect(await host.admits(again)).toBe(true)
      night.pushedSince = ({ tryOf }) => (tryOf === 'again' ? night.now : undefined)
      host.went(again, 'phone', Promise.resolve('failed'))
      await nothingIsTold(host)
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    })

    it.each([
      ['which was known as that came', true, 'sent'],
      ['which only its push could say', false, 'failed']
    ] as const)(
      'is kept from here fourteen hours after one phone first had the other, %s',
      async (__, isKnown, pushed) => {
        quietly()
        const host = await night.knowing()
        await host.admits(desktop)
        night.broken.add('hold')
        const again = question('q', { to: PHONE, tryOf: 'again' })
        const since = (known: boolean) => () => (known ? MORNING - 14 * HOUR : undefined)
        night.pushedSince = since(isKnown)
        expect(await host.admits(again)).toBe(true)
        night.pushedSince = since(!isKnown)
        host.went(again, 'phone', Promise.resolve(pushed))
        await nothingIsTold(host, MORNING)
        expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
      }
    )

    it('is kept from the phone on a card too', async () => {
      const host = await onCard({ deadlineAt })
      night.broken.add('hold')
      expect(await host.admits(desktop)).toBe(true)
      host.went(desktop, 'banner')
      await nothingIsTold(host)
      expect(night.store.state().wakes).toMatchObject([{ due: { phone: false } }])
    })
  })

  it('waits on when both were on their way to the disk at once', async () => {
    quietly()
    const host = await night.knowing()
    const first = night.holdsUp('hold')
    const forPhone = host.admits(phone)
    await first.reached
    const second = night.holdsUp('hold')
    const forDesktop = host.admits(desktop)
    await second.reached
    second.fail()
    await answered()
    // Nothing is taken back before it is known what the first one came to.
    expect(host.find('q')).toMatchObject({ to: { desktop: true, phone: true } })
    first.go()
    expect([await forPhone, await forDesktop]).toEqual([false, true])
    await answered()
    expect(onDisk()).toMatchObject([{ title: 'For the phone', to: PHONE }])
    await reachesThePhoneOnly(host)
  })

  it('waits on however often the other one fails', async () => {
    quietly()
    const host = await night.knowing()
    await host.admits(phone)
    const first = night.holdsUp('hold')
    const once = host.admits(desktop)
    await first.reached
    night.broken.add('hold')
    const twice = host.admits(question('q', { to: DESKTOP, title: 'For the desktop again' }))
    first.fail()
    expect([await once, await twice]).toEqual([true, true])
    await answered()
    expect(onDisk()).toMatchObject([{ title: 'For the phone', to: PHONE }])
    await reachesThePhoneOnly(host)
  })

  it('goes out both ways when neither was written, each by its own sender', async () => {
    quietly()
    const host = await night.knowing()
    const first = night.holdsUp('hold')
    const forPhone = host.admits(phone)
    await first.reached
    night.broken.add('hold')
    const forDesktop = host.admits(desktop)
    first.fail()
    expect([await forPhone, await forDesktop]).toEqual([true, true])
    await answered()
    expect(onDisk()).toEqual([])
    expect(host.find('q')).toBeUndefined()
  })

  it('waits for both when the later one was written, though the first was not', async () => {
    quietly()
    const host = await night.knowing()
    const first = night.holdsUp('hold')
    const forPhone = host.admits(phone)
    await first.reached
    expect(await host.admits(desktop)).toBe(false)
    first.fail()
    expect(await forPhone).toBe(false)
    await answered()
    expect(onDisk()).toMatchObject([{ to: { desktop: true, phone: true } }])
  })

  /** The phone could not be reached with its card, and quiet began again. */
  async function onCard(
    over: Partial<AttentionAlert> = {}
  ): Promise<ReturnType<typeof night.start>> {
    quietly()
    const host = await night.knowing()
    await host.admits({ ...phone, ...over })
    night.now = MORNING
    const { send } = night
    night.send = () => 'failed'
    await host.tick()
    night.send = send
    night.settings = { ...night.settings, doNotDisturbUntil: MORNING + 2 * HOUR }
    return host
  }

  it.each([
    ['would not take it', fails],
    ['took it and could not say so', getsThereUnheard]
  ])('stays on its card, whose push is still to go out, when the disk %s', async (_, comesTo) => {
    const host = await onCard()
    const before = night.store.state().wakes
    const write = night.holdsUp('hold')
    const goes = host.admits(desktop)
    comesTo(write)
    expect(await goes).toBe(true)
    await answered()
    expect((await host.card())?.alerts).toMatchObject([{ title: 'For the phone' }])
    expect(before).toMatchObject([{ due: PHONE, alerts: [{ title: 'For the phone' }] }])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: before })
    const restarted = night.restart()
    await restarted.tick()
    await restarted.tick()
    expect([night.sent, night.pushed]).toMatchObject([[], [{ body: 'For the phone' }]])
  })

  it('stays on its card when that is read while the other is on its way to the disk', async () => {
    await onCard()
    const { wakes } = night.store.state()
    const host = night.restart()
    const write = night.holdsUp('hold')
    let goes: true | Promise<boolean> = true
    night.after.state = () => {
      delete night.after.state
      goes = host.admits(desktop)
    }
    await host.card()
    write.fail()
    expect(await goes).toBe(true)
    await answered()
    expect(await cardIds(host)).toEqual(['q'])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes })
    await host.tick()
    expect([night.sent, night.pushed]).toMatchObject([[], [{ body: 'For the phone' }]])
  })

  it('stays on its card when the owner asks for all that waits meanwhile', async () => {
    const host = await onCard()
    const { wakes } = night.store.state()
    const write = night.holdsUp('hold')
    const goes = host.admits(desktop)
    const giving = night.holdsUp('giveOut')
    const given = host.deliverNow()
    await giving.reached
    write.fail()
    expect(await goes).toBe(true)
    giving.go()
    await given
    expect(night.store.state()).toMatchObject({ waiting: [], wakes })
    expect((await host.card())?.wakes).toEqual(wakes.map(({ id }) => id))
  })

  it('stays on its card beside others there', async () => {
    quietly()
    const host = await night.knowing()
    await host.admits(phone)
    await host.admits(question('other', { to: PHONE }))
    night.now = MORNING
    await host.tick()
    const before = night.store.state().wakes
    night.settings = { ...night.settings, doNotDisturbUntil: MORNING + 2 * HOUR }
    const write = night.holdsUp('hold')
    const goes = host.admits(desktop)
    getsThereUnheard(write)
    expect(await goes).toBe(true)
    await answered()
    expect(night.store.state()).toEqual(expect.objectContaining({ waiting: [], wakes: before }))
    expect((await cardIds(host)).toSorted()).toEqual(['other', 'q'])
  })

  it('takes a push that is still to go out with it when it waits anew', async () => {
    const host = await night.knowing()
    await host.admits(phone)
    night.now = MORNING
    const { send } = night
    night.send = () => 'failed'
    await host.tick()
    night.send = send
    night.settings = { ...night.settings, doNotDisturbUntil: MORNING + 2 * HOUR }
    expect(await host.admits(desktop)).toBe(false)
    const both = { to: { desktop: true, phone: true } }
    expect([host.find('q'), ...onDisk()]).toMatchObject([both, both])
    expect(await host.card()).toBeNull()
    night.now = MORNING + 2 * HOUR
    await host.tick()
    expect([night.sent, night.pushed]).toMatchObject([
      [{ body: 'For the desktop' }],
      [{ body: 'For the desktop' }]
    ])
  })

  it('keeps a push it took from its card when one right after it fails', async () => {
    const host = await onCard()
    const first = night.holdsUp('hold')
    const second = night.holdsUp('hold')
    const again = question('q', { to: DESKTOP, title: 'For the desktop again' })
    const fates = [host.admits(desktop), host.admits(again)]
    first.go()
    await answered()
    second.fail()
    expect(await Promise.all(fates)).toEqual([false, true])
    await answered()
    expect(onDisk()).toMatchObject([{ title: 'For the desktop', to: BOTH }])
    host.went(again, 'banner')
    await answered()
    expect(onDisk()).toMatchObject([{ title: 'For the desktop', to: PHONE }])
    expect([host.find('q')]).toEqual(night.store.state().waiting)
  })

  it('is gone from both when the owner dealt with it meanwhile', async () => {
    quietly()
    const host = await night.knowing()
    await host.admits(phone)
    const { fail, reached } = night.holdsUp('hold')
    const forDesktop = host.admits(desktop)
    await reached
    host.settle(({ id }) => id === 'q')
    fail()
    expect(await forDesktop).toBe(false)
    await answered()
    expect(onDisk()).toEqual([])
  })

  it('waits on for the phone when that was on disk before a start', async () => {
    quietly()
    await (await night.knowing()).admits(phone)
    const host = night.restart()
    night.broken.add('hold')
    // The rules know no night before the store was read, so only the owner's own wish holds it.
    night.settings = { ...night.settings, doNotDisturbUntil: NIGHT + HOUR }
    expect(await host.admits(desktop)).toBe(true)
    await answered()
    expect(host.find('q')).toMatchObject({ title: 'For the phone', to: PHONE })
    expect(onDisk()).toMatchObject([{ title: 'For the phone', to: PHONE }])
  })

  it('is told when quiet ends though the disk could not undo what it was given up on', async () => {
    quietly()
    const host = await night.knowing()
    await host.admits(phone)
    night.after.hold = () => {
      throw new Error('The answer was lost')
    }
    night.broken.add('takeBack')
    expect(await host.admits(desktop)).toBe(true)
    await answered()
    expect(host.find('q')).toMatchObject({ title: 'For the phone', to: PHONE })
    expect(onDisk()).toMatchObject([{ title: 'For the desktop', to: BOTH }])
    night.now = MORNING
    await host.tick()
    await host.tick()
    // Its sender showed it here already.
    expect([night.sent.length, night.pushed.length]).toEqual([0, 1])
    expect(await cardIds(host)).toEqual(['q'])
    expect(night.store.state().wakes).toMatchObject([{ due: { desktop: false, phone: false } }])
  })

  it('is left alone by a fault in the rules', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    await host.admits(phone)
    night.failing = true
    expect(host.admits(desktop)).toBe(true)
    expect(warned).toHaveBeenCalledOnce()
    expect(host.find('q')).toMatchObject({ to: PHONE })
  })
})

describe('an answer that comes at the last moment', () => {
  const FIVE = at(ZONE, DAY, '05:00')

  it('while its card is made, alerts nobody and leaves no card', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.now = MORNING
    night.after.giveOut = () => void night.answered.push('q')
    await host.tick()
    expect([night.sent, night.pushed]).toEqual([[], []])
    expect(await host.card()).toBeNull()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('here, while its card is made, alerts nobody and leaves no card', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.now = MORNING
    night.after.giveOut = () => host.settle(({ id }) => id === 'q')
    await host.tick()
    expect([night.sent, night.pushed]).toEqual([[], []])
    expect(await host.card()).toBeNull()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('is asked for right before anything is told, on a card, alone or once more', async () => {
    const host = await night.knowing()
    const asked: string[][] = []
    let elsewhere: string[] = []
    night.refresh = async (alerts) => {
      asked.push(alerts.map(({ id }) => id))
      night.answered.push(...elsewhere)
    }
    await host.admits(question('alone', { deadlineAt: FIVE }))
    await host.admits(question('carded'))
    await host.admits(question('again'))
    await host.tick()
    expect(asked).toEqual([])

    elsewhere = ['alone']
    night.now = FIVE - HOUR
    await host.tick()
    expect(asked).toEqual([['alone']])
    expect([night.sent, night.pushed]).toEqual([[], []])

    elsewhere = ['carded']
    night.now = MORNING
    night.send = (notices, by) => {
      night.gaveOut(notices, by)
      return by === 'phone' ? 'failed' : 'sent'
    }
    await host.tick()
    expect(asked.at(-1)).toEqual(['carded', 'again'])
    expect(await cardIds(host)).toEqual(['again'])

    // Its push is still to be sent, so it is asked for once more.
    elsewhere = ['again']
    night.now += MINUTE
    await host.tick()
    expect(asked.at(-1)).toEqual(['again'])
    expect([night.sent, night.pushed]).toMatchObject([[{}], [{}]])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('is asked for first also when it comes due while others are asked about', async () => {
    const host = await night.knowing()
    await host.admits(question('first', { deadlineAt: FIVE }))
    await host.admits(question('next', { deadlineAt: FIVE + 1 }))
    const asked: string[][] = []
    night.refresh = async (alerts) => {
      asked.push(alerts.map(({ id }) => id))
      // Asking takes until the next one is due as well, and someone else answers that one.
      night.now = FIVE + 1 - HOUR
      night.answered.push(...(asked.length === 2 ? ['next'] : []))
    }
    night.now = FIVE - HOUR
    await host.tick()
    expect(asked).toEqual([['first']])
    expect(night.sent).toMatchObject([{ id: 'first' }])
    expect(host.find('next')).toBeDefined()
    night.now += MINUTE
    await host.tick()
    expect(asked).toEqual([['first'], ['next']])
    expect(night.sent).toHaveLength(1)
  })

  it('is asked for first also when it comes anew while it is asked about', async () => {
    const host = await night.knowing()
    await host.admits(question('q', { title: 'First', deadlineAt: FIVE }))
    const asked: string[] = []
    let waits: true | Promise<boolean> = true
    night.refresh = async (alerts) => {
      asked.push(...alerts.map(({ title }) => title))
      if (asked.length === 1) {
        night.settings = { ...night.settings, doNotDisturbUntil: night.now + MINUTE }
        waits = host.admits(question('q', { title: 'Asked again', deadlineAt: NOON }))
        night.settings = { ...night.settings, doNotDisturbUntil: null }
        await waits
        night.now = MORNING
      }
    }
    night.now = FIVE - HOUR
    await host.tick()
    expect(await waits).toBe(false)
    expect([asked, night.sent]).toEqual([['First'], []])
    await host.tick()
    expect(asked).toEqual(['First', 'Asked again'])
    expect(await cardIds(host)).toEqual(['q'])
  })

  it('leaves what comes while the owner is given the rest for its own time', async () => {
    const host = await night.knowing()
    await host.admits(question('here'))
    await host.admits(question('again', { title: 'First' }))
    night.refresh = async () => {
      expect(await host.admits(question('new'))).toBe(false)
      expect(await host.admits(question('again', { title: 'Asked again' }))).toBe(false)
    }
    await host.deliverNow()
    expect(await cardIds(host)).toEqual(['here'])
    expect(host.find('again')).toMatchObject({ title: 'Asked again' })
    expect(
      night.store
        .state()
        .waiting.map(({ id }) => id)
        .toSorted()
    ).toEqual(['again', 'new'])
  })

  it('is asked for before the owner is given what waits', async () => {
    const host = await night.knowing()
    await host.admits(question())
    night.refresh = async () => void night.answered.push('q')
    await host.deliverNow()
    expect(await host.card()).toBeNull()
  })

  it('counts at once, before a minute is over', async () => {
    const host = await night.knowing()
    await host.admits(question('one'))
    await host.admits(question('two', { deadlineAt: FIVE }))
    host.settle(({ id }) => id === 'one')
    expect(host.find('one')).toBeUndefined()
    await vi.waitFor(() => expect(night.store.state().waiting.map(({ id }) => id)).toEqual(['two']))
  })

  it('takes nothing with it when the disk can’t take note of it', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = await night.knowing()
    await host.admits(question('one'))
    night.broken.add('settle')
    // Whoever approved it hears of no fault in here.
    expect(host.settle(({ id }) => id === 'one')).toBeUndefined()
    await vi.waitFor(() => expect(warned).toHaveBeenCalledOnce())
    night.now = MORNING
    await host.tick()
    expect([night.sent, night.pushed]).toEqual([[], []])
  })

  it('leaves alone what came anew after it', async () => {
    const host = await night.knowing()
    await host.admits(question('q', { title: 'First' }))
    const { go, reached } = night.holdsUp('settle')
    host.settle(({ id }) => id === 'q')
    await reached
    night.now = NIGHT + MINUTE
    expect(await host.admits(question('q', { title: 'Asked again' }))).toBe(false)
    go()
    night.now = MORNING
    await host.tick()
    expect((await host.card())?.alerts).toMatchObject([{ title: 'Asked again' }])
  })
})

it('is on a card although nobody heard of the first one that was made of it', async () => {
  quietly()
  const host = await night.knowing()
  await host.admits(question('early'))
  night.now = MORNING
  await host.tick()
  night.settings = { ...night.settings, doNotDisturbUntil: MORNING + HOUR }
  await host.admits(question())
  night.now = MORNING + HOUR
  night.after.giveOut = () => {
    delete night.after.giveOut
    throw new Error('The answer was lost')
  }
  await host.tick().catch(() => undefined)
  expect(night.sent).toHaveLength(1)
  night.now += MINUTE
  await host.tick()
  expect(night.sent.slice(1)).toMatchObject([{ body: 'Which one for q?' }])
  expect(night.pushed.slice(1)).toMatchObject([{ body: 'Which one for q?' }])
  expect(await cardIds(host)).toEqual(['early', 'q'])
  const { waiting, wakes } = night.store.state()
  expect(waiting).toEqual([])
  expect(wakes.map(({ due, alerts }) => [due, alerts.map(({ id }) => id)])).toEqual([
    [{ desktop: false, phone: false }, ['early']],
    [{ desktop: false, phone: false }, ['q']]
  ])
})

it('lets news wait anew that comes while a card is made of what it was before', async () => {
  const host = await night.knowing()
  await host.admits(question('q', { title: 'First' }))
  await host.admits(question('other'))
  night.now = MORNING
  let waits: true | Promise<boolean> = true
  // The owner wants quiet again at that very moment.
  night.after.giveOut = () => {
    delete night.after.giveOut
    night.settings = { ...night.settings, doNotDisturbUntil: MORNING + 2 * HOUR }
    waits = host.admits(question('q', { title: 'Asked again' }))
  }
  await host.tick()
  expect(await waits).toBe(false)
  expect(host.find('q')).toMatchObject({ title: 'Asked again', reason: 'do_not_disturb' })
  expect(await cardIds(host)).toEqual(['other'])
  night.now = MORNING + 2 * HOUR
  await host.tick()
  expect(await cardIds(host)).toEqual(['other', 'q'])
})
