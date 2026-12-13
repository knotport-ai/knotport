// Keep diagnostics isolated from product telemetry, including duplicated CI detection.
// DNT/KNOTPORT_TELEMETRY_DISABLED disable uploads but retain local logs;
// KNOTPORT_DIAGNOSTICS_DISABLED and CI disable both.

import {
  createLocalFileSink,
  DEFAULT_MAX_FILES,
  getRotatedFamilySize,
  type LocalFileSink
} from './local-file-sink'
import { getDaemonLogFilePath, getTraceFilePath } from './logs-directory'
import { DAEMON_LOG_MAX_FILES } from '../daemon/observability/daemon-file-log'
import {
  collectBundle as _collectBundle,
  type CollectBundleOptions,
  type CollectedBundle
} from './bundle'
import {
  deleteBundle as _deleteBundle,
  uploadBundle as _uploadBundle,
  type DeleteBundleOptions,
  type UploadBundleOptions,
  type UploadBundleResult
} from './diagnostic-bundle-upload'
import { setActiveSink, startSpan } from './tracer'
import { setSecurePathHardeningReporter } from '../../shared/secure-storage/secure-path-hardening-report'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'

const CI_ENV_VARS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'CIRCLECI',
  'TRAVIS',
  'BUILDKITE',
  'JENKINS_URL',
  'TEAMCITY_VERSION'
] as const

export type ObservabilityConsent = {
  readonly localFileEnabled: boolean
  readonly bundleEnabled: boolean
  readonly disabledReason?:
    | 'do_not_track'
    | 'knotport_telemetry_disabled'
    | 'knotport_diagnostics_disabled'
    | 'ci'
}

function envOn(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env[name]
  if (!v) {
    return false
  }
  const norm = v.trim().toLowerCase()
  return norm === '1' || norm === 'true'
}

function inCI(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_ENV_VARS.some((v) => env[v] !== undefined && env[v] !== '')
}

export function resolveObservabilityConsent(
  env: NodeJS.ProcessEnv = process.env
): ObservabilityConsent {
  const dnt = envOn('DO_NOT_TRACK', env)
  const knotportDisabled = envOn('KNOTPORT_TELEMETRY_DISABLED', env)
  const diagnosticsDisabled = envOn('KNOTPORT_DIAGNOSTICS_DISABLED', env)
  const ci = inCI(env)

  if (ci) {
    return {
      localFileEnabled: false,
      bundleEnabled: false,
      disabledReason: 'ci'
    }
  }
  if (diagnosticsDisabled) {
    return {
      localFileEnabled: false,
      bundleEnabled: false,
      disabledReason: 'knotport_diagnostics_disabled'
    }
  }
  if (dnt || knotportDisabled) {
    // DNT gates network traffic; local files remain on this machine.
    return {
      localFileEnabled: true,
      bundleEnabled: false,
      disabledReason: dnt ? 'do_not_track' : 'knotport_telemetry_disabled'
    }
  }

  return {
    localFileEnabled: true,
    bundleEnabled: true
  }
}

export { getTraceFilePath } from './logs-directory'

const SHUTDOWN_FLUSH_TIMEOUT_MS = 500

let sink: LocalFileSink | null = null

function installLocalSink(filePath: string): void {
  try {
    const localSink = createLocalFileSink({ filePath })
    sink = localSink
    setActiveSink(localSink)
  } catch (error) {
    // Optional diagnostics must not prevent app or host startup.
    console.warn(`[observability] tracing is off: cannot open ${filePath}`, error)
  }
}

/** Override for another process’s trace; desktop traces remain the bundle default. */
export function initObservability(options?: { traceFilePath?: string }): ObservabilityConsent {
  const c = resolveObservabilityConsent()
  if (!c.localFileEnabled) {
    return c
  }
  installLocalSink(options?.traceFilePath ?? getTraceFilePath())
  installSecurePathHardeningReporter()
  return c
}

// Windows GUI builds have no console, so trace ACL hardening failures here.
// Record recovery too, so diagnostics show both entering and leaving degraded state.
function installSecurePathHardeningReporter(): void {
  setSecurePathHardeningReporter((entry) => {
    const span = startSpan('secure-path.windows-acl', {
      attributes: { targetPath: entry.targetPath, stage: entry.stage, detail: entry.detail }
    })
    if (entry.stage === 'recovered') {
      span.end()
      console.info('[secure-path.windows-acl] path hardening recovered', entry)
      return
    }
    span.fail(entry.detail)
    console.warn('[secure-path.windows-acl] failed to restrict path', entry)
  })
}

