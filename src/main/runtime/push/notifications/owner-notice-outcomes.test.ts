// What a notice's sender hears of it: that it waits, went out, or may be tried again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlertOutcome, AttentionGate } from '../../../attention/attention-alert'
import { pushService } from '../../../attention/attention-night.test-fixture'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../../construction/runtime-desktop-surface'
import { RuntimeMobileNotificationController } from './runtime-mobile-notification-controller'

const SETTINGS = {
  enabled: true,
  customSoundId: 'system',
  customSoundPath: null,
  customSoundVolume: 1
} as const
const NOTICE = { id: 'news', title: 'The build is done', body: 'It took a minute.' }

let controller: RuntimeMobileNotificationController
let show: () => boolean | Promise<boolean>
let push: () => Promise<AlertOutcome>
/** How many of each were asked for. */
let banners: number
let pushes: number

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  banners = 0
  pushes = 0
  show = () => true
  push = async () => 'sent'
  controller = new RuntimeMobileNotificationController()
  controller.setPushRegistrar(
    pushService(() => {
      pushes += 1
      return push()
    })
  )
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    showNotification: () => {
      banners += 1
      return show()
    }
  })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  setRuntimeDesktopSurface(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const send = (over: Partial<Parameters<typeof controller.dispatchOwnerNotice>[0]> = {}) =>
  controller.dispatchOwnerNotice({ ...NOTICE, ...over }, SETTINGS)

const never = <T>(): Promise<T> => new Promise(() => undefined)
const gate = (admits: AttentionGate['admits']): AttentionGate => ({
  admits,
  went: () => undefined,
  settle: () => undefined
})

describe('what a banner here makes of a notice', () => {
  it.each<[string, () => boolean | Promise<boolean>, AlertOutcome]>([
    ['it is up', () => true, 'sent'],
    ['it is up a moment later', async () => true, 'sent'],
    ['nothing here shows any', () => false, 'none'],
    ['the system did not take it', async () => false, 'failed'],
    [
      'the system could not be asked',
      () => {
        throw new Error('No banner')
      },
      'failed'
    ],
    ['the system broke off', () => Promise.reject(new Error('No banner')), 'failed']
  ])('%s', async (_, shows, outcome) => {
    show = shows
    expect(await send({ phone: false })).toBe(outcome)
    expect(pushes).toBe(0)
  })

  it('is no longer waited for once it is up, however long the phones take', async () => {
    push = never
    expect(await send()).toBe('sent')
    expect(pushes).toBe(1)
  })
})

describe('what phones make of one no banner shows', () => {
  it.each<AlertOutcome>(['sent', 'none', 'failed'])('they answer: %s', async (outcome) => {
    push = async () => outcome
    expect(await send({ desktop: false })).toBe(outcome)
    expect(banners).toBe(0)
  })

  it('counts as sent when only they took it', async () => {
    show = async () => false
    expect(await send()).toBe('sent')
  })

  it('counts as failed while no push service is up', async () => {
    controller.setPushRegistrar(null)
    expect(await send({ desktop: false })).toBe('failed')
  })
})

describe('trying again', () => {
  it('is let by at once after neither way took it', async () => {
    show = async () => false
    push = async () => 'failed'
    expect(await send()).toBe('failed')
    show = () => true
    expect(await send()).toBe('sent')
    expect(banners).toBe(2)
  })

  it('keeps still for a while after it went out, and says so', async () => {
    expect(await send()).toBe('sent')
    expect(await send()).toBe('sent')
    expect([banners, pushes]).toEqual([1, 1])
  })

  it('hears of a push still on its way what becomes of that, not that nobody wants it', async () => {
    const answer = Promise.withResolvers<AlertOutcome>()
    push = () => answer.promise
    const both = [send({ desktop: false }), send({ desktop: false })]
    answer.resolve('failed')
    expect(await Promise.all(both)).toEqual(['failed', 'failed'])
    expect(pushes).toBe(1)
    push = async () => 'sent'
    expect(await send({ desktop: false })).toBe('sent')
    expect(pushes).toBe(2)
  })

  it('tells whoever listens once of one piece of news, and of the next under its id again', async () => {
    const heard: string[] = []
    controller.onDispatched((event) => heard.push(event.type === 'notification' ? event.body : ''))
    push = async () => 'failed'
    const news = (body: string, tryOf?: string) => send({ desktop: false, body, tryOf })
    await news('Ran out of room', 'run-1')
    await news('Ran out of room', 'run-1')
    expect(heard).toEqual(['Ran out of room'])
    await news('The folder is gone', 'run-2')
    // One whose sender never tries again says nothing of that, so each is news.
    await news('Ran out of room')
    await news('Ran out of room')
    expect(heard).toEqual([
      'Ran out of room',
      'The folder is gone',
      'Ran out of room',
      'Ran out of room'
    ])
  })

  it('names the phones that have it to each next try, until none is left', async () => {
    const given: string[][] = []
    const outcomes: AlertOutcome[] = ['failed', 'failed', 'sent', 'failed']
    controller.setPushRegistrar(
      pushService(async (_event, took) => {
        given.push([...took!.keys()])
        took!.set(`phone-${given.length}`, Date.now())
        return outcomes.shift()!
      })
    )
    for (const _ of [1, 2, 3, 4]) {
      await send({ desktop: false, tryOf: 'run-1' })
      vi.setSystemTime(Date.now() + 60_000)
    }
    expect(given).toEqual([[], ['phone-1'], ['phone-1', 'phone-2'], []])
  })

  it('knows since when the first phone has it while another is still to, to the moment', async () => {
    const outcomes: AlertOutcome[] = ['failed', 'failed', 'failed', 'sent']
    controller.setPushRegistrar(
      pushService(async (_event, took) => {
        if (outcomes.length < 4) {
          took!.set(`phone-${outcomes.length}`, Date.now())
        }
        // The gateway is asked once more for another phone before it is known what became of this.
        vi.setSystemTime(Date.now() + 2_000)
        return outcomes.shift()!
      })
    )
    const since: (number | undefined)[] = []
    const start = Date.now()
    for (const _ of [1, 2, 3, 4]) {
      await send({ desktop: false, tryOf: 'run-1' })
      since.push(controller.pushedSince({ tryOf: 'run-1' }))
      vi.setSystemTime(Date.now() + 58_000)
    }
    expect(since).toEqual([undefined, start + 60_000, start + 60_000, undefined])
  })

  it('says of each wording of what waited when a phone first took it, and of no other', async () => {
    const wordings = ['All of it', 'The rest'].map((body) => ({ ...NOTICE, body, tryOf: 'card-1' }))
    let takes = 'All of it'
    controller.setPushRegistrar(
      pushService(async (event, took) => {
        if (event.type === 'notification' && event.body === takes) {
          took!.set(`phone for ${takes}`, Date.now())
        }
        vi.setSystemTime(Date.now() + 2_000)
        return 'failed'
      })
    )
    const said: [string, number][] = []
    const deliver = () =>
      controller.deliverHeld(wordings, 'phone', SETTINGS, ({ body }, at) => said.push([body, at]))
    const start = Date.now()
    expect(await deliver()).toBe('failed')
    expect(said).toEqual([['All of it', start]])
    takes = 'The rest'
    vi.setSystemTime(start + 60_000)
    await deliver()
    // That wording is asked for second, two seconds later.
    expect(said.slice(1)).toEqual([['The rest', start + 62_000]])
  })
})

it('is not sent while alerts are off', async () => {
  expect(await controller.dispatchOwnerNotice(NOTICE, { ...SETTINGS, enabled: false })).toBe('none')
  expect([banners, pushes]).toEqual([0, 0])
})

describe('one the rules put away', () => {
  it('is told to wait only once it is on disk', async () => {
    const disk = Promise.withResolvers<boolean>()
    controller.useAttention(gate(() => disk.promise))
    let fate: string | undefined
    const sent = send().then((told) => (fate = told))
    await new Promise((resolve) => setImmediate(resolve))
    expect(fate).toBeUndefined()
    disk.resolve(false)
    await sent
    expect(fate).toBe('held')
    expect([banners, pushes]).toEqual([0, 0])
  })

  it('goes out when the disk would not take it', async () => {
    controller.useAttention(gate(async () => true))
    expect(await send()).toBe('sent')
    expect([banners, pushes]).toEqual([1, 1])
  })

  it('may be tried again when even asking failed', async () => {
    controller.useAttention(gate(() => Promise.reject(new Error('No rules'))))
    expect(await send()).toBe('failed')
    controller.useAttention(gate(() => true))
    expect(await send()).toBe('sent')
  })
})

describe('a plugin’s own notice', () => {
  const plugin = { pluginId: 'timer', title: 'Time is up' }

  it.each<[string, () => boolean | Promise<boolean>, boolean]>([
    ['its banner is up a moment later', async () => true, true],
    ['the system did not take it', async () => false, false],
    ['nothing here shows any', () => false, false]
  ])('hears whether it showed: %s', async (_, shows, delivered) => {
    show = shows
    expect(await controller.dispatchPlugin(plugin)).toEqual({ delivered })
    expect(pushes).toBe(1)
  })
})
