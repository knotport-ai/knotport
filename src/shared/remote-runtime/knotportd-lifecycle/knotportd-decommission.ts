import type { KnotportdManagedRefusal } from './knotportd-managed-runtime'
import type { KnotportdDaemonRetirementVerdict } from './knotportd-stop-request'

export type KnotportdDecommissionResult =
  | {
      outcome: 'decommissioned'
      version: string
      /** The daemon's fate: `retired`, or kept with its terminals (`live`/`unverifiable`). */
      retirement: KnotportdDaemonRetirementVerdict
    }
  | KnotportdManagedRefusal
