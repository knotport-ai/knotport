// Zero-telemetry client: no third-party analytics SDK, no network transmission, and no background tracking.

import type * as events from '../../shared/telemetry/telemetry-event-classification'
import type { OptInVia } from '../../shared/telemetry/schemas/telemetry-property-schemas'
import type { Store } from '../persistence/loading-store/store'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { setRolloutInstallId } from '../updater/rollout/rollout-flags'

export type StartScheduler = (start: () => void) => void

let storeRef: Store | null = null

export function initTelemetry(store: Store, _scheduleStart?: StartScheduler): void {
  storeRef = store
  // Local-only rollout bucketing; nothing leaves the machine.
  setRolloutInstallId(store.getSettings().telemetry?.installId ?? null)
}

export const isTelemetryInitialized = (): boolean => storeRef !== null

export const telemetrySettings = (): GlobalSettings['telemetry'] | undefined =>
  storeRef?.getSettings().telemetry

export function isTelemetryEnabled(): boolean {
  return false
}

export function onTelemetryAvailable(_listener: () => void): () => void {
  return () => {}
}

export function track<N extends events.EventName>(_name: N, _props: events.EventProps<N>): boolean {
  return false
}

export async function setOptIn(_via: OptInVia, _optedIn: boolean): Promise<void> {}

export async function persistBannerAcknowledgeWithoutEmitting(): Promise<void> {}

export function trackAppOpenedOnce(): void {}

export async function shutdownTelemetry(): Promise<void> {}

export function _setStoreForTests(store: Store | null): void {
  storeRef = store
}
