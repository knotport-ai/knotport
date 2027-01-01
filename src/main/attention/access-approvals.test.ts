// Someone's request for access that waits while its owner wants quiet, over the real watch, exits and
// attention host: an answer on any device lets go of it, and the cloud is asked once more before it is told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import { botAccessRequestNoticeId } from '../../shared/bots/bot-access-request'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { ConnectorAccessRequest } from '../../shared/connector-bot-access-contract'
import {
  createBotAccessRequestWatch,
  type BotAccessRequestWatch,
  type BotAccessSeen
} from '../bots/bot-access-request-watch'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../runtime/construction/runtime-desktop-surface'
import { RuntimeMobileNotificationController } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { answeredAlerts, refreshAnswers, settleAccessAlerts } from './answered-alerts'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  HOUR,
  MINUTE,
  NOON,
  pushService,
  type AttentionNight
} from './attention-night.test-fixture'

/** What the cloud lists, unless it is out of reach. */
const cloud = vi.hoisted(() => ({ waiting: new Array<ConnectorAccessRequest>(), reachable: true }))
vi.mock('../bots/bot-access-host', () => ({
  listHostAccessRequests: async () =>
    cloud.reachable ? { ok: true, value: [...cloud.waiting] } : { ok: false, error: 'unreachable' }
}))
vi.mock('../../shared/bot-types', async (original) => ({
  ...(await original<object>()),
  botHasConnector: () => true
}))

const SETTINGS = {
  enabled: true,
  customSoundId: 'system',
  customSoundPath: null,
  customSoundVolume: 1
} as const

let night: AttentionNight
let host: AttentionHost
let watch: BotAccessRequestWatch
let banners: string[]
let pushes: string[]
let seen: BotAccessSeen
/** The push service has not answered yet for what is sent to it. */
let unanswered: boolean

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  night = attentionNight()
  goTo(NOON)
  night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
  banners = []
  pushes = []
  unanswered = false
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    showNotification: ({ title }) => banners.push(title) > 0
  })
  const controller = new RuntimeMobileNotificationController()
  controller.setPushRegistrar(
    pushService(async (event) => {
      pushes.push(...(event.type === 'notification' ? [event.title] : []))
      return unanswered ? new Promise(() => undefined) : 'sent'
    })
  )
  seen = { through: NOON - MINUTE, recent: [] }
  watch = createBotAccessRequestWatch({
    bots: () => [makeTestBot({ id: 'docs', name: 'Docs' })],
    cloud: () => null,
    updateBot: () => Promise.reject(new Error('nothing is granted here')),
    botsEnabled: () => true,
    notify: (notice) => controller.dispatchOwnerNotice(notice, SETTINGS),
    changed: () => undefined,
    settled: (isSettled) => settleAccessAlerts({ attention: host }, isSettled),
    seen: { read: () => seen, write: (now) => void (seen = now) },
    now: () => night.now
  })
  night.answers = (alerts) => answeredAlerts({ botAccessWatch: watch }, alerts)
  night.refresh = (alerts) => refreshAnswers({ botAccessWatch: watch }, alerts)
  night.send = (notices, by, took) => controller.deliverHeld(notices, by, SETTINGS, took)
  host = night.start()
  controller.useAttention(host)
  await host.tick()
  cloud.waiting = [request]
  await watch.tick()
})
afterEach(() => {
  cloud.waiting = []
  cloud.reachable = true
  setRuntimeDesktopSurface(null)
  night.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function goTo(now: number): void {
  night.now = now
  vi.setSystemTime(now)
}

const request: ConnectorAccessRequest = {
  requestId: 'request-1',
  botId: 'docs',
  source: 'slack',
  workspaceId: 'team',
  workspaceName: 'Acme',
  requester: { id: 'person', name: 'Kim', handle: 'kim', detail: '' },
  createdAt: NOON,
  expiresAt: NOON + 8 * HOUR
}

const NOTICE = botAccessRequestNoticeId(request.requestId)

const waiting = (): string[] => night.store.state().waiting.map(({ title }) => title)
const quietEnds = async (): Promise<void> => {
  goTo(NOON + 2 * HOUR)
  await host.tick()
}

it('waits on disk for its owner’s quiet to end, and counts as announced', async () => {
  expect(waiting()).toHaveLength(1)
  expect(host.find(NOTICE)).toBeDefined()
  expect(seen).toMatchObject({ recent: [['request-1', NOON]], owed: [] })
  expect([...banners, ...pushes]).toEqual([])
  await quietEnds()
  expect(pushes).toHaveLength(1)
})

describe('one that was answered meanwhile', () => {
  it('on another device, is let go of right before it would be told', async () => {
    cloud.waiting = []
    // Nothing here read the cloud since.
    expect(waiting()).toHaveLength(1)
    await quietEnds()
    expect([...banners, ...pushes]).toEqual([])
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('on another device, is gone with the next read of the cloud', async () => {
    cloud.waiting = []
    await watch.tick()
    expect(host.find(NOTICE)).toBeUndefined()
    await vi.waitFor(() => expect(waiting()).toEqual([]))
  })

  it('here, is gone at once', async () => {
    const answered = watch.answered('request-1')
    expect(host.find(NOTICE)).toBeUndefined()
    await answered
    await quietEnds()
    expect([...banners, ...pushes]).toEqual([])
  })
})

it('is asked for anew while a push of another one is still on its way', async () => {
  unanswered = true
  // The other one is about to run out, so it goes out at once.
  const urgent = { requestId: 'request-2', createdAt: NOON + 1, expiresAt: NOON + 20 * MINUTE }
  cloud.waiting = [request, { ...request, ...urgent }]
  void watch.tick()
  await vi.waitFor(() => expect(pushes).toHaveLength(1))
  // Answered on another device while that read waits for the push service.
  cloud.waiting.shift()
  unanswered = false
  await quietEnds()
  expect(pushes).toHaveLength(1)
  expect(host.find(NOTICE)).toBeUndefined()
  expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
})

it('is told when the cloud can’t say whether it still waits', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  cloud.waiting = []
  cloud.reachable = false
  await quietEnds()
  expect(pushes).toHaveLength(1)
})

it('goes out at once when the disk is full, and counts as announced', async () => {
  night.broken.add('hold')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  cloud.waiting = [request, { ...request, requestId: 'request-2', createdAt: NOON + 1 }]
  await watch.tick()
  expect(pushes).toHaveLength(1)
  expect(seen.owed).toEqual([])
})
