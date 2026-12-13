// Target claims preserve environment identity so interrupted deploys resume the same registration.
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { randomUUID } from 'node:crypto'
import { assertRuntimeEnvironmentNotReconciling } from '../../../shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { addManagedKnotportdEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-knotportd-store'
import {
  getKnotportdSshDeployment,
  redactRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  KNOTPORTD_MANAGED_REMOTE_PORT,
  type KnotportdManagedDeferral,
  type KnotportdManagedDeployResult
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { getManagedKnotportdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-knotportd-ssh-owner'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import { materializeKnotportdArtifact } from '../../knotportd/artifact-slots/knotportd-artifact-materializer'
import {
  closeKnotportdManagedTunnel,
  ensureKnotportdManagedTunnel,
  startKnotportdManagedTunnel
} from './knotportd-managed-tunnel'
import { recoverInterruptedKnotportdActivation } from '../activation/knotportd-activation-recovery'
import { wakeAlreadyActiveKnotportd } from './knotportd-already-active-wake'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import {
  resolveKnotportdRemoteContext,
  type KnotportdRemoteContext
} from '../install/knotportd-remote-context'
import { deployKnotportd } from '../install/knotportd-remote-deploy'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import {
  adoptRunningKnotportdVersion,
  type KnotportdRunningAdoption
} from '../activation/knotportd-running-version-adoption'
import { readLocalFullVersion } from '../install/remote-versioned-install'

import { KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/knotportd-installed-activation'
import { pruneManagedKnotportdVersions } from './knotportd-managed-version-gc'
import { tunneledKnotportdPairingCode } from './knotportd-tunneled-pairing'
import { resolveKnotportdMigrationFence } from '../../ssh/migration-source/knotportd-migration-source-fence'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { findCollidingEnvironmentName } from '../../../shared/remote-runtime/host-catalog/runtime-environment-name-collision'
import { deployedKnotportdTunnelChecks } from './knotportd-managed-tunnel-identity'
import {
  isForceableKnotportdDeferral,
  managedKnotportdDeployPolicy,
  managedKnotportdSlot,
  probeManagedKnotportdReadiness,
  requireManagedKnotportdInfrastructure
} from './knotportd-managed-runtime-context'

export async function createManagedKnotportdEnvironment(
  userDataPath: string,
  args: {
    name: string
    sshTargetId: string
    force?: boolean
    signal?: AbortSignal
    migration?: boolean
  }
): Promise<KnotportdManagedDeployResult> {
  return runTargetLifecycle(args.sshTargetId, async () => {
    const { connectionManager, targetStore, claims } = requireManagedKnotportdInfrastructure()
    const environmentId =
      getManagedKnotportdFenceEnvironmentId(targetStore.getTarget(args.sshTargetId)) ?? randomUUID()
    // Duplicate/name checks before an add: a crash-zeroed list (#18766) must read as empty here.
    const environments = await listEnvironments(userDataPath, { recoverBlankStore: true })
    const registered = environments.find((entry) => entry.id === environmentId)
    if (registered) {
      assertRuntimeEnvironmentNotReconciling(registered)
      if (getKnotportdSshDeployment(registered)?.sshTargetId !== args.sshTargetId) {
        throw new Error('The SSH target is owned by a server that is not deployed on it.')
      }
    }
    const namesake = findCollidingEnvironmentName(
      environments.filter((entry) => entry.id !== environmentId),
      args.name
    )
    if (namesake) {
      throw new Error(`A server named "${namesake.name}" already exists.`)
    }
    const current = targetStore.getTarget(args.sshTargetId)
    if (args.migration) {
      assertMigrationFence(userDataPath, current, environmentId, args.name)
    }
    const claimed = claims.claim(args.sshTargetId, environmentId, {
      ...(args.migration ? {} : { deployName: args.name }),
      ownerRecorded:
        Boolean(args.migration) || Boolean(current?.knotportdProvisioning) || Boolean(registered)
    })
    await claims.flush(args.signal)
    const targetGeneration = claimed.generation
    if (targetGeneration === undefined) {
      throw new Error(
        'The SSH registration for this host’s Knotport server has no durable generation.'
      )
    }
    if (
      registered &&
      getKnotportdSshDeployment(registered)?.sshTargetGeneration !== targetGeneration
    ) {
      throw new Error('The saved Knotport server for this host has a stale SSH target generation.')
    }
    let environmentRegistered = false
    try {
      const connection = await connectionManager.connect(claimed)
      let context = await resolveKnotportdRemoteContext(claimed, connection, args.signal)
      const slot = managedKnotportdSlot(context, KNOTPORTD_MANAGED_REMOTE_PORT, args.signal)
      const recovery = await recoverInterruptedKnotportdActivation(slot)
      if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
        throw new Error(recovery.reason)
      }
      if (recovery.outcome === 'recovered') {
        context = { ...context, activationRecord: await readKnotportdActivationRecord(slot) }
      }
      if (registered) {
        environmentRegistered = true
        const current = await ensureKnotportdManagedTunnel(userDataPath, registered.id)
        const activeVersion = context.activationRecord.active
        if (!activeVersion) {
          throw new Error('This host’s Knotport server has no active runtime version.')
        }
        return {
          outcome: 'already-current',
          environment: redactRuntimeEnvironment(current),
          activeVersion
        }
      }
      const localKnotportdDir = await materializeKnotportdArtifact(context.serverTarget, {
        signal: args.signal
      })
      // Adopt before upload: only the paired incumbent can count terminals; redeploy would defer.
      const localVersion = readLocalFullVersion(localKnotportdDir)
      const adopted = args.force
        ? null
        : await adoptRunningKnotportdVersion(slot, context.activationRecord, localVersion)
      const { active } = context.activationRecord
      if (!adopted && !args.force && active && active !== localVersion) {
        // Wake may observe a peer's changed record; census admission must use that same record.
        context = { ...context, activationRecord: await readKnotportdActivationRecord(slot) }
      }
      const serving: DeployedKnotportd | KnotportdManagedDeferral =
        adopted ??
        (await deployOwnKnotportd(context, { ...slot, conn: connection }, localKnotportdDir, args))
      if ('outcome' in serving) {
        return serving
      }
      // Read the bound port: the preferred port may belong to another host process.
      const tunnel = deployedKnotportdTunnelChecks(serving.readiness, serving.reprobe)
      const localPort = await startKnotportdManagedTunnel(
        environmentId,
        claimed,
        connection,
        tunnel.remotePort,
        { ...tunnel, preferredPort: KNOTPORTD_MANAGED_REMOTE_PORT }
      )
      const environment = await addManagedKnotportdEnvironment(userDataPath, {
        id: environmentId,
        name: args.name,
        pairingCode: tunneledKnotportdPairingCode(tunnel.readiness(), localPort),
        knotportdDeployment: {
          sshTargetId: claimed.id,
          sshTargetGeneration: targetGeneration,
          localPort,
          remotePort: KNOTPORTD_MANAGED_REMOTE_PORT
        }
      })
      environmentRegistered = true
      return {
        outcome: serving.created ? 'created' : 'already-current',
        environment: redactRuntimeEnvironment(environment),
        activeVersion: serving.version
      }
    } finally {
      if (!environmentRegistered) {
        await closeKnotportdManagedTunnel(environmentId).catch(() => undefined)
      }
    }
  })
}

type DeployedKnotportd = KnotportdRunningAdoption & { created?: true }

async function deployOwnKnotportd(
  context: KnotportdRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedKnotportdSlot>,
  localKnotportdDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedKnotportd | KnotportdManagedDeferral> {
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this deploy.
  const hold = await holdWslForSshUpgrade(context, args.signal)
  try {
    return await deployHeldKnotportd(context, slot, localKnotportdDir, args)
  } finally {
    hold?.release()
  }
}

async function deployHeldKnotportd(
  context: KnotportdRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedKnotportdSlot>,
  localKnotportdDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedKnotportd | KnotportdManagedDeferral> {
  const appVersion = getAppEnvironment().getVersion()
  const deployResult = await deployKnotportd({
    ...slot,
    localKnotportdDir,
    target: context.serverTarget,
    ...managedKnotportdDeployPolicy(context, appVersion, args.force ? 'force' : 'connect'),
    force: args.force,
    appVersion
  })
  if (deployResult.outcome === 'installed-not-activated') {
    return {
      outcome: 'deferred',
      candidateVersion: deployResult.fullVersion,
      code: deployResult.code,
      reason: deployResult.reason,
      forceable:
        isForceableKnotportdDeferral(deployResult) ||
        deployResult.code === KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE
    }
  }
  if (deployResult.outcome === 'already-active') {
    await wakeAlreadyActiveKnotportd(slot)
  }
  const reprobe = () =>
    probeManagedKnotportdReadiness(
      context,
      localKnotportdDir,
      deployResult.fullVersion,
      args.signal
    )
  const readiness = await reprobe()
  await pruneManagedKnotportdVersions({
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployResult.fullVersion,
    readiness
  })
  return {
    version: deployResult.fullVersion,
    readiness,
    reprobe,
    ...(deployResult.outcome === 'already-active' ? {} : { created: true as const })
  }
}

function assertMigrationFence(
  userDataPath: string,
  target: SshTarget | undefined,
  environmentId: string,
  name: string
): void {
  const fence = target ? resolveKnotportdMigrationFence(userDataPath, target) : null
  if (
    fence?.state !== 'fenced' ||
    fence.cutover.destinationEnvironmentId !== environmentId ||
    fence.cutover.destinationName !== name
  ) {
    throw new Error('knotportd_migration_fence_required')
  }
}
