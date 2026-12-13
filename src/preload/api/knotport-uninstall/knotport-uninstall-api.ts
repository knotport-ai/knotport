import type {
  KnotportUninstallFinishAction,
  KnotportUninstallPlan,
  KnotportUninstallRunStepArgs
} from '../../../shared/uninstall/knotport-uninstall-types'

export type KnotportUninstallApi = {
  /** Read-only: what the cleanup would change on this machine. */
  getPlan: () => Promise<KnotportUninstallPlan>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (args: KnotportUninstallRunStepArgs) => Promise<KnotportUninstallPlan>
  finish: (action: KnotportUninstallFinishAction) => Promise<void>
}
