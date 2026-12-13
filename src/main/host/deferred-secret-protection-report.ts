import { app } from 'electron'
import { runAfterFirstWindowShown } from '../startup/main-window/first-window-deferral'
import { logStartupMilestone } from '../startup/diagnostics/startup-diagnostics'
import { reportSecretProtectionGap } from './secret-protection-report'
import {
  describeKeychainUnavailable,
  probeMacosKeychainReachability
} from './macos-keychain-reachability'
import { safeStorageWithheldReason } from './safe-storage-availability'

/** Defer diagnostic keyring probes: locked Linux keyrings can block startup for 76s (STA-5765). */

// GPU failures can prevent ready-to-show; bound the diagnostic deferral.
const REPORT_FALLBACK_MS = 15_000

async function describeMacosStartupProtectionGap(): Promise<string | null | undefined> {
  if (app.commandLine.hasSwitch('use-mock-keychain')) {
    return undefined
  }
  const withheld = safeStorageWithheldReason()
  if (withheld !== null) {
    return `The macOS Keychain is unavailable for this run (${withheld}).`
  }
  const reachability = await probeMacosKeychainReachability()
  if (reachability.kind === 'unavailable') {
    return `The macOS Keychain diagnostic found that ${describeKeychainUnavailable(reachability.reason)}.`
  }
  return reachability.kind === 'reachable' ? null : undefined
}

export function scheduleSecretProtectionGapReport({
  deferUntilFirstWindow,
  skipInDevelopment = false,
  ...options
}: {
  dataFile: string
  force?: boolean
  log?: (message: string) => void
  /** Serve has no first window, so start its probe immediately. */
  deferUntilFirstWindow: boolean
  /** Development profiles are disposable/isolated and must not trigger OS keychain UI. */
  skipInDevelopment?: boolean
}): void {
  if (skipInDevelopment && !options.force) {
    return
  }

  const report = (): void => {
    logStartupMilestone('secret-protection-report-start')
    void reportSecretProtectionGap({
      ...options,
      ...(process.platform === 'darwin'
        ? {
            describeProtectionGap: describeMacosStartupProtectionGap,
            recoveryMessage: 'The macOS Keychain responded to the startup diagnostic.'
          }
        : {})
    })
      .catch((error: unknown) => {
        console.warn(`[secrets] could not run the protection report: ${String(error)}`)
      })
      .finally(() => logStartupMilestone('secret-protection-report-done'))
  }

  if (deferUntilFirstWindow) {
    runAfterFirstWindowShown(report, REPORT_FALLBACK_MS)
  } else {
    report()
  }
}
