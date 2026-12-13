import type {
  GatewayCursor,
  GatewayEventFrame,
  GatewaySnapshot
} from '../../../shared/gateway/gateway-v1'
import type { GatewayFact, GatewayShadowScope } from './gateway-shadow-store'
import type { GatewayInformation } from './gateway-shadow'

export const GATEWAY_SHADOW_WORKER_MODE = 'gateway-shadow'

export type GatewayWorkerOperations = {
  orchestration: { args: [taskFile: string, botWorkFile: string]; value: GatewayFact[] }
  botItems: { args: [path: string, now: number]; value: GatewayFact[] }
  reconcile: { args: [scope: GatewayShadowScope, facts: readonly GatewayFact[]]; value: void }
  recordInformation: { args: [attention: GatewayInformation]; value: void }
  snapshot: { args: []; value: GatewaySnapshot }
  eventsAfter: { args: [cursor: GatewayCursor]; value: GatewayEventFrame[] }
}

export type GatewayWorkerOperation = keyof GatewayWorkerOperations
export type GatewayWorkerRequest = {
  [K in GatewayWorkerOperation]: {
    id: number
    operation: K
    args: GatewayWorkerOperations[K]['args']
  }
}[GatewayWorkerOperation]

export type GatewayWorkerResponse =
  | { id: number; ok: true; value: GatewayWorkerOperations[GatewayWorkerOperation]['value'] }
  | { id: number; ok: false }
