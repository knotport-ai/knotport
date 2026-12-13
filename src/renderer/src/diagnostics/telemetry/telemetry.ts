// Zero-telemetry renderer wrapper: all telemetry functions are deterministic no-ops.

import type {
  EventName,
  EventProps
} from '../../../../shared/telemetry/telemetry-event-classification'
import type { TelemetryConsentState } from '../../../../shared/telemetry/telemetry-consent-types'

import '../../../../shared/agent-status/identity/agent-kind'

const DISABLED_CONSENT: TelemetryConsentState = {
  effective: 'disabled',
  reason: 'knotport_disabled'
}

export function recordAdmittedTerminalUserInput(): void {}

export function track<N extends EventName>(_name: N, _props: EventProps<N>): void {}

export function trackWithResult<N extends EventName>(
  _name: N,
  _props: EventProps<N>
): Promise<boolean | void> {
  return Promise.resolve(false)
}

export function setOptIn(_optedIn: boolean): Promise<void> {
  return Promise.resolve()
}

export function getConsentState(): Promise<TelemetryConsentState> {
  return Promise.resolve(DISABLED_CONSENT)
}

export function acknowledgeBanner(): Promise<void> {
  return Promise.resolve()
}
