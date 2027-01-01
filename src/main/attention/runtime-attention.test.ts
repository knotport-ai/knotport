// The host as the runtime makes it: over the bots database worker, the profile's own files and the
// real way out.
import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionSettings
} from '../../shared/attention/attention-settings'
import { ATTENTION_CHANGED_CHANNEL } from '../../shared/attention/attention-view'
import { at, dayAfter, steadyDays } from '../../shared/attention/rhythm.test-fixture'
import { computerTimeZone } from '../../shared/attention/zoned-clock'
import { getDefaultNotificationSettings } from '../../shared/notifications/notification-settings-defaults'
import { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from '../bots/db-worker/bots-db-worker-entry'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../runtime/construction/runtime-desktop-surface'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import { RuntimeMobileNotificationController } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { inProcessWorker } from '../worker-threads/in-process-worker.test-fixture'
import { HOUR, MINUTE, pushService } from './attention-night.test-fixture'
import { OWNER, ownerProfile, type OwnerProfile } from './attention.test-fixture'
import { runtimeAttention } from './runtime-attention'
import { bindLookAroundToAutomations } from '../bots/bot-look-around-runtime'

const paths = vi.hoisted(() => ({ profile: '' }))
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => paths.profile
}))

const DAY = '2026-02-18'
const ZONE = computerTimeZone()
const night = at(ZONE, DAY, '03:00')

let profile: OwnerProfile
let db: BotsDbWorkerClient
let attention: AttentionSettings
let banners: string[]
let told: string[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: night })
  profile = ownerProfile()
  paths.profile = profile.folder
  setAppEnvironment({
    getPath: () => profile.folder,
    getAppPath: () => profile.folder,
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  attention = { ...ATTENTION_SETTINGS_DEFAULTS, holding: true }
  db = new BotsDbWorkerClient(inProcessWorker(handleBotsDbRequest).factory)
  banners = []
  told = []
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    isAwayForMobileNotifications: () => true,
    showNotification: ({ title }) => banners.push(title) > 0,
    sendToRenderers: (channel) => void told.push(channel)
  })
})
afterEach(async () => {
  await db.dispose()
  closeBotsDbStores()
  setRuntimeDesktopSurface(null)
  rmSync(profile.folder, { recursive: true, force: true })
  vi.useRealTimers()
})

function start() {
  const notifications = new RuntimeMobileNotificationController()
  const notificationSettings = getDefaultNotificationSettings()
  const host = runtimeAttention({
    db,
    notifications,
    settings: () => ({ attention, notifications: notificationSettings }),
    accountUserId: () => OWNER,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nothing here asks on an item or for access.
    runtime: {} as unknown as KnotportRuntimeService
  })
  return {
    host,
    notifications,
    news: (id: string, over: Partial<OwnerNotice> = {}) =>
      notifications.dispatchOwnerNotice(
        { id, title: `News of ${id}`, body: '', ...over },
        notificationSettings
      )
  }
}

it('learns from this profile’s files, holds at night and gives it out in the morning', async () => {
  // Half of what the owner did was to write to people, under the account they are signed in to.
  const active = steadyDays({
    timeZone: ZONE,
    from: dayAfter(DAY, -42),
    days: 42,
    wake: '08:00',
    sleep: '23:30'
  }).map((moment) => moment.at)
  profile.typed(active.filter((_, index) => index % 2 === 0))
  profile.wrote(active.filter((_, index) => index % 2 === 1))

  const { host, news } = start()
  news('early')
  await host.tick()
  expect(banners).toEqual(['News of early'])
  const { profile: learned } = await host.view()
  expect(learned).toMatchObject({
    activeDays: 42,
    timeZone: ZONE,
    sleep: { weekday: { confidence: 'high', window: { from: -15, to: 465 } } }
  })

  told = []
  news('late')
  expect(banners).toHaveLength(1)
  await vi.waitFor(() => expect(told).toContain(ATTENTION_CHANGED_CHANNEL))
  vi.setSystemTime(at(ZONE, DAY, '07:45'))
  await start().host.tick()
  expect(banners).toEqual(['News of early', 'While you were away'])
})

it('goes on alone with what one phone has and another has not, though quiet ended', async () => {
  const quietEnds = night + 2 * HOUR
  attention = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: quietEnds }
  const { host, news, notifications } = start()
  const pushed: string[] = []
  notifications.setPushRegistrar(
    pushService(async (event, took) => {
      pushed.push(event.type === 'notification' ? event.title : event.type)
      took?.set('one phone', Date.now())
      return 'failed'
    })
  )
  const deadlineAt = quietEnds + 55 * MINUTE
  const attends = { category: 'approvals', deadlineAt } as const
  expect(await news('access', { desktop: false, attention: attends })).toBe('held')
  for (const now of [quietEnds - 5 * MINUTE, quietEnds]) {
    vi.setSystemTime(now)
    await host.tick()
  }
  expect(pushed).toEqual(['News of access', 'News of access'])
  expect(await host.card()).toBeNull()
})

it('is looked at each minute, on a computer without bots too', () => {
  const tick = vi.fn(async () => undefined)
  const scheduler: { onTick: (() => void) | null } = { onTick: null }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: without bots the minute reaches only these parts.
  const runtime = {
    attention: { tick },
    bots: { enabled: () => false, list: () => [] },
    botItems: { usageLimitTick: async () => undefined }
  } as unknown as KnotportRuntimeService
  bindLookAroundToAutomations(scheduler, runtime)
  scheduler.onTick?.()
  scheduler.onTick?.()
  expect(tick).toHaveBeenCalledTimes(2)
})

it('sends everything on while the stored choice is missing or damaged', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what a damaged settings file may hold.
  attention = 'on' as unknown as AttentionSettings
  const { host, news } = start()
  await host.tick()
  news('one')
  expect(banners).toEqual(['News of one'])
})