/** Re-evaluate consent after login-shell env hydration and stop local tracing if disabled. */
export function reconcileObservabilityConsent(): ObservabilityConsent {
  const next = resolveObservabilityConsent()
  if (!next.localFileEnabled && sink) {
    setSecurePathHardeningReporter(null)
    setActiveSink(null)
    sink.close()
    sink = null
  }
  return next
}

/** For exits that bypass shutdown. */
export function closeObservabilityOnExit(): void {
  sink?.close()
}

export async function shutdownObservability(): Promise<void> {
  setSecurePathHardeningReporter(null)
  // Stop new tracer writes before closing and flushing the sink.
  setActiveSink(null)
  if (sink) {
    // Keep an orderly quit's in-flight batch; a stalled disk costs quit this long, never a hang.
    await withTimeout(sink.flushAsync(), SHUTDOWN_FLUSH_TIMEOUT_MS, undefined)
    sink?.close()
    sink = null
  }
}

export type DiagnosticsStatus = {
  readonly packagedRustDaemonUnavailable?: true
  readonly botDirectorySyncOff?: true
  readonly localFileEnabled: boolean
  readonly bundleEnabled: boolean
  readonly traceFilePath: string
  readonly traceFamilySize: number
  readonly disabledReason?: ObservabilityConsent['disabledReason']
}

export function getDiagnosticsStatus(): DiagnosticsStatus {
  const c = resolveObservabilityConsent()
  const traceFilePath = getTraceFilePath()
  const traceFamilySize = c.localFileEnabled ? getRotatedFamilySize(traceFilePath) : 0
  return {
    localFileEnabled: c.localFileEnabled,
    bundleEnabled: c.bundleEnabled,
    traceFilePath,
    traceFamilySize,
    ...(c.disabledReason ? { disabledReason: c.disabledReason } : {})
  }
}

/** Never include install_id: bundles use independent submission IDs. */
export async function collectDiagnosticBundle(
  meta: Pick<
    CollectBundleOptions,
    'appVersion' | 'platform' | 'arch' | 'osRelease' | 'knotportChannel' | 'lookbackMinutes'
  > & { nativeHangCaptureId?: string }
): Promise<CollectedBundle> {
  // Flush before collection so the bundle includes the user’s latest action.
  await sink?.flushAsync()
  const { nativeHangCaptureId, ...bundleMeta } = meta
  let nativeHangRecord: Record<string, unknown> | undefined
  if (process.platform === 'darwin' && resolveObservabilityConsent().localFileEnabled) {
    const [captures, paths] = await Promise.all([
      import('../hang-watchdog/native-hang-capture-store.js'),
      import('../persistence/loading-store/user-data-path.js')
    ])
    const capture = await captures.readNativeHangCapture(
      captures.nativeHangCaptureDirectory(paths.getCanonicalUserDataPath()),
      nativeHangCaptureId
    )
    nativeHangRecord = capture
      ? { type: 'native-hang-capture', status: 'complete', ...capture.artifact }
      : nativeHangCaptureId
        ? { type: 'native-hang-capture', status: 'unavailable', captureId: nativeHangCaptureId }
        : undefined
  }
  return _collectBundle({
    traceFilePath: getTraceFilePath(),
    maxFiles: DEFAULT_MAX_FILES,
    // The daemon writes a separate file; collection does not glob the directory.
    daemonLogFilePath: getDaemonLogFilePath(),
    daemonLogMaxFiles: DAEMON_LOG_MAX_FILES,
    ...bundleMeta,
    nativeHangRecord
  })
}

export async function uploadDiagnosticBundle(
  opts: UploadBundleOptions
): Promise<UploadBundleResult> {
  const current = resolveObservabilityConsent()
  if (!current.bundleEnabled) {
    throw new Error(
      `Diagnostic bundle upload is disabled (${current.disabledReason ?? 'disabled'})`
    )
  }
  return _uploadBundle(opts)
}

export async function deleteDiagnosticBundle(opts: DeleteBundleOptions): Promise<void> {
  return _deleteBundle(opts)
}
