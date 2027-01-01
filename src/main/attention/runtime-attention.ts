// The runtime's one attention host: this profile's store and sources, this computer's clock and
// presence, and the way out for what waited.
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { readAttentionSettings } from '../../shared/attention/attention-settings'
import { ATTENTION_CHANGED_CHANNEL } from '../../shared/attention/attention-view'
import { computerTimeZone } from '../../shared/attention/zoned-clock'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { goalStoreFile } from '../bots/goals/goal-store-file'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { RuntimeMobileNotificationController } from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { answeredAlerts, refreshAnswers } from './answered-alerts'
import { AttentionHost } from './attention-host'
import { rhythmSourceFiles } from './rhythm-source-files'

export function runtimeAttention(input: {
  db: BotsDbWorkerClient
  notifications: RuntimeMobileNotificationController
  settings: () => Partial<Pick<GlobalSettings, 'attention' | 'notifications'>> | undefined
  /** The account this profile is signed in as, whose own messages in people's chats count. */
  accountUserId: () => string | null
  runtime: Parameters<typeof answeredAlerts>[0]
}): AttentionHost {
  const { db, notifications, settings, runtime } = input
  const host = new AttentionHost({
    store: () => {
      const path = goalStoreFile(getProfileUserDataPath())
      return { path, calls: db.attention(path) }
    },
    files: () =>
      rhythmSourceFiles({
        profile: getProfileUserDataPath(),
        userData: getAppEnvironment().getPath('userData'),
        account: input.accountUserId()
      }),
    settings: () => readAttentionSettings(settings()?.attention),
    desktopAway: () => notifications.resolveDesktopAway(),
    timeZone: computerTimeZone,
    now: Date.now,
    send: (notices, by, took) =>
      notifications.deliverHeld(notices, by, settings()?.notifications, took),
    pushedSince: (notice) => notifications.pushedSince(notice),
    answered: (alerts) => answeredAlerts(runtime, alerts),
    refresh: (alerts) => refreshAnswers(runtime, alerts),
    changed: () => getRuntimeDesktopSurface().sendToRenderers?.(ATTENTION_CHANGED_CHANNEL, null)
  })
  notifications.useAttention(host)
  return host
}

/** The attention tick on the host's minute, with or without bots. */
export function tickAttention(runtime: Pick<KnotportRuntimeService, 'attention'>): void {
  void runtime.attention
    .tick()
    .catch((error: unknown) => console.warn('[attention] tick failed', error))
}
