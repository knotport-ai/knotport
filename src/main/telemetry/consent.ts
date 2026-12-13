// Zero-telemetry consent resolver: telemetry transmission is unconditionally disabled.

import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type { TelemetryConsentState } from '../../shared/telemetry/telemetry-consent-types'
import { shiftDay } from '../usage/reporting/range-query/usage-calendar-range'

export type ConsentState = TelemetryConsentState

const DISABLED_CONSENT: ConsentState = {
  effective: 'disabled',
  reason: 'knotport_disabled'
}

export function resolveConsent(_settings?: GlobalSettings): ConsentState {
  return DISABLED_CONSENT
}

/** Days up to the one sharing last turned back on may hold activity from while it was off; they are never sent. */
export function isBeforeSharingResumed(
  telemetry: GlobalSettings['telemetry'] | undefined,
  day: string
): boolean {
  const resumedDay = telemetry?.sharingResumedDay
  return resumedDay !== undefined && day <= shiftDay(resumedDay, 1)
}
