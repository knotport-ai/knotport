import {
  evaluateKnotportdActivation,
  type KnotportdActivationExpectation
} from './knotportd-activation-gate'
import {
  knotportdLivenessProbeCommand,
  parseKnotportdLiveness,
  type KnotportdLaunchSpec,
  type KnotportdReadinessParse
} from '../install/knotportd-remote-launch'
import {
  execKnotportdRemote,
  launchKnotportdAndAwaitReadiness,
  type KnotportdRemoteExecTarget
} from '../install/knotportd-remote-runtime-control'
import {
  parseKnotportdReadinessWaitOutput,
  readKnotportdReadinessNowCommand
} from '../install/knotportd-remote-readiness-wait'
import type { ServeReadiness } from '../../server/serve-readiness'
import { withKnotportdLogTail } from '../install/knotportd-remote-log-tail'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

type KnotportdReadinessFailureVerdict = 'exited' | 'unverifiable' | 'rejected'

export class KnotportdActiveReadinessError extends Error {
  constructor(
    readonly verdict: KnotportdReadinessFailureVerdict,
    message: string
  ) {
    super(message)
    this.name = 'KnotportdActiveReadinessError'
  }
}

/** A launched knotportd that did not publish acceptable readiness; inspection failures stay the base error. */
export class KnotportdLaunchReadinessError extends KnotportdActiveReadinessError {
  constructor(
    verdict: KnotportdReadinessFailureVerdict,
    message: string,
    /** A setup deferral code, when the host proved why the launch failed. */
    readonly code?: string
  ) {
    super(verdict, message)
    this.name = 'KnotportdLaunchReadinessError'
  }
}

function gatedReadiness(
  parsed: KnotportdReadinessParse,
  expectation: KnotportdActivationExpectation,
  label: string
): ServeReadiness {
  const readiness = parsed.state === 'ready' ? parsed.readiness : null
  const verdict = evaluateKnotportdActivation(readiness, expectation)
  if (verdict.decision === 'reject') {
    throw new KnotportdActiveReadinessError(
      'rejected',
      `${label} failed its readiness check: ${verdict.reason}`
    )
  }
  if (!readiness) {
    throw new KnotportdActiveReadinessError(
      'rejected',
      `${label} passed activation without a readiness payload.`
    )
  }
  const coverage = knotportdDaemonCoverageRefusal(readiness)
  if (coverage) {
    throw new KnotportdActiveReadinessError('rejected', `${label} ${coverage}`)
  }
  return readiness
}

/** Require PTY self-test coverage, or handshake on platforms that cannot spawn-probe. Older slots without coverage metadata retain the identity-only gate. */
function knotportdDaemonCoverageRefusal(readiness: ServeReadiness): string | null {
  const health = readiness.health
  const coverage = health?.terminalDaemon?.selfTest?.coverage
  if (!health || coverage === undefined || coverage === 'pty-spawn') {
    return null
  }
  if (coverage === 'handshake' && health.platform === 'win32') {
    return null
  }
  return (
    `reported terminal-daemon coverage '${String(coverage)}', which does not prove a PTY can ` +
    `be created on ${health.platform}.`
  )
}

export async function probeActiveKnotportdReadiness(
  target: KnotportdRemoteExecTarget & { remoteInstallDir: string },
  expectation: KnotportdActivationExpectation
): Promise<ServeReadiness> {
  assertActiveKnotportdLive(
    await execKnotportdRemote(
      target,
      knotportdLivenessProbeCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
  return activeKnotportdReadinessFromOutput(
    target.host,
    await execKnotportdRemote(
      target,
      readKnotportdReadinessNowCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
}

/** Throws unless the liveness probe's answer proves the active slot's process is running. */
export function assertActiveKnotportdLive(
  livenessOutput: string,
  expectation: KnotportdActivationExpectation
): void {
  const liveness = parseKnotportdLiveness(livenessOutput)
  if (liveness === 'DEAD') {
    throw new KnotportdActiveReadinessError(
      'exited',
      `knotportd ${expectation.fullVersion} is recorded active but its process has exited.`
    )
  }
  if (liveness === 'NEVER_LAUNCHED') {
    throw new KnotportdActiveReadinessError(
      'exited',
      `knotportd ${expectation.fullVersion} is recorded active but was never started from its install directory.`
    )
  }
  if (liveness !== 'LIVE') {
    throw new KnotportdActiveReadinessError(
      'unverifiable',
      `knotportd ${expectation.fullVersion} process state is unverifiable.`
    )
  }
}

export function activeKnotportdReadinessFromOutput(
  host: RemoteHostPlatform,
  readinessOutput: string,
  expectation: KnotportdActivationExpectation
): ServeReadiness {
  return gatedReadiness(
    parseKnotportdReadinessWaitOutput(host, readinessOutput),
    expectation,
    'The active knotportd'
  )
}

/** Accept recovery/rollback launches only when they prove the expected build. */
export async function launchKnotportdSlotAndAwaitReadiness(
  target: KnotportdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: KnotportdLaunchSpec,
  expectation: KnotportdActivationExpectation
): Promise<ServeReadiness> {
  const parsed = await launchKnotportdAndAwaitReadiness(target, spec)
  try {
    return gatedReadiness(parsed, expectation, `knotportd ${spec.fullVersion}`)
  } catch (error) {
    if (!(error instanceof KnotportdActiveReadinessError)) {
      throw error
    }
    const message = await withKnotportdLogTail(target, spec.remoteInstallDir, error.message)
    throw new KnotportdLaunchReadinessError(error.verdict, message)
  }
}
