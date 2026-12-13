import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  KnotportdManagedDeployResult,
  KnotportdManagedPastLiveTerminals
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'

import { materializeKnotportdArtifact } from '../../knotportd/artifact-slots/knotportd-artifact-materializer'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import { wakeAlreadyActiveKnotportd } from './knotportd-already-active-wake'
import {
  clearManagedKnotportdUpdateDeferral,
  recordManagedKnotportdUpdateDeferral
} from './knotportd-managed-update-deferrals'

import {
  isForceableKnotportdDeferral,
  managedKnotportdSlot,
  probeManagedKnotportdReadiness,
  resolveLinkedKnotportdContext
} from './knotportd-managed-runtime-context'

import type { requireManagedKnotportdEnvironment } from './knotportd-managed-runtime-context'

import type { KnotportdRemoteContext } from '../install/knotportd-remote-context'
import { deployKnotportd } from '../install/knotportd-remote-deploy'
import type { KnotportdDeployOptions } from '../install/knotportd-remote-deploy'
import type { KnotportdUpdateForce } from '../activation/knotportd-update-plan'
import { KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/knotportd-installed-activation'
import {
  pruneManagedKnotportdVersions,
  pruneSupersededKnotportdCandidates
} from './knotportd-managed-version-gc'

import { clearKnotportdUpdateFailedThisLaunch } from './knotportd-managed-update-failure-memory'
import {
  admitConfirmedIncumbent,
  admitKnotportdRecordForIntent,
  managedKnotportdUpdateForce
} from './knotportd-managed-update-decision'
import { collectManagedTerminalCensus } from './knotportd-terminal-census-client'
import { updateTerminalCounts } from '../activation/knotportd-fenced-stop'
import { refreshMaintainedKnotportdPairing } from './knotportd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './knotportd-managed-lifecycle'
import {
  withManagedKnotportdLifecycle,
  followLaunchedServerPort
} from './knotportd-managed-lifecycle'

export async function updateManagedKnotportdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & {
    force?: boolean
    pastLiveTerminals?: KnotportdManagedPastLiveTerminals
    endInProcessTerminals?: boolean
  }
): Promise<KnotportdManagedDeployResult> {
  const { pastLiveTerminals } = args
  // Update anyway keeps Update's version admission even if a caller also passed force.
  const intent = args.force && !pastLiveTerminals ? 'force' : 'update'
  return await withManagedKnotportdLifecycle(userDataPath, args.selector, async (managed) => {
    const admitIntent = admitKnotportdRecordForIntent(intent, getAppEnvironment().getVersion())
    // Checked under the host fence: another desktop may have activated a build since the confirm.
    const admitRecord: NonNullable<KnotportdDeployOptions['admitRecord']> = pastLiveTerminals
      ? admitConfirmedIncumbent(admitIntent, pastLiveTerminals.incumbentVersion)
      : admitIntent
    // A confirmed uncounted census needs full force, which still requires proof no daemon is running.
    const force = managedKnotportdUpdateForce(args)
    const result = await runManagedKnotportdUpdate(
      userDataPath,
      managed,
      await resolveLinkedKnotportdContext(managed.environment, managed.deployment, args.signal),
      { signal: args.signal, force, admitRecord }
    )
    // A completed manual update clears automatic failure suppression; deferred attempts do not.
    if (result.outcome !== 'deferred') {
      clearKnotportdUpdateFailedThisLaunch({ kind: 'ssh', id: managed.deployment.sshTargetId })
    }
    return result
  })
}

export async function runManagedKnotportdUpdate(
  userDataPath: string,
  { environment, deployment }: Awaited<ReturnType<typeof requireManagedKnotportdEnvironment>>,
  context: KnotportdRemoteContext,
  args: {
    force?: KnotportdUpdateForce
    signal?: AbortSignal
    localKnotportdDir?: string
    admitRecord?: KnotportdDeployOptions['admitRecord']
  }
): Promise<KnotportdManagedDeployResult> {
  const { signal } = args
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this update.
  const hold = await holdWslForSshUpgrade(context, signal)
  try {
    signal?.throwIfAborted()
    const { countFirst, ...recount } = updateTerminalCounts((options) =>
      collectManagedTerminalCensus(
        userDataPath,
        environment,
        context.activationRecord,
        undefined,
        options
      )
    )
    const census = await countFirst()
    const localKnotportdDir =
      args.localKnotportdDir ??
      (await materializeKnotportdArtifact(context.serverTarget, { signal }))
    const slot = managedKnotportdSlot(context, deployment.remotePort, signal)
    const result = await deployKnotportd({
      ...slot,
      localKnotportdDir,
      target: context.serverTarget,
      census,
      ...recount,
      censusRecord: context.activationRecord,
      force: args.force,
      appVersion: getAppEnvironment().getVersion(),
      ...(args.admitRecord ? { admitRecord: args.admitRecord } : {})
    })
    if (result.outcome === 'installed-not-activated') {
      const deferral = {
        outcome: 'deferred' as const,
        candidateVersion: result.fullVersion,
        code: result.code,
        reason: result.reason,
        // Force may override policy deferrals, including a newer host build.
        forceable:
          isForceableKnotportdDeferral(result) ||
          result.code === KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE
      }
      // Policy refusal is final for this host, not a transient update to retry.
      if (result.code !== KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE) {
        recordManagedKnotportdUpdateDeferral(environment.id, deferral, context.activationRecord)
      }
      await pruneSupersededKnotportdCandidates(slot, context.serverTarget, result.fullVersion)
      return deferral
    }
    clearManagedKnotportdUpdateDeferral(environment.id)
    const alreadyActive = result.outcome === 'already-active'
    const managed = { environmentId: environment.id, hostLabel: context.target.label }
    const started = alreadyActive && (await wakeAlreadyActiveKnotportd(slot, managed))
    const readiness = await probeManagedKnotportdReadiness(
      context,
      localKnotportdDir,
      result.fullVersion,
      signal
    )
    await pruneManagedKnotportdVersions({
      slot,
      serverTarget: context.serverTarget,
      activeVersion: result.fullVersion,
      readiness
    })
    const updated = await refreshMaintainedKnotportdPairing(userDataPath, environment.id, readiness)
    if (started || result.outcome !== 'already-active') {
      await followLaunchedServerPort(userDataPath, environment.id)
    }
    return {
      outcome: result.outcome === 'already-active' ? 'already-current' : 'updated',
      environment: redactRuntimeEnvironment(updated),
      activeVersion: result.fullVersion
    }
  } finally {
    hold?.release()
  }
}
