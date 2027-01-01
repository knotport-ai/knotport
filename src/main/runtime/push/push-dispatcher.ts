// Send background push after socket fan-out without making sockets wait or fail on gateway results.
import {
  allowsMobilePushDelivery,
  mobilePushAlertContent
} from '../../../shared/notifications/mobile-push-alert'
import { outcomeOfEach, type AlertOutcome } from '../../attention/attention-alert'
import type { PhonesThatTook } from './notifications/phone-fan-out'
import type { MobileNotificationEvent } from './notifications/runtime-mobile-notification-controller'
import {
  PushBurstSlots,
  pushBurstSubject,
  type ExecutionHostPushCoverage
} from './push-burst-slots'
import type { PushGatewayClient, PushSendNotification } from './push-gateway-client'
import { PushOutcomeCounters } from './push-outcome-counters'
import {
  NOTIFICATION_PUSH_COVERAGE_MAX_DIGESTS,
  type NotificationPushCoverageRequest
} from '../../../shared/rpc-contract/notifications/notifications-params'
import {
  buildMobilePushNotificationPayload,
  redactedMobilePushNotificationId,
  type MobilePushDeliveryMode
} from './mobile-push-delivery-policy'

import {
  dropDeadPushRegistrations,
  livePushTargets,
  type PushDispatcherRegistry,
  type PushTarget
} from './push-target-registry'
import {
  holderOf,
  NOBODY_REACHED,
  noted,
  outcomeFor,
  outcomesOf,
  outcomeUnregistered,
  type PushTry
} from './push-tries'

export {
  dropDeadPushRegistrations,
  livePushTargets,
  type PushDispatcherRegistry
} from './push-target-registry'

const PUSH_RETRY_DELAY_MS = 2_000
// Split requests at the gateway's per-send limit so extra paired phones still receive notifications.
export const MAX_REGISTRATIONS_PER_SEND = 20

type PushDispatcherOptions = {
  client: Pick<PushGatewayClient, 'send'>
  registry: PushDispatcherRegistry
  deliveryMode?: MobilePushDeliveryMode
  /** Test seam: lets a suite drive the single retry without real time. */
  scheduleRetry?: (run: () => void, delayMs: number) => void
  coverage?: ExecutionHostPushCoverage
  onRegistrationsDropped?: () => void
  suppressTarget?: (event: MobileNotificationEvent, target: PushTarget) => boolean
}

export type PushCoverageRequest = NotificationPushCoverageRequest

const NO_COVERAGE: ReadonlySet<string> = new Set()

export class PushDispatcher {
  private readonly slots = new PushBurstSlots()
  private readonly outcomes = new PushOutcomeCounters()
  private stopped = false
  private readonly client: Pick<PushGatewayClient, 'send'>
  private readonly registry: PushDispatcherRegistry
  private readonly deliveryMode: MobilePushDeliveryMode
  private readonly scheduleRetry: (run: () => void, delayMs: number) => void
  private readonly coverage: ExecutionHostPushCoverage | undefined
  private readonly onRegistrationsDropped: (() => void) | undefined
  private readonly suppressTarget: PushDispatcherOptions['suppressTarget']

  constructor(options: PushDispatcherOptions) {
    this.coverage = options.coverage
    this.onRegistrationsDropped = options.onRegistrationsDropped
    this.suppressTarget = options.suppressTarget
    this.client = options.client
    this.registry = options.registry
    this.deliveryMode = options.deliveryMode ?? 'full'
    this.scheduleRetry =
      options.scheduleRetry ??
      ((run, delayMs) => {
        // Why: a pending push retry must never hold the app open at quit.
        setTimeout(run, delayMs).unref?.()
      })
  }

  start(): void {
    this.stopped = false
  }

  stop(): void {
    this.stopped = true
    this.outcomes.flush()
  }

  /** Answers once it is known whether the gateway took it for each phone that is to have it. Nobody has to
   *  wait for that. `took`: the phones that have it from an earlier try, to which this one adds. */
  enqueue(event: MobileNotificationEvent, took: PhonesThatTook = new Map()): Promise<AlertOutcome> {
    if (this.stopped || this.deliveryMode === 'disabled') {
      return Promise.resolve(this.stopped ? 'failed' : 'none')
    }
    const executionHost = event.type === 'notification' ? event.executionHost : undefined
    const tokenDigests = executionHost
      ? livePushTargets(this.registry.listDevices(), Date.now()).flatMap(({ registration }) =>
          registration.tokenDigest && allowsMobilePushDelivery(registration.filter, event)
            ? [registration.tokenDigest]
            : []
        )
      : []
    if (!this.coverage || event.type !== 'notification' || !executionHost || !tokenDigests.length) {
      return this.send(event, NO_COVERAGE, took)
    }
    // A mirrored session's own host may already have pushed the phones it has; this copy is for the rest.
    return this.coverage
      .ask(executionHost, {
        // Phones past the cap are not asked about, so they keep this desktop's copy.
        tokenDigests: tokenDigests.slice(0, NOTIFICATION_PUSH_COVERAGE_MAX_DIGESTS),
        subject: pushBurstSubject(event)
      })
      .catch((error: unknown) => {
        console.warn('[push] Could not ask the execution host which phones it pushes:', error)
        return NO_COVERAGE
      })
      .then((covered) => (this.stopped ? 'failed' : this.send(event, covered, took)))
  }

  /** Of these phones, the ones a push the gateway took already holds the subject's slot for. */
  async coveredTokenDigests(request: PushCoverageRequest): Promise<string[]> {
    return !this.stopped && this.deliveryMode !== 'disabled'
      ? this.slots.coveredDigests(this.registry.listDevices(), request, Date.now())
      : []
  }

