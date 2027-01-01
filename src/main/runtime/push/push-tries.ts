// What became of a push, phone by phone, so what one of them did not take is tried again for that one.
import type { AlertOutcome } from '../../attention/attention-alert'
import type { PhonesThatTook } from './notifications/phone-fan-out'
import { pushBurstHolder } from './push-burst-slots'
import type { PushSendResult } from './push-gateway-client'
import {
  livePushTargets,
  type PushDispatcherRegistry,
  type PushTarget
} from './push-target-registry'

/** One try at a batch of phones: what became of it for each, by registration. One it says nothing of was
 *  not reached. */
export type PushTry = { became: ReadonlyMap<string, AlertOutcome>; again?: boolean }

export const NOBODY_REACHED: PushTry = { became: new Map() }

export const outcomeFor = ({ became }: PushTry, { registration }: PushTarget): AlertOutcome =>
  became.get(registration.registrationId) ?? 'failed'

export const holderOf = ({ deviceId, registration }: PushTarget): string =>
  pushBurstHolder(deviceId, registration.tokenDigest)

/** Counts this phone among those that have it, once it does. */
export async function noted(
  outcome: Promise<AlertOutcome>,
  holder: string,
  took: PhonesThatTook
): Promise<AlertOutcome> {
  if ((await outcome) === 'sent') {
    took.set(holder, Date.now())
  }
  return outcome
}

/** A phone that is gone needs no other try. One that registered anew meanwhile does, under that. */
export function outcomeUnregistered(
  registry: PushDispatcherRegistry,
  target: PushTarget
): AlertOutcome {
  return livePushTargets(registry.listDevices(), Date.now()).some(
    (other) =>
      other.registration !== target.registration &&
      (other.deviceId === target.deviceId || holderOf(other) === holderOf(target))
  )
    ? 'failed'
    : 'none'
}

/** What the gateway says of these phones. It leaves out those it would not take now. */
export function outcomesOf(
  registry: PushDispatcherRegistry,
  targets: readonly PushTarget[],
  results: readonly PushSendResult[]
): [registrationId: string, AlertOutcome][] {
  return targets.flatMap((target): [string, AlertOutcome][] => {
    const { registrationId } = target.registration
    const status = results.find((entry) => entry.registrationId === registrationId)?.status
    return status === 'queued'
      ? [[registrationId, 'sent']]
      : status === 'dead'
        ? [[registrationId, outcomeUnregistered(registry, target)]]
        : []
  })
}
