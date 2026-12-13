import type { KnotportdSettlementMaintenance } from './serve-knotportd-cutover-settlement'
import type { RunningKnotportdCandidate } from './serve-knotportd-activation'

export type SupervisedKnotportdCutoverResult =
  | { kind: 'none' }
  /** `running` is null when the child ended during the commit: boot the committed slot. */
  | {
      kind: 'activated'
      running: RunningKnotportdCandidate | null
      maintenance: KnotportdSettlementMaintenance
    }
  /** State is proven as the incumbent left it: start the incumbent again. */
  | { kind: 'rolled-back'; maintenance: KnotportdSettlementMaintenance | null }
  | { kind: 'interrupted' }
  /** Fence, journal and snapshot are retained; nothing may be started against this profile. */
  | { kind: 'fenced'; reason: string }
  /** The journal decides at the next boot selection. */
  | { kind: 'unresolved'; reason: string }
