import { KnotportdBindAddressError } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-bind-address'
import { KnotportdBundledRuntimeError } from '../runtime-launch/knotportd-bundled-runtime'
import { KnotportdInstanceLockError } from '../instance-lock/knotportd-data-root-privacy'
import { ProfileStateAccessError } from '../../persistence/profile-state/access/profile-state-access-error'
import { KNOTPORTD_EXIT_CONFIGURATION } from './knotportd-configuration-exit'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { KNOTPORTD_EXIT_TERMINALS_NOT_DURABLE } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { KnotportdTerminalsNotDurableError } from './knotportd-serve-supervision'

export const KNOTPORTD_EXIT_FAILED = 1

export function resolveKnotportdExitCode(error: unknown): number {
  // Supervisors wait for an existing holder instead of abandoning the host.
  if (
    error instanceof KnotportdInstanceLockError &&
    error.code === 'knotportd_instance_lock_holder_unverifiable'
  ) {
    return SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
  }
  if (error instanceof KnotportdTerminalsNotDurableError) {
    return KNOTPORTD_EXIT_TERMINALS_NOT_DURABLE
  }
  return error instanceof KnotportdInstanceLockError ||
    error instanceof KnotportdBindAddressError ||
    error instanceof KnotportdBundledRuntimeError ||
    error instanceof ProfileStateAccessError
    ? KNOTPORTD_EXIT_CONFIGURATION
    : KNOTPORTD_EXIT_FAILED
}
