// The two ways a notice reaches its owner: a banner on this computer and a push to their phones.
import {
  getEffectiveNotificationSoundId,
  type NotificationSettings
} from '../../../../shared/notifications/notification-settings-types'
import { reserveNotificationCooldown } from '../../../../shared/notifications/notification-burst-cooldown'
import type { AlertFate, AlertOutcome } from '../../../attention/attention-alert'
import {
  getRuntimeDesktopSurface,
  type RuntimeDesktopSurface
} from '../../construction/runtime-desktop-surface'
import type { MobileNotificationDispatchEvent } from './mobile-notification-event'
import type { OwnerNotice } from './owner-notice'

export type OwnerNoticeSettings = Pick<
  NotificationSettings,
  'enabled' | 'customSoundId' | 'customSoundPath' | 'customSoundVolume'
>

/** Owner notices sent a moment ago, by id. */
export class RecentNotices {
  private readonly sentAt = new Map<string, number>()
  private readonly fates = new Map<string, Promise<AlertFate>>()

  /** Sends it, once per cooldown: the same one again so soon hears what became of the first. One that
   *  failed may be tried again at once. */
  once(id: string, send: () => Promise<AlertFate>): Promise<AlertFate> {
    if (!reserveNotificationCooldown(this.sentAt, id, Date.now())) {
      return this.fates.get(id) ?? Promise.resolve('none')
    }
    const fate = send().then((became) => {
      if (became === 'failed' && this.fates.get(id) === fate) {
        this.sentAt.delete(id)
        this.fates.delete(id)
      }
      return became
    })
    this.fates.set(id, fate)
    // Bounded by the cooldown map, which forgets old ones.
    for (const known of this.fates.keys()) {
      if (!this.sentAt.has(known)) {
        this.fates.delete(known)
      }
    }
    return fate
  }
}

/** What became of its banner. One with an `id` takes the place of an earlier one under it. */
export function showNotice(
  { title, body, task, signal, desktop }: OwnerNotice,
  settings: OwnerNoticeSettings | undefined,
  id?: string
): AlertOutcome | Promise<AlertOutcome> {
  const sound = settings && {
    id: getEffectiveNotificationSoundId(settings),
    volume: settings.customSoundVolume
  }
  return desktop === false ? 'none' : showBanner({ title, body, sound, task, signal, id })
}

/** 'none' where nothing shows banners, such as on a server: phones still get it. */
export function showBanner(
  banner: Parameters<RuntimeDesktopSurface['showNotification']>[0]
): AlertOutcome | Promise<AlertOutcome> {
  const outcomeWhen = (shown: boolean): AlertOutcome => (shown ? 'sent' : 'failed')
  try {
    const shown = getRuntimeDesktopSurface().showNotification(banner)
    return typeof shown === 'boolean'
      ? shown
        ? 'sent'
        : 'none'
      : shown.then(outcomeWhen, () => 'failed' as const)
  } catch {
    return 'failed'
  }
}

/** Phones get the 'plugin' source, which every gateway takes and which carries no agent state, unless
 *  the notice says it is more than that. */
export function phoneEventOf(
  notice: OwnerNotice,
  emittedAt: number
): MobileNotificationDispatchEvent {
  const { id, title, body, worktreeId, paneKey, task, phoneKind } = notice
  return {
    type: 'notification',
    emittedAt,
    source: 'plugin',
    ...phoneKind,
    title,
    body,
    ...(worktreeId ? { worktreeId } : {}),
    ...(paneKey ? { paneKey } : {}),
    notificationId: id,
    ...(task ? { gatewayTaskNotice: true } : {}),
    attentionKey: id
  }
}
