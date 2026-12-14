import type { RuntimeNavigationTarget } from '../../../../shared/remote-runtime/session-graph/runtime-navigation'
import type { RpcCallerScope } from '../../rpc/callers/rpc-caller-scope'
export type HostWindowOutcome = 'requested' | 'none' | 'unavailable'
export type WorktreeActivationOptions = {
  notifyClients?: boolean
  clientKind?: 'mobile' | 'runtime'
  navigation?: RuntimeNavigationTarget
  /** Whose read clears the unread mark: a teammate's leaves the owner's (rule 6). */
  reader: RpcCallerScope | undefined
}

export type WorktreeActivationResult = {
  repoId: string
  worktreeId: string
  activated: boolean
  /** unsupported-headless means no renderer holds wake records; clients must not claim agents resumed. */
  sleepingAgentWake: 'requested' | 'unsupported-headless' | 'not-applicable'
  /** Request delivery to the host window, without an acknowledgement of navigation. */
  hostWindow?: HostWindowOutcome
}
