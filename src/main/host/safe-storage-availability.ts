import { safeStorage } from 'electron'
import { enterSyncCall, exitSyncCall } from '../diagnostics/main-sync-calls'
import {
  isStartupDiagnosticsEnabled,
  logStartupMilestone
} from '../startup/diagnostics/startup-diagnostics'

let withheldReason: string | null = null

/** Withhold synchronous safeStorage calls after a probe finds an unreachable keychain, avoiding headless prompt hangs. */
export function withholdSafeStorage(reason: string): void {
  withheldReason ??= reason
}

export function safeStorageWithheldReason(): string | null {
  return withheldReason
}

export class SafeStorageWithheldError extends Error {
  constructor(reason: string) {
    super(`secrets_unavailable: ${reason}`)
    this.name = 'SafeStorageWithheldError'
  }
}

function trackSafeStorageCall<T>(operation: string, run: () => T): T {
  if (isStartupDiagnosticsEnabled()) {
    const caller = new Error('Synchronous secret storage operation')
    Error.captureStackTrace(caller, trackSafeStorageCall)
    const frames = caller.stack
      ?.split('\n')
      .slice(2, 8)
      .map((frame) => {
        const name = /^\s+at (?:async )?([\w.$]+) \(/.exec(frame)?.[1]
        const location = /[/\\](main-runtime\.js:\d+:\d+)\)?$/.exec(frame)?.[1]
        return [name, location].filter(Boolean).join(' ')
      })
      .filter(Boolean)
    logStartupMilestone('safe-storage-sync', { operation, frames })
  }
  const startedAt = enterSyncCall('safeStorage', operation)
  try {
    return run()
  } finally {
    exitSyncCall(startedAt, 'safeStorage', operation)
  }
}

/** `safeStorage` behind the run-wide withhold; use this, never `electron.safeStorage`. */
export const guardedSafeStorage = {
  isEncryptionAvailable(): boolean {
    return (
      withheldReason === null &&
      trackSafeStorageCall('isEncryptionAvailable', () => safeStorage.isEncryptionAvailable())
    )
  },
  encryptString(plainText: string): Buffer {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return trackSafeStorageCall('encryptString', () => safeStorage.encryptString(plainText))
  },
  decryptString(cipher: Buffer): string {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return trackSafeStorageCall('decryptString', () => safeStorage.decryptString(cipher))
  },
  async decryptStringAsync(cipher: Buffer): Promise<string> {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return (await safeStorage.decryptStringAsync(cipher)).result
  },
  async encryptStringAsync(plaintext: string): Promise<Buffer> {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.encryptStringAsync(plaintext)
  }
}
