import { app } from 'electron'
import { enrolledMacDesktopOwner } from './mac-desktop-owner-admission'

export class DesktopProcessReadyTooEarlyError extends Error {
  constructor() {
    super('Electron became ready before the desktop profile was authorized.')
  }
}

export function requireDesktopPreReady(): void {
  if (app.isReady()) {
    throw new DesktopProcessReadyTooEarlyError()
  }
}

export function pinMacDesktopProfileBeforeReady(userDataPath: string): void {
  requireDesktopPreReady()
  app.setPath('userData', userDataPath)
  app.setPath('sessionData', userDataPath)
}

export function requireDesktopOwnerPreReady(): void {
  requireDesktopPreReady()
  const enrolled = enrolledMacDesktopOwner()
  if (
    enrolled &&
    (!enrolled.stillEnrolled() ||
      app.getPath('userData') !== enrolled.policy.original.userDataPath ||
      app.getPath('sessionData') !== enrolled.policy.original.userDataPath)
  ) {
    throw new Error('The enrolled desktop profile changed during startup.')
  }
}

export function rejectUnadmittedDesktopStart(error?: unknown): void {
  process.stderr.write(
    error instanceof DesktopProcessReadyTooEarlyError
      ? `${error.message}\n`
      : 'An authorized original desktop enrollment is required.\n'
  )
  app.exit(1)
}
