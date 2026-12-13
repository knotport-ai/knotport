import {
  evaluateKnotportdActivation,
  type KnotportdActivationVerdict
} from './knotportd-activation-gate'
import { knotportdActivationTransactionRoot } from './knotportd-activation-transaction'
import type { KnotportdReadinessParse } from '../install/knotportd-remote-launch'
import {
  launchKnotportdAndAwaitReadiness,
  type KnotportdRemoteExecTarget
} from '../install/knotportd-remote-runtime-control'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

type CandidateLaunchTarget = Parameters<typeof launchKnotportdAndAwaitReadiness>[0] &
  KnotportdRemoteExecTarget & {
    remoteHome: string
    nodePath: string
    userDataDir: string
    bindHost: string
    port: number
  }

/** Rethrow unconfirmed SSH cleanup: it provides no candidate evidence and must never mean rejection. */
export async function launchAndJudgeKnotportdSlot(
  options: CandidateLaunchTarget,
  slot: { remoteInstallDir: string; fullVersion: string; buildHash: string }
): Promise<{ verdict: KnotportdActivationVerdict; launchError: unknown }> {
  let parsed: KnotportdReadinessParse | null = null
  let launchError: unknown
  try {
    parsed = await launchKnotportdAndAwaitReadiness(options, {
      remoteInstallDir: slot.remoteInstallDir,
      nodePath: options.nodePath,
      fullVersion: slot.fullVersion,
      userDataDir: options.userDataDir,
      bindHost: options.bindHost,
      port: options.port,
      activationRoot: knotportdActivationTransactionRoot(options.host, options.remoteHome)
    })
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    launchError = error
  }
  const verdict = evaluateKnotportdActivation(parsed?.state === 'ready' ? parsed.readiness : null, {
    buildHash: slot.buildHash,
    fullVersion: slot.fullVersion
  })
  return { verdict, launchError }
}
