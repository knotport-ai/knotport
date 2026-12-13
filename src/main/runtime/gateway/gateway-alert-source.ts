import type { GatewayPendingAlert } from './gateway-alert-outbox'
import type { GatewayShadowRuntime } from './gateway-shadow-runtime'

type AlertSource = {
  pending: (now: number) => Promise<GatewayPendingAlert[]>
  acknowledge: (eventId: string) => Promise<void>
}
const sources = new WeakMap<GatewayShadowRuntime, AlertSource>()
const listeners = new WeakMap<GatewayShadowRuntime, () => void>()

export function gatewayAlertSource(runtime: GatewayShadowRuntime): AlertSource | undefined {
  return sources.get(runtime)
}

export function setGatewayAlertSource(
  runtime: GatewayShadowRuntime,
  source: AlertSource | null
): void {
  if (source) {
    sources.set(runtime, source)
  } else {
    sources.delete(runtime)
  }
}

export function onGatewayAlertAvailable(
  runtime: GatewayShadowRuntime,
  wake: () => void
): () => void {
  listeners.set(runtime, wake)
  return () => {
    if (listeners.get(runtime) === wake) {
      listeners.delete(runtime)
    }
  }
}

export function wakeGatewayAlerts(runtime: GatewayShadowRuntime): void {
  listeners.get(runtime)?.()
}
