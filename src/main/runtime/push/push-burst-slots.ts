import {
  isNotificationCooldownActive,
  reserveNotificationCooldown
} from '../../../shared/notifications/notification-burst-cooldown'
import type { NotificationPushCoverageRequest } from '../../../shared/rpc-contract/notifications/notifications-params'
import type { AlertOutcome } from '../../attention/attention-alert'

// Keyed news is announced once by its producer, so only its own repeat may collapse it.
export function pushBurstSubject(event: { attentionKey?: string; worktreeId?: string }): string {
  return event.attentionKey ?? event.worktreeId ?? 'global'
}

function slotKey(holder: string, subject: string): string {
  return JSON.stringify([holder, subject])
}

const digestHolder = (tokenDigest: string): string => `digest:${tokenDigest}`

/** A phone's re-paired rows share its token digest, so they share one slot; a legacy row holds its own. */
export function pushBurstHolder(deviceId: string, tokenDigest: string | undefined): string {
  return tokenDigest === undefined ? `device:${deviceId}` : digestHolder(tokenDigest)
}

/** How a mirroring host reads a mirrored session's execution host's burst slots. */
export type ExecutionHostPushCoverage = {
  /** Token digests of phones the execution host already pushed; empty when it can't say. */
  ask: (
    executionHost: string,
    request: NotificationPushCoverageRequest
  ) => Promise<ReadonlySet<string>>
}

type SlotDevice = { pushRegistration?: { tokenDigest?: string } }

/** The push a slot is held for. */
export type SlotDelivery = {
  /** The token digest of the phone registration the gateway took it for, as it first answered. */
  digest: Promise<string | undefined>
  /** What became of it, with every try it was given. */
  outcome: Promise<AlertOutcome>
}

/** One push per phone and subject per cooldown, whichever host's push the gateway took first. */
export class PushBurstSlots {
  private readonly reservedAt = new Map<string, number>()
  private readonly deliveries = new Map<string, SlotDelivery>()

  /** The slot this push holds for a pushBurstHolder key, or null while an earlier push holds it. */
  reserve(holder: string, subject: string, at: number): string | null {
    const slot = slotKey(holder, subject)
    if (!reserveNotificationCooldown(this.reservedAt, slot, at)) {
      return null
    }
    this.deliveries.delete(slot)
    // Bounded by the cooldown map, which forgets expired slots.
    for (const key of this.deliveries.keys()) {
      if (!this.reservedAt.has(key)) {
        this.deliveries.delete(key)
      }
    }
    return slot
  }

  /** A slot is held only for a push its phone has or is getting: one that did not reach it lets the next
   *  through at once, unless that holds the slot by then. */
  recordDelivery(slot: string, delivery: SlotDelivery): void {
    this.deliveries.set(slot, delivery)
    void delivery.outcome.then((outcome) => {
      if (outcome !== 'sent' && this.deliveries.get(slot) === delivery) {
        this.deliveries.delete(slot)
        this.reservedAt.delete(slot)
      }
    })
  }

  /** What becomes of the earlier push that holds this slot, for the one it keeps back. */
  async heldBy(holder: string, subject: string): Promise<AlertOutcome> {
    return (await this.deliveries.get(slotKey(holder, subject))?.outcome) ?? 'failed'
  }

  /** Of the asked phones, those a push the gateway took holds the subject's slot for. */
  async coveredDigests(
    devices: readonly SlotDevice[],
    request: NotificationPushCoverageRequest,
    now: number
  ): Promise<string[]> {
    const registered = new Set(
      devices.flatMap(({ pushRegistration }) => pushRegistration?.tokenDigest ?? [])
    )
    const asked = [...new Set(request.tokenDigests)].filter((digest) => registered.has(digest))
    const answers = asked.map(async (digest) => {
      const slot = slotKey(digestHolder(digest), request.subject)
      const at = this.reservedAt.get(slot)
      const held = isNotificationCooldownActive(at, now)
      return held && (await this.deliveries.get(slot)?.digest) === digest ? [digest] : []
    })
    return (await Promise.all(answers)).flat()
  }
}
