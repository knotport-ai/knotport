import {
  HARNESS_ISOLATION_REASONS,
  HARNESS_PROFILES,
  isHarnessIsolationReason,
  isHarnessProfile,
  type HarnessIsolationReason,
  type HarnessProfile
} from '../../shared/harness/harness-profile'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

type Flags = Map<string, string | boolean>

/** `--harness-profile <frontier-native|guided>`, or null when absent. */
export function readHarnessProfileFlag(flags: Flags): HarnessProfile | null {
  const value = getOptionalStringFlag(flags, 'harness-profile')
  if (value === undefined) {
    return null
  }
  if (!isHarnessProfile(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--harness-profile must be one of ${HARNESS_PROFILES.join(', ')}.`
    )
  }
  return value
}

/** `--isolation <filesystem|backend|context|verification>`, or null when absent. */
export function readIsolationFlag(flags: Flags): HarnessIsolationReason | null {
  const value = getOptionalStringFlag(flags, 'isolation')
  if (value === undefined) {
    return null
  }
  if (!isHarnessIsolationReason(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--isolation must be one of ${HARNESS_ISOLATION_REASONS.join(', ')}.`
    )
  }
  return value
}
