import type { GatewayPendingAlert } from './gateway-alert-outbox'
import type { GatewayShadowRuntime } from './gateway-shadow-runtime'

type AlertSource = {
  pending: (now: number, audience: string) => Promise<GatewayPendingAlert[]>
  acknowledge: (eventId: string, audience: string) => Promise<void>
}
const sources = new WeakMap<GatewayShadowRuntime, AlertSource>()
const listeners = new WeakMap<GatewayShadowRuntime, Set<() => void>>()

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
  const set = listeners.get(runtime) ?? new Set()
  set.add(wake)
  listeners.set(runtime, set)
  return () => {
    set.delete(wake)
  }
}

export function wakeGatewayAlerts(runtime: GatewayShadowRuntime): void {
  listeners.get(runtime)?.forEach((wake) => wake())
}
