// Alerts that come before the host has what its disk had from an earlier start, or just as it reads that.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import {
  answered,
  attentionNight,
  cardIds,
  HOUR,
  MINUTE,
  NIGHT,
  NOON,
  question,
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

describe('an alert that comes while the store is first read', () => {
  beforeEach(async () => {
    night.now = NOON
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
    const host = night.start()
    await host.tick()
    await host.admits(question('old', { to: DESKTOP, title: 'As it was' }))
    night.now += MINUTE
  })

  /** What a host that is reading the store hears, right after that read was made. */
  async function during(hear: (host: ReturnType<typeof night.restart>) => void) {
    const host = night.restart()
    night.after.state = () => {
      delete night.after.state
      hear(host)
    }
    await host.tick()
    return host
  }

  it('waits beside what was there, here and on disk', async () => {
    const host = await during((reading) => void reading.admits(question('new')))
    expect((await host.view()).waiting.map(({ id }) => id).toSorted()).toEqual(['new', 'old'])
    expect(night.store.state().waiting.map(({ id }) => id)).toEqual(['old', 'new'])
    night.now = NOON + 2 * HOUR
    await host.tick()
    expect((await cardIds(host)).toSorted()).toEqual(['new', 'old'])
    expect(night.wakes()).toHaveLength(1)
  })

  it('takes one off the card it was on', async () => {
    await night.restart().deliverNow()
    const host = await during((reading) => void reading.admits(question('old')))
    expect(await host.card()).toBeNull()
    expect(night.store.state()).toMatchObject({ waiting: [{ id: 'old' }], wakes: [] })
  })

  const breaks = {
    'could not be read': () => void night.broken.add('state'),
    'would not take it': () => void night.broken.add('hold'),
    'took it and could not say so': () => night.losesAnswers('hold')
  }
  it.each(Object.entries(breaks))(
    'goes out, and waits no more, when the disk %s',
    async (_, breaksDown) => {
      quietly()
      const { waiting } = night.store.state()
      const host = night.restart()
      breaksDown()
      expect(await host.admits(question('new'))).toBe(true)
      night.broken.clear()
      expect((await host.view()).waiting.map(({ id }) => id)).toEqual(['old'])
      expect(night.store.state()).toMatchObject({ waiting, wakes: [] })
    }
  )

  describe('for the same way as one that waits there, when the disk could not be read', () => {
    const waits = question('old', { to: BOTH, title: 'As it was' })
    const again = question('old', { to: BOTH, title: 'As it is' })
    let host: ReturnType<typeof night.restart>

    beforeEach(async () => {
      quietly()
      await night.restart().admits(waits)
      host = night.restart()
      night.broken.add('state')
      expect(await host.admits(again)).toBe(true)
    })

    /** What waits, here and on disk, and what is told of it once quiet ends. */
    async function leaves(to: typeof BOTH): Promise<void> {
      night.broken.clear()
      await host.tick()
      const { waiting } = night.store.state()
      expect(waiting).toMatchObject(
        to.desktop || to.phone ? [{ title: 'As it was', to, heldAt: NOON }] : []
      )
      expect([host.find('old')].filter(Boolean)).toEqual(waiting)
      night.now = NOON + 2 * HOUR
      await host.tick()
      const body = 'As it was'
      expect([night.sent, night.pushed]).toMatchObject([
        to.desktop ? [{ body }] : [],
        to.phone ? [{ body }] : []
      ])
    }

    it('leaves that as it was while this has reached nobody', async () => {
      await leaves(BOTH)
    })

    it('leaves that as it was when the app stopped before this was sent', async () => {
      host = night.restart()
      await leaves(BOTH)
    })

    it.each([
      ['a banner here', 'banner', 'failed', PHONE],
      ['a banner here, and no phone wants it', 'banner', 'none', PHONE],
      ['the phones', 'phone', 'sent', DESKTOP],
      ['a banner here and the phones', 'banner', 'sent', { desktop: false, phone: false }]
    ] as const)('leaves that only for the way this did not go: %s', async (_, by, pushed, left) => {
      host.went(again, by, Promise.resolve(pushed))
      await answered()
      await leaves(left)
    })

    describe.each([
      ['as the app runs on', false],
      ['over a restart', true]
    ])('and that runs out, %s', (_, restarts) => {
      const deadlineAt = NOON + 2 * HOUR

      /** The same with a deadline, by a clock that went on for so long since. */
      async function hadBefore(clock: number, alert = again): Promise<void> {
        night.broken.clear()
        await night.restart().admits({ ...waits, deadlineAt })
        night.now += clock
        host = night.restart()
        night.broken.add('state')
        expect(await host.admits(alert)).toBe(true)
      }

      async function tellsNothing(): Promise<void> {
        await answered()
        night.broken.clear()
        await host.card()
        await answered()
        host = restarts ? night.restart() : host
        night.now = deadlineAt
        await host.tick()
        expect([night.sent, night.pushed]).toEqual([[], []])
        expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
      }

      it.each([
        ['', MINUTE],
        [', on a clock set back', -HOUR]
      ])('leaves that to no way at all once this was shown%s', async (__, clock) => {
        await hadBefore(clock)
        host.went(again, 'banner', Promise.resolve('failed'))
        await tellsNothing()
      })

      it('leaves that to no way at all once one phone had this', async () => {
        const forPhones = question('old', { to: PHONE, title: 'As it is', tryOf: 'again' })
        await hadBefore(MINUTE, forPhones)
        night.pushedSince = ({ tryOf }) => (tryOf === 'again' ? night.now : undefined)
        host.went(forPhones, 'phone', Promise.resolve('failed'))
        await tellsNothing()
      })
    })

    it('leaves that for all the phones while only one of them had this', async () => {
      night.pushedSince = () => night.now
      host.went(again, 'phone', Promise.resolve('failed'))
      await answered()
      night.pushedSince = () => undefined
      await leaves(BOTH)
    })

    it.each([
      ['as the app runs on', false],
      ['over a restart', true]
    ])(
      'tells no phone of a card what ran out once this was shown, on a clock set back, %s',
      async (_, restarts) => {
        night.broken.clear()
        const deadlineAt = NOON + 5 * HOUR
        const { send } = night
        night.send = () => 'failed'
        host = night.restart()
        await host.admits({ ...waits, to: PHONE, deadlineAt })
        night.now = NOON + 2 * HOUR
        await host.tick()
        night.send = send
        expect(night.store.state().wakes).toMatchObject([{ due: { phone: true } }])

        night.now = NOON - HOUR
        host = night.restart()
        night.broken.add('state')
        const here = question('old', { to: DESKTOP, title: 'As it is' })
        expect(await host.admits(here)).toBe(true)
        host.went(here, 'banner')
        night.broken.clear()
        expect(await cardIds(host)).toEqual(['old'])
        await answered()
        host = restarts ? night.restart() : host
        night.now = deadlineAt
        await host.tick()
        expect(night.pushed).toEqual([])
        expect(night.store.state().wakes).toMatchObject([{ due: { phone: false } }])
      }
    )

    it('takes that back once this reached its owner, also when the disk was read by then', async () => {
      night.broken.clear()
      await host.tick()
      expect(host.find('old')).toMatchObject({ title: 'As it was', to: BOTH })
      host.went(again, 'banner', Promise.resolve('failed'))
      await answered()
      await leaves(PHONE)
    })

    describe('and is followed by one for the other way, which the disk could be asked to take', () => {
      const forPhone = question('old', { to: PHONE, title: 'For the phone' })
      const forDesktop = question('old', { to: DESKTOP, title: 'For the desktop' })

      /** The first comes as the disk can't be read, the second just as that fails. */
      async function follows(comesTo: () => void): Promise<void> {
        host = night.restart()
        night.broken.add('state')
        const second = Promise.withResolvers<boolean>()
        vi.spyOn(console, 'warn').mockImplementationOnce(() => {
          night.broken.clear()
          comesTo()
          second.resolve(host.admits(forDesktop))
        })
        expect(await Promise.all([host.admits(forPhone), second.promise])).toEqual([true, true])
        await answered()
      }

      it.each([
        ['would not take it', () => void night.broken.add('hold')],
        ['took it and could not say so', () => night.losesAnswers('hold')]
      ])(
        'leaves that for each way until the one for it got there, when the disk %s',
        async (_, comesTo) => {
          await follows(comesTo)
          host.went(forPhone, 'phone', Promise.resolve('failed'))
          await answered()
          expect(host.find('old')).toMatchObject({ title: 'As it was', to: BOTH })
          host.went(forDesktop, 'banner')
          await answered()
          await leaves(PHONE)
        }
      )

      it('leaves nothing once both got there', async () => {
        await follows(() => night.losesAnswers('hold'))
        host.went(forPhone, 'phone', Promise.resolve('sent'))
        host.went(forDesktop, 'banner')
        await answered()
        await leaves({ desktop: false, phone: false })
      })
    })

    it('takes that back though the app stopped before the disk could be read', async () => {
      night.broken.clear()
      host.went(again, 'banner', Promise.resolve('failed'))
      await answered()
      host = night.restart()
      await leaves(PHONE)
    })

    it('takes nothing from what came after this', async () => {
      night.broken.clear()
      expect(await host.admits(question('old', { to: BOTH, title: 'Asked again' }))).toBe(false)
      host.went(again, 'banner', Promise.resolve('sent'))
      await answered()
      const { waiting } = night.store.state()
      expect(waiting).toMatchObject([{ title: 'Asked again', to: BOTH }])
      expect([host.find('old')]).toEqual(waiting)
    })
  })

  it('is written only once what was there is at hand, and before all that is said of it since', async () => {
    const host = night.restart()
    const calls: string[] = []
    for (const op of ['state', 'hold', 'settle']) {
      night.before[op] = () => void calls.push(op)
    }
    const first = host.admits(question('new'))
    host.settle(({ id }) => id === 'new')
    const second = host.admits(question('new', { to: PHONE, title: 'Asked again' }))
    expect(await Promise.all([first, second])).toEqual([false, false])
    expect(calls).toEqual(['state', 'hold', 'settle', 'hold'])
    const { waiting } = night.store.state()
    expect(waiting).toMatchObject([{ id: 'old' }, { title: 'Asked again', to: PHONE }])
    expect(host.find('new')).toEqual(waiting[1])
  })

  it('is on no card when the owner had dealt with what was on it by then', async () => {
    await night.restart().deliverNow()
    const host = await during((reading) => reading.settle(({ id }) => id === 'old'))
    expect(await host.card()).toBeNull()
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('is gone when it was answered by then', async () => {
    const host = await during((reading) => {
      void reading.admits(question('new'))
      reading.settle(({ id }) => id === 'new' || id === 'old')
    })
    expect((await host.view()).waiting).toEqual([])
    expect(night.store.state().waiting).toEqual([])
  })

  describe.each([
    ['a minute later', MINUTE],
    ['at that very moment', 0],
    ['with the clock set back since', -HOUR]
  ])('%s', (_, since) => {
    beforeEach(() => {
      night.now = NOON + since
    })

    it('says one of those anew, which waits since then for every way out it had', async () => {
      const host = await during(
        (reading) => void reading.admits(question('old', { to: PHONE, title: 'As it is' }))
      )
      expect((await host.view()).waiting).toMatchObject([{ title: 'As it is', heldAt: NOON }])
      expect([host.find('old')]).toEqual(night.store.state().waiting)
      night.now = NOON + 2 * HOUR
      await host.tick()
      expect([night.sent, night.pushed]).toMatchObject([[{ body: 'As it is' }], [{}]])
    })

    it.each(['waits', 'is on a card'])(
      'waits when only what was there, which %s, was answered by then',
      async (there) => {
        if (there === 'is on a card') {
          await night.restart().deliverNow()
        }
        const host = await during((reading) => {
          reading.settle(({ id }) => id === 'old')
          void reading.admits(question('old', { to: PHONE, title: 'Asked again' }))
        })
        const { waiting, wakes } = night.store.state()
        expect(waiting).toMatchObject([{ title: 'Asked again', to: PHONE }])
        expect(wakes).toEqual([])
        expect([host.find('old')]).toEqual(waiting)
        expect(await host.card()).toBeNull()
        night.now = NOON + 2 * HOUR
        await host.tick()
        expect([night.sent, night.pushed]).toMatchObject([[], [{ body: 'Asked again' }]])
      }
    )

    it.each(['waits', 'is on a card'])(
      'is gone, with what was there, which %s, when it was answered itself by then',
      async (there) => {
        if (there === 'is on a card') {
          await night.restart().deliverNow()
        }
        const host = await during((reading) => {
          void reading.admits(question('old', { title: 'Asked again' }))
          void reading.admits(question('old', { title: 'And again' }))
          void reading.admits(question('new'))
          reading.settle(({ id }) => id === 'old')
        })
        const { waiting, wakes } = night.store.state()
        expect([waiting, wakes]).toMatchObject([[{ id: 'new' }], []])
        expect((await host.view()).waiting).toMatchObject([{ id: 'new' }])
        expect(host.find('new')).toEqual(waiting[0])
        expect(await host.card()).toBeNull()
      }
    )

    it('takes the place of what was on a card, here and on disk, by a greater version', async () => {
      await night.restart().deliverNow()
      const [wake] = night.store.state().wakes
      const host = await during((reading) => {
        void reading.admits(question('new'))
        void reading.admits(question('old', { title: 'Asked again' }))
      })
      const { waiting, wakes } = night.store.state()
      expect([waiting.map(({ id }) => id).toSorted(), wakes]).toEqual([['new', 'old'], []])
      expect(await host.card()).toBeNull()
      const versions = ['new', 'old'].map((id) => host.find(id)!.version)
      expect(versions).toEqual(versions.toSorted((one, other) => one - other))
      expect(versions[0]).toBeGreaterThan(wake!.alerts[0]!.version)
      expect(waiting.map(({ id, version }) => [id, version]).toSorted()).toEqual([
        ['new', versions[0]],
        ['old', versions[1]]
      ])
      expect(await host.admits(question('old', { title: 'And again' }))).toBe(false)
      expect(host.find('old')!.version).toBeGreaterThan(versions[1]!)
      expect(night.store.state().waiting).toContainEqual(host.find('old'))
    })

    it('is back by a greater version than what was there when the one right after it fails', async () => {
      quietly()
      const [{ version } = { version: 0 }] = night.store.state().waiting
      const [first, second] = [night.holdsUp('hold'), night.holdsUp('hold')]
      const fates = new Array<true | Promise<boolean>>()
      const host = await during((reading) => {
        for (const title of ['Asked again', 'And again']) {
          fates.push(reading.admits(question('old', { to: PHONE, title })))
        }
      })
      first.go()
      await answered()
      second.fail()
      expect(await Promise.all(fates)).toEqual([false, true])
      await answered()
      const { waiting } = night.store.state()
      expect(waiting).toMatchObject([{ title: 'Asked again', to: BOTH }])
      expect(waiting[0]!.version).toBeGreaterThan(version)
      expect([host.find('old')]).toEqual(waiting)
    })

    it('waits though what it follows was answered before the disk said that it has it', async () => {
      await night.restart().deliverNow()
      const answer = Promise.withResolvers<void>()
      const host = await during((reading) => {
        night.after.hold = () => answer.promise
        void reading.admits(question('old', { title: 'Asked again', target: { botId: 'docs' } }))
      })
      const { waiting } = night.store.state()
      expect(waiting).toMatchObject([{ title: 'Asked again' }])
      host.settle(({ target }) => target.notificationId === 'old')
      answer.resolve()
      await answered()
      expect(await host.card()).toBeNull()
      expect(night.store.state().waiting).toEqual(waiting)
      expect([host.find('old')]).toEqual(waiting)
    })

    it.each([
      ['the other way', PHONE],
      ['the same way', DESKTOP]
    ])('waits on as it was when the disk would not take one for %s', async (_, to) => {
      quietly()
      const { waiting } = night.store.state()
      const again = question('old', { to, title: 'Asked again' })
      const fates = new Array<true | Promise<boolean>>()
      const host = night.restart()
      night.broken.add('hold')
      night.after.state = () => {
        delete night.after.state
        fates.push(host.admits(again))
      }
      await host.tick()
      expect(await Promise.all(fates)).toEqual([true])
      await answered()
      expect(night.store.state().waiting).toEqual(waiting)
      expect([host.find('old')]).toEqual(waiting)
      // Until that got there by its way.
      host.went(again, to === PHONE ? 'phone' : 'banner', Promise.resolve('sent'))
      await answered()
      const left = to === PHONE ? 1 : 0
      expect(night.store.state().waiting).toHaveLength(left)
      expect((await host.view()).waiting).toHaveLength(left)
    })

    it('is told no more once it went out as the disk could not be read', async () => {
      quietly()
      const host = night.restart()
      const again = question('old', { to: DESKTOP, title: 'As it is' })
      night.broken.add('state')
      expect(await host.admits(again)).toBe(true)
      host.went(again, 'banner')
      night.broken.clear()
      expect(await host.admits(question('new'))).toBe(false)
      const { waiting } = night.store.state()
      expect(waiting).toMatchObject([{ id: 'new' }])
      expect((await host.view()).waiting).toMatchObject([{ id: 'new' }])
      night.restart()
      expect(night.store.state().waiting).toEqual(waiting)
    })
  })
})

describe('an alert for one way out, beside one that waits for the other on a disk', () => {
  const phone = question('q', { to: PHONE, title: 'For the phone' })
  const desktop = question('q', { to: DESKTOP, title: 'For the desktop' })
  const again = question('q', { to: DESKTOP, title: 'For the desktop again' })
  /** What becomes of a write that was held up. */
  const fails = (write: ReturnType<AttentionNight['holdsUp']>): void => write.fail()
  const getsThere = (write: ReturnType<AttentionNight['holdsUp']>): void => write.go()
  const getsThereUnheard = (write: ReturnType<AttentionNight['holdsUp']>): void => {
    night.losesAnswers('hold')
    write.go()
  }

  describe('that was read as it came, and fails for the other', () => {
    const QUIET_ENDS = NIGHT + HOUR

    beforeEach(async () => {
      quietly()
      night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: QUIET_ENDS }
      await night.start().admits(phone)
      night.now += MINUTE
    })

    /** A start that read the disk, and right after that heard of these, which are still on their way to it
     *  as it adds what it read. */
    async function startsWith(...alerts: ReturnType<typeof question>[]) {
      const host = night.restart()
      const writes = new Array<ReturnType<AttentionNight['holdsUp']>>()
      const fates = new Array<true | Promise<boolean>>()
      night.after.state = () => {
        delete night.after.state
        for (const alert of alerts) {
          writes.push(night.holdsUp('hold'))
          fates.push(host.admits(alert))
        }
      }
      await host.card()
      return { host, writes, fates: () => Promise.all(fates) }
    }

    /** Then the phone is told once, of that, and nothing is left to tell. */
    async function tellsThePhone(host: ReturnType<typeof night.start>, title: string) {
      night.now = QUIET_ENDS
      await host.tick()
      await host.tick()
      expect(night.sent).toEqual([])
      expect(night.pushed).toMatchObject([{ body: title }])
      expect(await cardIds(host)).toEqual(['q'])
      expect(night.store.state()).toMatchObject({ waiting: [], wakes: [{ due: { phone: false } }] })
    }

    it.each([
      ['would not take it', fails],
      ['took it and could not say so', getsThereUnheard]
    ])('waits on for the phone, here as on disk, when the disk %s', async (_, comesTo) => {
      const before = night.store.state().waiting
      const { host, writes, fates } = await startsWith(desktop)
      expect(host.find('q')).toMatchObject({ title: 'For the desktop', to: BOTH })
      comesTo(writes[0]!)
      expect(await fates()).toEqual([true])
      await answered()
      expect([[host.find('q')], night.store.state().waiting]).toEqual([before, before])
      await tellsThePhone(host, 'For the phone')
    })

    it.each([
      ['neither of two', fails, 'For the phone', [true, true]],
      ['neither of two, one unheard of', getsThereUnheard, 'For the phone', [true, true]],
      ['only the first of two', getsThere, 'For the desktop', [false, true]]
    ])('waits on for the phone when %s got there', async (_, comesTo, title, came) => {
      const { heldAt } = night.store.state().waiting[0]!
      const { host, writes, fates } = await startsWith(desktop, again)
      comesTo(writes[0]!)
      await answered()
      writes[1]!.fail()
      expect(await fates()).toEqual(came)
      // What could not be put away was shown here instead.
      ;[desktop, again].filter((_alert, at) => came[at]).forEach((it) => host.went(it, 'banner'))
      await answered()
      expect(night.store.state().waiting).toMatchObject([{ title, to: PHONE, heldAt }])
      expect([host.find('q')]).toEqual(night.store.state().waiting)
      await tellsThePhone(host, title)
    })
  })

  describe('that was not read yet as it came, and cannot say that it took it', () => {
    const QUIET_ENDS = NIGHT + HOUR
    const told = question('q', {
      to: PHONE,
      title: 'For the phone',
      detail: 'Which one of them?',
      target: { notificationId: 'q', botId: 'docs' },
      deadlineAt: NIGHT + 40 * HOUR
    })
    const quietUntil = (doNotDisturbUntil: number): void => {
      night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil }
    }

    beforeEach(async () => {
      quietly()
      quietUntil(QUIET_ENDS)
      const host = night.start()
      await host.admits(told)
      await host.admits(question('other', { to: PHONE }))
      night.now += MINUTE
    })

    it.each([
      ['one', [desktop]],
      ['two in a row', [desktop, again]]
    ])('waits on just as it was when the disk took %s and could not say so', async (_, alerts) => {
      const { waiting } = night.store.state()
      night.losesAnswers('hold', alerts.length)
      const host = night.restart()
      const fates = alerts.map((alert) => host.admits(alert))
      expect(await Promise.all(fates)).toEqual(alerts.map(() => true))
      await answered()
      expect(night.store.state()).toMatchObject({ waiting, wakes: [] })
      expect((await host.view()).waiting).toHaveLength(2)
      expect(host.find('q')).toEqual(waiting.find(({ id }) => id === 'q'))
      night.now = QUIET_ENDS
      await host.tick()
      await host.tick()
      expect([night.sent.length, night.pushed.length]).toEqual([0, 1])
      expect((await cardIds(host)).toSorted()).toEqual(['other', 'q'])
    })

    it.each([
      ['was told', 'sent'],
      ['has still to be told', 'failed']
    ] as const)('stays on its card, which %s, just as it was', async (_, outcome) => {
      const host = night.start()
      const { send } = night
      night.send = () => outcome
      night.now = QUIET_ENDS
      await host.tick()
      night.send = send
      quietUntil(QUIET_ENDS + 2 * HOUR)
      const { wakes } = night.store.state()
      expect(wakes).toMatchObject([{ due: { phone: outcome === 'failed' }, alerts: [{}, {}] }])

      night.losesAnswers('hold')
      const restarted = night.restart()
      expect(await restarted.admits(desktop)).toBe(true)
      await answered()
      expect(night.store.state()).toMatchObject({ waiting: [], wakes })
      expect((await restarted.card())?.wakes).toEqual(wakes.map(({ id }) => id))
      expect(restarted.find('q')).toEqual(wakes[0]!.alerts.find(({ id }) => id === 'q'))
    })
  })
})
