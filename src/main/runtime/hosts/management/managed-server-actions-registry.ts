/** Desktop main publishes managed-server actions for runtime RPC; headless hosts without a registry advertise none. */
import type {
  KnotportdManagedPastLiveTerminals,
  KnotportdManagedCancelStopResult,
  KnotportdManagedDeployResult,
  KnotportdManagedForgetResult,
  KnotportdManagedRecoveryResult,
  KnotportdManagedRollbackResult,
  KnotportdManagedRuntimeStatus,
  KnotportdManagedStopResult
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'

export type ManagedServerActions = {
  /** `terminalCensus: false` reports terminals as uncounted instead of asking the server. */
  status: (
    selector: string,
    options?: { terminalCensus?: boolean }
  ) => Promise<KnotportdManagedRuntimeStatus>
  update: (
    selector: string,
    force: boolean,
    pastLiveTerminals?: KnotportdManagedPastLiveTerminals,
    /** With force, accepts that terminals knotportd runs itself end when the census cannot count them. */
    endInProcessTerminals?: boolean
  ) => Promise<KnotportdManagedDeployResult>
  rollback: (selector: string) => Promise<KnotportdManagedRollbackResult>
  /** `acceptChangedState` restores the snapshot over state a rejected build changed. */
  recover: (
    selector: string,
    acceptChangedState?: boolean
  ) => Promise<KnotportdManagedRecoveryResult>
  stop: (selector: string) => Promise<KnotportdManagedStopResult>
  cancelStop: (selector: string) => Promise<KnotportdManagedCancelStopResult>
  forget: (selector: string) => Promise<KnotportdManagedForgetResult>
  /** Forget only while another saved entry still manages the same server. */
  forgetRedundant: (selector: string) => Promise<KnotportdManagedForgetResult>
}

let registered: ManagedServerActions | null = null

export function registerManagedServerActions(actions: ManagedServerActions | null): void {
  registered = actions
}

export function getManagedServerActions(): ManagedServerActions | null {
  return registered
}
