import type { MacDesktopInstallationEnrollment } from './mac-desktop-installation-enrollment'

let owner: MacDesktopInstallationEnrollment | undefined

export function rememberMacDesktopOwnerEnrollment(
  enrollment: MacDesktopInstallationEnrollment
): void {
  if (owner) {
    throw new Error('The original desktop enrollment has already been selected.')
  }
  owner = enrollment
}

export const enrolledMacDesktopOwner = (): MacDesktopInstallationEnrollment | undefined => owner
