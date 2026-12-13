import { KnotportdWindowsLaunchFailedError } from '../install/knotportd-remote-launch-windows'
import { KnotportdLaunchReadinessError } from './knotportd-active-readiness'

/** A launch that ended a run: it never became ready, or the host reported it could not start. */
export function isKnotportdLaunchFailure(error: unknown): error is Error {
  return (
    error instanceof KnotportdLaunchReadinessError ||
    error instanceof KnotportdWindowsLaunchFailedError
  )
}

/** Only a readiness failure had a running knotportd, whose death the next knotportd will report. */
export function knotportdLaunchFailureRanProcess(error: Error): boolean {
  return error instanceof KnotportdLaunchReadinessError
}