  private async send(
    event: MobileNotificationEvent,
    covered: ReadonlySet<string>,
    took: PhonesThatTook
  ): Promise<AlertOutcome> {
    try {
      const plan = this.planSend(event, covered, took)
      if (!plan) {
        return 'none'
      }
      const outcomes = [...plan.known]
      for (const sound of [true, false]) {
        const targets = plan.targets.filter(
          (target) => (target.registration.filter.sound !== false) === sound
        )
        for (let start = 0; start < targets.length; start += MAX_REGISTRATIONS_PER_SEND) {
          const batch = targets.slice(start, start + MAX_REGISTRATIONS_PER_SEND)
          const notification = { ...plan.notification, ...(!sound ? { sound: false } : {}) }
          const first = this.deliver(batch, notification)
          const last = first.then((tried) => this.settled(tried, batch, notification))
          for (const target of batch) {
            const outcome = last.then((tried) => outcomeFor(tried, target))
            if (target.slot) {
              const { tokenDigest } = target.registration
              const digest = first.then((tried) =>
                outcomeFor(tried, target) === 'sent' ? tokenDigest : undefined
              )
              this.slots.recordDelivery(target.slot, { digest, outcome })
            }
            outcomes.push(noted(outcome, holderOf(target), took))
          }
        }
      }
      return outcomeOfEach(await Promise.all(outcomes))
    } catch (error) {
      console.warn('[push] Failed to prepare a push notification:', error)
      return 'failed'
    }
  }

  /** Retry transport misses once; an identical refused payload will be refused again. */
  private async settled(
    tried: PushTry,
    batch: readonly PushTarget[],
    notification: PushSendNotification
  ): Promise<PushTry> {
    return tried.again
      ? new Promise<PushTry>((resolve) =>
          this.scheduleRetry(() => resolve(this.deliver(batch, notification)), PUSH_RETRY_DELAY_MS)
        )
      : tried
  }

  /** Whom to push it to. `known`: what is known, or will be, of the phones that need no push of this. */
  private planSend(
    event: MobileNotificationEvent,
    covered: ReadonlySet<string>,
    took: PhonesThatTook
  ): {
    targets: PushTarget[]
    known: Promise<AlertOutcome>[]
    notification: PushSendNotification
  } | null {
    if (event.type === 'dismiss') {
      const target = event.dismissedDelivery ?? event
      if (target.notificationSeq === undefined || !target.notificationEpoch) {
        return null
      }
      return {
        targets: livePushTargets(this.registry.listDevices(), Date.now()),
        known: [],
        notification: {
          kind: 'dismiss',
          expiresAt: Date.now() + 300_000,
          notificationId:
            this.deliveryMode === 'redacted'
              ? redactedMobilePushNotificationId(target.notificationId)
              : target.notificationId,
          notificationSeq: target.notificationSeq,
          notificationEpoch: target.notificationEpoch,
          source: 'agent-task-complete',
          agentState: null,
          title: 'Knotport',
          body: '',
          sound: false
        }
      }
    }
    const content = mobilePushAlertContent(event)
    if (!content) {
      return null
    }
    // Everything that can fail comes before the first slot is taken.
    const notification = buildMobilePushNotificationPayload(this.deliveryMode, event, content)
    const wanted = livePushTargets(this.registry.listDevices(), Date.now()).filter(
      (target) =>
        allowsMobilePushDelivery(target.registration.filter, event) &&
        !this.suppressTarget?.(event, target) &&
        !covered.has(target.registration.tokenDigest ?? '')
    )
    const targets: PushTarget[] = []
    const known: Promise<AlertOutcome>[] = []
    for (const target of wanted) {
      const holder = holderOf(target)
      if (took.has(holder)) {
        known.push(Promise.resolve('sent'))
      } else if (event.emittedAt === undefined) {
        targets.push(target)
      } else {
        const subject = pushBurstSubject(event)
        const slot = this.slots.reserve(holder, subject, event.emittedAt)
        if (slot) {
          targets.push({ ...target, slot })
        } else {
          known.push(noted(this.slots.heldBy(holder, subject), holder, took))
        }
      }
    }
    return { targets, known, notification }
  }

  private async deliver(
    targets: readonly PushTarget[],
    notification: PushSendNotification
  ): Promise<PushTry> {
    if (this.stopped) {
      return NOBODY_REACHED
    }
    const currentTargets = targets.filter((target) =>
      this.registry
        .listDevices()
        .some(
          (device) =>
            device.deviceId === target.deviceId &&
            device.pushRegistration === target.registration &&
            target.registration.expiresAt > Date.now()
        )
    )
    const became = new Map(
      targets
        .filter((target) => !currentTargets.includes(target))
        .map((target) => [
          target.registration.registrationId,
          outcomeUnregistered(this.registry, target)
        ])
    )
    if (!currentTargets.length) {
      return { became }
    }
    try {
      const result = await this.client.send({
        registrationIds: currentTargets.map((target) => target.registration.registrationId),
        notification
      })
      if (this.stopped) {
        return NOBODY_REACHED
      }
      if (result.ok) {
        for (const entry of result.results) {
          if (entry.status === 'error' || entry.status === 'rate_limited') {
            this.outcomes.record(entry.status)
          }
        }
        if (dropDeadPushRegistrations(this.registry, targets, result.results)) {
          this.onRegistrationsDropped?.()
        }
        const said = outcomesOf(this.registry, currentTargets, result.results)
        return { became: new Map([...became, ...said]) }
      }
      this.outcomes.record(result.reason)
      return { became, again: result.reason === 'unreachable' }
    } catch (error) {
      console.warn('[push] Push send failed:', error)
      return { became }
    }
  }
}
