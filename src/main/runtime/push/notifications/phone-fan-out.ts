// One event on its way to the owner's phones: to whoever listens now, and through the push service, which
// says what became of it.
import { reserveNotificationCooldown } from '../../../../shared/notifications/notification-burst-cooldown'
import type {
  MobilePushRegisterInput,
  MobilePushRegisterResult,
  MobilePushTestResult
} from '../../../../shared/notifications/mobile-push-contract'
// Shared contract, not the dispatcher: phones typecheck this file and must not pull in Node timers.
import type { NotificationPushCoverageRequest as PushCoverageRequest } from '../../../../shared/rpc-contract/notifications/notifications-params'
import {
  outcomeOfEach,
  type AlertFate,
  type AlertOutcome
} from '../../../attention/attention-alert'
import { notifyRuntimeListeners } from '../../events/runtime-listener-delivery'
import type { DismissalEvent } from './mobile-notification-dismissal-entries'
import type { MobileNotificationEvent } from './mobile-notification-event'
import { MobileNotificationReplayBuffer } from './mobile-notification-replay'
import type { OwnerNotice } from './owner-notice'

/** When each of these phones took it. */
export type PhonesThatTook = Map<string, number>
type ReadonlyPhonesThatTook = ReadonlyMap<string, number>

/** The desktop push service, once it exists; absent on hosts that never started one. */
export type MobilePushRegistrar = {
  /** Pushes it to every phone that is to have it, but those that `took` it before, and counts those that
   *  take it now among them. 'none' when there is no such phone. */
  push(event: MobileNotificationEvent, took?: PhonesThatTook): Promise<AlertOutcome>
  test(deviceId: string): Promise<MobilePushTestResult>
  register(input: MobilePushRegisterInput): Promise<MobilePushRegisterResult>
  unregister(deviceId: string): Promise<{ unregistered: boolean }>
  coveredTokenDigests(request: PushCoverageRequest): Promise<string[]>
}

const MOST_PENDING = 200

export type PhoneTry = { again?: boolean; took?: PhonesThatTook }

/** News that some phone is still to have, and the phones that took it already, by `OwnerNotice.tryOf`. Kept
 *  in memory: after a restart it goes to all of them again, where it takes the place of the first. */
export class PendingPushes {
  private readonly pending = new Map<string, ReadonlyPhonesThatTook>()

  tookSoFar({ tryOf }: Pick<OwnerNotice, 'tryOf'>): ReadonlyPhonesThatTook | undefined {
    return tryOf === undefined ? undefined : this.pending.get(tryOf)
  }

  /** When the first of them took it. */
  since(notice: Pick<OwnerNotice, 'tryOf'>): number | undefined {
    const took = this.tookSoFar(notice)
    return took?.size ? Math.min(...took.values()) : undefined
  }

  /** Pushes one piece of news in all its wordings, of which each phone shows one, to those that do not have
   *  it. Says of each wording when a phone first `took` it, also when another did not. */
  async push(
    notices: readonly OwnerNotice[],
    push: (notice: OwnerNotice, attempt: PhoneTry) => Promise<AlertFate>,
    took?: (notice: OwnerNotice, at: number) => void
  ): Promise<AlertOutcome> {
    const before = notices[0] && this.tookSoFar(notices[0])
    const all = new Map(before)
    const fates = await Promise.all(
      notices.map(async (notice) => {
        const phones = new Map(before)
        const fate = await push(notice, { again: before !== undefined, took: phones })
        const anew = [...phones].filter(([phone]) => !before?.has(phone))
        if (fate === 'sent' || anew.length > 0) {
          took?.(notice, Math.min(Date.now(), ...anew.map(([, at]) => at)))
        }
        anew.forEach(([phone, at]) => all.set(phone, at))
        return fate
      })
    )
    const outcome = outcomeOfEach(fates.flatMap((fate) => (fate === 'held' ? [] : fate)))
    this.note(notices[0]?.tryOf, outcome === 'failed' ? all : undefined)
    return outcome
  }

  private note(tryOf: string | undefined, took: ReadonlyPhonesThatTook | undefined): void {
    if (tryOf === undefined) {
      return
    }
    this.pending.delete(tryOf)
    if (took) {
      this.pending.set(tryOf, took)
    }
    for (const oldest of [...this.pending.keys()].slice(0, -MOST_PENDING)) {
      this.pending.delete(oldest)
    }
  }
}

export class PhoneFanOut {
  readonly listeners = new Set<(event: MobileNotificationEvent) => void>()
  readonly replay = new MobileNotificationReplayBuffer()
  pushRegistrar: MobilePushRegistrar | null = null
  private readonly legacyCooldown = new Map<string, number>()

  constructor(
    private readonly host: {
      desktopAway: () => boolean | undefined
      /** Keeps what a phone may have to take back later. */
      record: (event: DismissalEvent) => void
    }
  ) {}

  /** `again`: some phone did not take its push before. Whoever listens has it since then, so only that is
   *  tried, for all but those that `took` it. */
  async tell(
    event: MobileNotificationEvent,
    { again = false, took }: PhoneTry = {}
  ): Promise<AlertOutcome> {
    if (again && !this.pushRegistrar) {
      return 'failed'
    }
    if (event.type === 'notification') {
      event = {
        ...event,
        // Decide once before recording so reconnect and buffer eviction cannot reset cooldown.
        legacySocketAllowed: !again && this.isNewToLegacySockets(event),
        desktopAway: this.host.desktopAway()
      }
    }
    const sent = {
      ...event,
      notificationSeq: this.replay.record(event),
      notificationEpoch: this.replay.epoch
    }
    this.host.record(sent)
    if (!again) {
      notifyRuntimeListeners(this.listeners, (listener) => listener(sent), 'mobile-notification')
    }
    try {
      return this.pushRegistrar ? await this.pushRegistrar.push(sent, took) : 'failed'
    } catch (error) {
      console.warn('[notifications] a push could not be handed over', error)
      return 'failed'
    }
  }

  private isNewToLegacySockets(
    event: Extract<MobileNotificationEvent, { type: 'notification' }>
  ): boolean {
    return (
      event.desktopAllowed !== false &&
      (event.emittedAt === undefined ||
        reserveNotificationCooldown(
          this.legacyCooldown,
          JSON.stringify([event.executionHost, event.attentionKey ?? event.worktreeId ?? 'global']),
          event.emittedAt
        ))
    )
  }
}
