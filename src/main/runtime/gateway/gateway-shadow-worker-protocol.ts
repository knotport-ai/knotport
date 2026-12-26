import type {
  GatewayCursor,
  GatewayCommandReceipt,
  GatewayDecisionResolution,
  GatewayEventFrame,
  GatewaySnapshot
} from '../../../shared/gateway/gateway-v1'
import type { GatewayFact } from './gateway-shadow-facts'
import type { GatewayInformation, GatewayShadowScope } from './gateway-shadow'
import type { GatewayPendingAlert } from './gateway-alert-outbox'
import type {
  GatewayClaimResult,
  GatewayCommandClaim,
  GatewayCommandFinish,
  GatewayStartedTask
} from './gateway-command-ledger'

export const GATEWAY_SHADOW_WORKER_MODE = 'gateway-shadow'

export type GatewayWorkerOperations = {
  orchestration: { args: [taskFile: string, botWorkFile: string]; value: GatewayFact[] }
  botItems: { args: [path: string, now: number, goalsPath: string]; value: GatewayFact[] }
  reconcile: {
    args: [scope: GatewayShadowScope, facts: readonly GatewayFact[], audience: string | null]
    value: void
  }
  recordInformation: { args: [attention: GatewayInformation, audience: string | null]; value: void }
  snapshot: { args: []; value: GatewaySnapshot }
  eventsAfter: { args: [cursor: GatewayCursor]; value: GatewayEventFrame[] }
  claimCommand: { args: [input: GatewayCommandClaim]; value: GatewayClaimResult }
  finishCommand: { args: [input: GatewayCommandFinish]; value: GatewayCommandReceipt }
  decisionResolution: { args: [id: string]; value: GatewayDecisionResolution | undefined }
  tracksSession: { args: [id: string]; value: boolean }
  runningTasks: { args: []; value: GatewayStartedTask[] }
  pendingAlerts: { args: [now: number, audience: string]; value: GatewayPendingAlert[] }
  acknowledgeAlert: { args: [eventId: string, audience: string]; value: void }
  settleTask: {
    args: [id: string, status: 'completed' | 'failed' | 'cancelled', at: number]
    value: void
  }
  dispatchAnnouncement: {
    args: [path: string, origin: NonNullable<GatewayInformation['origin']>]
    value: boolean
  }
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
