import type { OwnerNotice } from './owner-notice'
import {
  phoneEventOf,
  RecentNotices,
  showBanner,
  showNotice,
  type OwnerNoticeSettings
} from './owner-notice-exits'
export type { OwnerNotice } from './owner-notice'
export type { AlertFate } from '../../../attention/attention-alert'
import type {
  MobileNotificationDispatchEvent,
  MobileNotificationEvent
} from './mobile-notification-event'
export type {
  MobileNotificationDismissEvent,
  MobileNotificationDispatchEvent,
  MobileNotificationEvent
} from './mobile-notification-event'
import {
  NotificationAttentionReadFrontiers,
  notificationPromptWasSettled,
  notificationWasAcknowledged
} from '../../../../shared/notifications/notification-attention-acknowledgement'
import type { NotificationAttentionAcknowledgement } from '../../../../shared/notifications/notification-settings-types'
import type { StructuredAttentionState } from '../../../../shared/agent-session/view/agent-session-attention'
import type {
  MobilePushTestResult,
  MobilePushRegisterInput,
  MobilePushRegisterResult
} from '../../../../shared/notifications/mobile-push-contract'
// Shared contract, not the dispatcher: phones typecheck this file and must not pull in Node timers.
import type { NotificationPushCoverageRequest as PushCoverageRequest } from '../../../../shared/rpc-contract/notifications/notifications-params'
import { getRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import { MobileNotificationDismissalStore } from './mobile-notification-dismissal-store'
import { DesktopClientPresenceTracker } from './desktop-client-presence-tracker'
import {
  outcomeOfAny,
  sendUnlessHeld,
  type AlertChannel,
  type AlertFate,
  type AlertOutcome,
  type AttentionAlert,
  type AttentionGate
} from '../../../attention/attention-alert'
import { alertOfNotice, alertOfPhoneEvent } from '../../../attention/alert-of'
import type { DeliveredNotificationIdentity } from '../../../../shared/notifications/mobile-notification-identity'
import {
  PendingPushes,
  PhoneFanOut,
  type MobilePushRegistrar,
  type PhoneTry
} from './phone-fan-out'

export class RuntimeMobileNotificationController {
  private readonly recentNotices = new RecentNotices()
  private readonly attentionReads = new NotificationAttentionReadFrontiers()
  private readonly phones = new PhoneFanOut({
    desktopAway: () => this.resolveDesktopAway(),
    record: (event) => {
      try {
        this.dismissalStore?.record(event)
      } catch {
        console.warn('[notifications] Could not persist dismissal recovery state')
      }
    }
  })
  private readonly pending = new PendingPushes()
  private dismissalStore: MobileNotificationDismissalStore | null = null
  private readonly desktopClients = new DesktopClientPresenceTracker()
  private attention: AttentionGate | null = null

  /** Every alert asks it before going out. Without one, each goes out at once. */
  useAttention(gate: AttentionGate): void {
    this.attention = gate
  }

  configureDismissalStore(userDataPath: string): void {
    this.dismissalStore = new MobileNotificationDismissalStore(userDataPath)
  }

  /** Waits for the pending dismissal write without closing the store. */
  flushDismissals(): Promise<void> {
    return this.dismissalStore?.flush() ?? Promise.resolve()
  }

  closeDismissals(): Promise<void> {
    return this.dismissalStore?.close() ?? Promise.resolve()
  }

  reconcileDismissedPushes(
    delivered: readonly DeliveredNotificationIdentity[]
  ): DeliveredNotificationIdentity[] {
    return this.dismissalStore?.reconcile(delivered) ?? []
  }

  setPushRegistrar(registrar: MobilePushRegistrar | null): void {
    this.phones.pushRegistrar = registrar
  }

  async registerPushDevice(input: MobilePushRegisterInput): Promise<MobilePushRegisterResult> {
    return (
      (await this.phones.pushRegistrar?.register(input)) ?? {
        registered: false,
        reason: 'gateway_unreachable'
      }
    )
  }

  async testPushDevice(deviceId: string): Promise<MobilePushTestResult> {
    return (
      (await this.phones.pushRegistrar?.test(deviceId)) ?? {
        accepted: false,
        reason: 'unavailable'
      }
    )
  }

  async unregisterPushDevice(deviceId: string): Promise<{ unregistered: boolean }> {
    return (await this.phones.pushRegistrar?.unregister(deviceId)) ?? { unregistered: false }
  }

  /** The subset of these phones this host pushes itself; empty when it pushes none. */
  async coveredPushTokenDigests(request: PushCoverageRequest): Promise<string[]> {
    return (await this.phones.pushRegistrar?.coveredTokenDigests(request)) ?? []
  }

  /** `bindForget` runs for a connection without a live report, before it is recorded. */
  reportDesktopClientPresence(
    connectionId: string,
    away: boolean,
    bindForget: (forget: () => void) => void
  ): void {
    if (!this.desktopClients.has(connectionId)) {
      bindForget(() => this.desktopClients.forget(connectionId))
    }
    this.desktopClients.report(connectionId, away, Date.now())
  }

  // Unknown must not silence phones; require fresh desktop/local activity. Headless serves use attached desktops, whose silence means away (#31570).
  resolveDesktopAway(): boolean | undefined {
    if (this.desktopClients.anyPresent(Date.now())) {
      return false
    }
    const surface = getRuntimeDesktopSurface()
    return surface.isAwayForMobileNotifications ? surface.isAwayForMobileNotifications() : true
  }

  onDispatched(listener: (event: MobileNotificationEvent) => void): () => void {
    this.phones.listeners.add(listener)
    return () => this.phones.listeners.delete(listener)
  }

  getListenerCount(): number {
    return this.phones.listeners.size
  }

  /** Answers once it waits on disk or its push was taken; nobody needs to wait for that. `admitted`:
   *  whoever sends it asked the attention rules already. */
  dispatch(
    event: MobileNotificationEvent,
    { admitted = false, ...attempt }: PhoneTry & { admitted?: boolean } = {}
  ): Promise<AlertFate> {
    if (event.type === 'notification') {
      if (this.attentionReads.covers({ ...event, origin: event.structuredOrigin })) {
        return Promise.resolve('none')
      }
      // One the owner's own switches keep from alerting has nothing to hold back.
      if (!admitted && event.source !== 'test' && event.desktopAllowed !== false) {
        const alert = alertOfPhoneEvent(event)
        return this.unlessHeld(alert, () => {
          const pushed = this.phones.tell(event)
          this.attention?.went(alert, 'phone', pushed)
          return pushed
        })
      }
    }
    return this.phones.tell(event, attempt)
  }

  private async unlessHeld(
    alert: AttentionAlert,
    send: () => Promise<AlertOutcome>
  ): Promise<AlertFate> {
    try {
      return await sendUnlessHeld<AlertFate>(this.attention, alert, send, 'held')
    } catch (error) {
      console.warn('[notifications] an alert was not sent', error)
      return 'failed'
    }
  }

  getMissedSince(lastSeenSeq: number, epoch?: string) {
    return this.phones.replay.getMissedSince(lastSeenSeq, epoch)
  }

  getEpoch(): string {
    return this.phones.replay.epoch
  }

  dismiss(notificationId: string): void {
    this.attention?.settle(({ target }) => target.notificationId === notificationId)
    // Reads rebuild ids for alerts that never went out (chat panes, silenced workers); each would cost a silent push.
    if (this.dismissalStore && !this.dismissalStore.hasLiveDelivery(notificationId)) {
      return
    }
    void this.dispatch({ type: 'dismiss', notificationId })
  }

  private retireDelivery(delivery: DeliveredNotificationIdentity): void {
    void this.dispatch({
      type: 'dismiss',
      notificationId: delivery.notificationId,
      dismissedDelivery: {
        notificationId: delivery.notificationId,
        notificationEpoch: delivery.notificationEpoch,
        notificationSeq: delivery.notificationSeq
      }
    })
  }

  acknowledgeAttention(
    acknowledgement: NotificationAttentionAcknowledgement,
    executionHost?: MobileNotificationDispatchEvent['executionHost']
  ): void {
    this.attentionReads.accept(acknowledgement, executionHost)
    this.attention?.settle(({ target }) =>
      notificationWasAcknowledged(target, acknowledgement, executionHost)
    )
    for (const delivery of this.dismissalStore?.liveDeliveries() ?? []) {
      if (
        notificationWasAcknowledged(
          { ...delivery, origin: delivery.structuredOrigin },
          acknowledgement,
          executionHost
        )
      ) {
        this.retireDelivery(delivery)
      }
    }
  }

  reconcileStructuredPromptAttention(state: StructuredAttentionState): void {
    this.attention?.settle(({ target }) => notificationPromptWasSettled(target, state))
    for (const delivery of this.dismissalStore?.liveDeliveries() ?? []) {
      if (notificationPromptWasSettled({ ...delivery, origin: delivery.structuredOrigin }, state)) {
        this.retireDelivery(delivery)
      }
    }
  }

  async dispatchPlugin(input: {
    pluginId: string
    title: string
    body?: string
  }): Promise<{ delivered: boolean }> {
    const title = `${input.pluginId}: ${input.title}`
    const body = input.body ?? ''
    const event = { type: 'notification', source: 'plugin', title, body } as const
    const alert: AttentionAlert = {
      ...alertOfPhoneEvent(event),
      id: `plugin:${title}`,
      to: { desktop: true, phone: true }
    }
    const send = async (): Promise<{ delivered: boolean }> => {
      const banner = showBanner({ title, body })
      const pushed = this.dispatch(event, { admitted: true })
      const delivered = (await banner) === 'sent'
      this.attention?.went(alert, delivered ? 'banner' : 'phone', pushed)
      return { delivered }
    }
    return sendUnlessHeld(this.attention, alert, send, { delivered: false })
  }

  /** A banner here and a push to phones, under the notifications switch, once per cooldown for each id.
   *  Answers once it waits on disk, as soon as its banner is up, or once each phone that is to have it
   *  does; 'failed' may be tried again. */
  async dispatchOwnerNotice(
    notice: OwnerNotice,
    settings: OwnerNoticeSettings | undefined
  ): Promise<AlertFate> {
    if (settings?.enabled === false) {
      return 'none'
    }
    const alert = alertOfNotice(notice)
    return this.recentNotices.once(notice.id, () =>
      this.unlessHeld(alert, async () => {
        const banner = showNotice(notice, settings)
        const pushed = notice.phone === false ? undefined : this.pushNotices([notice])
        const shown = await banner
        if (shown === 'sent' || notice.phone !== false) {
          this.attention?.went(alert, shown === 'sent' ? 'banner' : 'phone', pushed)
        }
        return shown === 'sent' ? shown : outcomeOfAny([shown, (await pushed) ?? 'none'])
      })
    )
  }

  /** Sends what waited by one way out, which the rules let by already. When a stop came before that was
   *  written down, the next start sends it again: under one id, it takes the place of the first here and
   *  on phones, which each show one of `notices`. Says of each of them when somebody first `took` it. */
  async deliverHeld(
    notices: readonly OwnerNotice[],
    by: AlertChannel,
    settings: OwnerNoticeSettings | undefined,
    took?: (notice: OwnerNotice, at: number) => void
  ): Promise<AlertOutcome> {
    const [first] = notices
    if (!first || settings?.enabled === false) {
      return 'none'
    }
    if (by === 'desktop') {
      const shown = await showNotice(first, settings, first.id)
      if (shown === 'sent') {
        took?.(first, Date.now())
      }
      return shown
    }
    if (!this.pending.tookSoFar(first)) {
      for (const delivery of this.dismissalStore?.liveDeliveries() ?? []) {
        if (delivery.notificationId === first.id) {
          this.retireDelivery(delivery)
        }
      }
    }
    return this.pushNotices(notices, took)
  }

  /** Since when some phone has this from an earlier try, while another is still to have it. */
  pushedSince(notice: Pick<OwnerNotice, 'tryOf'>): number | undefined {
    return this.pending.since(notice)
  }

  /** All under one id at one moment, so no phone shows a second. */
  private pushNotices(
    notices: readonly OwnerNotice[],
    took?: (notice: OwnerNotice, at: number) => void
  ): Promise<AlertOutcome> {
    const emittedAt = Date.now()
    const push = (notice: OwnerNotice, attempt: PhoneTry): Promise<AlertFate> =>
      this.dispatch(phoneEventOf(notice, emittedAt), { admitted: true, ...attempt })
    return this.pending.push(notices, push, took)
  }
}
