import {
  isWindowsSignatureCheckUnavailableFailure,
  isWindowsSignatureMismatchFailure
} from '../../../shared/updater/updater-windows-signature-check'
import { redactLinuxPackageInstallText } from '../linux-package/linux-package-install-diagnostic'
import { getTrackedLinuxPackageArtifact } from '../linux-package/linux-package-update-recovery'

/** Preserve the native failure cause, including Linux manual-install instructions, for local and remote clients. */
export function installFailureMessage(
  baseMessage: string,
  error: unknown,
  maxLength: number
): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  // Sanitize even without a tracked artifact so home paths, usernames and terminal escapes cannot leak into recovery cards.
  const redacted =
    redactLinuxPackageInstallText(raw, getTrackedLinuxPackageArtifact()?.path ?? null) ?? ''
  const cause = redacted.slice(0, maxLength)
  if (!cause || cause === 'Unknown error') {
    return baseMessage
  }
  // UpdateCard routes on this text; signature verdicts must not carry contradictory restart advice.
  if (
    isWindowsSignatureCheckUnavailableFailure(cause) ||
    isWindowsSignatureMismatchFailure(cause)
  ) {
    return cause
  }
  return `${baseMessage} (${cause})`
}
