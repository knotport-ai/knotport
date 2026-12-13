import '../memory/host-malloc-tunables-claim'
import '../ipc/pty/host-env/inherited-knotport-identity-claim'
import '../layout-owner/server-layout-owner-claim'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import process from 'node:process'
import {
  KNOTPORTD_VERSION,
  KNOTPORTD_VERSION_FILENAME
} from '../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { installSiblingDir } from '../../shared/runtime/install-sibling-require'
import { main } from './serve-startup/knotportd-command-startup'
import { resolveKnotportdExitCode } from './serve-startup/knotportd-exit-code'
import { reserveServeStdoutForReadiness } from '../server/serve-stdout-boundary'
import { runKnotportdNativePreflightVerdict } from './native-runtime/knotportd-native-preflight'
import {
  KNOTPORTD_PROFILE_PREFLIGHT_FLAG,
  KNOTPORTD_STARTUP_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import { onNodePtyLoadFailure } from '../providers/pty/node-pty-load-failure'
import {
  confirmBundledKnotportdStartupQualified,
  discardBundledKnotportdStartupQualification,
  forgetBundledKnotportdStartupQualification,
  preflightBundledKnotportdStartup,
  runKnotportdProfilePreflight
} from './runtime-launch/knotportd-profile-preflight'
import { assertKnotportdServerRuntime } from './runtime-launch/knotportd-bundled-runtime'
import {
  formatKnotportdNativePreflightReport,
  KNOTPORTD_NATIVE_PREFLIGHT_FLAG
} from '../../shared/remote-runtime/knotportd-distribution/knotportd-native-preflight-report'
import {
  KNOTPORTD_CANCEL_MANAGED_STOP_FLAG,
  KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG
} from '../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import {
  KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG
} from '../../shared/remote-runtime/knotportd-lifecycle/windows-breakaway-launch'
import { runWindowsBreakawayLaunchIfRequested } from './runtime-launch/windows-breakaway-launcher'
import { parseArgs } from './serve-startup/knotportd-command-arguments'
import { KNOTPORTD_RECLAIM_STALE_LOCK_FLAG } from '../../shared/remote-runtime/knotportd-lifecycle/knotportd-stale-lock-reclaim'
import { installFatalSignalListenerGuard } from '../crash-reporting/fatal-signal-listener-guard'
import { resolveRustPtyHostBinary } from '../pty/rust-pty-host/rust-pty-binary-path'
import { KNOTPORTD_STARTUP_FAILURE_PREFIX } from '../../shared/remote-runtime/knotportd-lifecycle/knotportd-startup-failure'

// A fatal V8 trap must crash, never spin on a JS fault-signal listener.
installFatalSignalListenerGuard()

function failStartup(error: unknown): void {
  console.error(KNOTPORTD_STARTUP_FAILURE_PREFIX, error)
  // Distinguish configuration refusals so supervisors cannot restart-spin on them.
  process.exit(resolveKnotportdExitCode(error))
}

// A resolved plain-Node module graph proves the build guard; skip probes, ports and data-root locks.
if (process.argv.includes('--knotportd-smoke-load-check')) {
  // Activation loads lazily at startup; load it here so the guard still covers its graph.
  void import('../backend/core-runtime-activation').then(() => process.exit(0), failStartup)
} else if (process.argv[2] === '--knotportd-structured-provider-load-check') {
  // One-shot launch and stop commands must skip server startup and preflights.
  void import('./native-runtime/knotportd-structured-provider-smoke')
    .then(({ smokeLoadKnotportdStructuredProviders }) => smokeLoadKnotportdStructuredProviders())
    .then(() => process.exit(0))
    .catch(failStartup)
} else if (process.argv[2] === WINDOWS_BREAKAWAY_LAUNCH_FLAG) {
  runWindowsBreakawayLaunchIfRequested(KNOTPORTD_WINDOWS_BREAKAWAY_CONTRACT, process.argv)
} else if (
  process.argv[2] === KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG ||
  process.argv[2] === KNOTPORTD_CANCEL_MANAGED_STOP_FLAG
) {
  void import('./host-lifecycle/managed-stop/knotportd-managed-stop-command').then(
    ({ runKnotportdManagedStopCommandAndExit }) =>
      runKnotportdManagedStopCommandAndExit(process.argv.slice(2))
  )
} else if (process.argv[2] === KNOTPORTD_RECLAIM_STALE_LOCK_FLAG) {
  void import('./instance-lock/knotportd-stale-lock-reclaim').then(
    ({ runKnotportdStaleLockReclaimCommandAndExit }) =>
      runKnotportdStaleLockReclaimCommandAndExit(process.argv.slice(2))
  )
} else {
  startKnotportdProcess()
}

async function readKnotportdCliVersion(): Promise<string> {
  try {
    const raw = (
      await readFile(
        join(installSiblingDir(dirname(__filename)), KNOTPORTD_VERSION_FILENAME),
        'utf8'
      )
    ).trim()
    if (raw) {
      return raw
    }
  } catch {
    // Fall back to the compiled version constant when `.version` is absent (dev runs).
  }
  return KNOTPORTD_VERSION
}

function startKnotportdProcess(): void {
  try {
    const argv = process.argv.slice(2)
    if ((argv.includes('--version') || argv.includes('-v')) && parseArgs(argv).version) {
      void readKnotportdCliVersion().then((version) => {
        process.stdout.write(`${version}\n`)
        process.exit(0)
      }, failStartup)
      return
    }
    if ((argv.includes('--help') || argv.includes('-h')) && parseArgs(argv).help) {
      void main(argv).catch(failStartup)
      return
    }
    assertKnotportdServerRuntime()
    const flag = process.argv[2]
    if (flag === KNOTPORTD_NATIVE_PREFLIGHT_FLAG && process.argv.length === 3) {
      void resolveRustPtyHostBinary()
        .then((rustBin) => {
          if (rustBin) {
            const report = formatKnotportdNativePreflightReport('ok', null)
            process.stdout.write(`${report}\n`, () => process.exit(0))
            return
          }
          return import('./native-runtime/node-pty-precondition').then(
            ({ checkNodePtyPrecondition }) => {
              const verdict = checkNodePtyPrecondition()
              const report = formatKnotportdNativePreflightReport(
                verdict.status,
                verdict.reason ?? null
              )
              process.stdout.write(`${report}\n`, () => process.exit(0))
            }
          )
        })
        .catch(failStartup)
    } else if (
      (flag === KNOTPORTD_STARTUP_PREFLIGHT_FLAG && process.argv.length === 4) ||
      (flag === KNOTPORTD_PROFILE_PREFLIGHT_FLAG &&
        (process.argv.length === 4 || process.argv.length === 5))
    ) {
      void runKnotportdProfilePreflight(process.argv[3], {
        nativeFeatures: flag === KNOTPORTD_PROFILE_PREFLIGHT_FLAG,
        servedUserDataPath: process.argv[4]
      })
        // The owner reads EOF; lingering native handles must not keep this probe alive.
        .then(() => process.stdout.write('', () => process.exit(0)))
        .catch(failStartup)
    } else {
      // Stdout is the readiness API; send incidental diagnostics to stderr.
      reserveServeStdoutForReadiness()
      void preflightBundledKnotportdStartup()
        .then(async (qualified) => {
          onNodePtyLoadFailure(() => void discardBundledKnotportdStartupQualification())
          // Probe before deferred node-pty loading can crash this process; skip when the Rust
          // knotport-terminal-host binary is active or a slot qualified on this unchanged host.
          const rustPtyHostActive = (await resolveRustPtyHostBinary()) !== null
          if (
            runKnotportdNativePreflightVerdict({ qualified: qualified || rustPtyHostActive }) !==
            'ok'
          ) {
            forgetBundledKnotportdStartupQualification()
          }
          return main()
        })
        .then(confirmBundledKnotportdStartupQualified)
        .catch(failStartup)
    }
  } catch (error) {
    failStartup(error)
  }
}
