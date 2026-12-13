import type { KnotportdManagedRestartResult } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import {
  knotportdLaunchSshSessionProbeCommand,
  parseKnotportdLaunchSshSession,
  recordsKnotportdLaunchSshSession,
  type KnotportdLaunchSshSession
} from '../install/knotportd-launch-ssh-session'
import { withManagedKnotportdLifecycle } from './knotportd-managed-lifecycle'
import {
  managedKnotportdInstallDir,
  managedKnotportdSlot,
  requireManagedKnotportdEnvironment,
  requireManagedKnotportdInfrastructure,
  resolveLinkedKnotportdContext
} from './knotportd-managed-runtime-context'
import { resolveKnotportdRemoteContext } from '../install/knotportd-remote-context'

import { rebuildKnotportdManagedTunnel } from './knotportd-managed-tunnel'
import { wakeStoppedManagedKnotportd } from './knotportd-managed-wake'
import { knotportdSlotDir } from '../activation/knotportd-recovery-slot'
import { execKnotportdRemote } from '../install/knotportd-remote-runtime-control'
import { collectManagedTerminalCensus } from './knotportd-terminal-census-client'
import { updateTerminalCounts } from '../activation/knotportd-fenced-stop'
import { stopIdleKnotportdForRestart } from './knotportd-idle-restart-stop'

export async function readManagedKnotportdLaunchSshSession(
  userDataPath: string,
  environmentId: string
): Promise<KnotportdLaunchSshSession> {
  const { deployment } = await requireManagedKnotportdEnvironment(userDataPath, environmentId)
  const { connectionManager, targetStore } = requireManagedKnotportdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  // Background checks must not reconnect hosts the user left.
  const connection =
    target && connectionManager.getState(target.id)?.status === 'connected'
      ? (connectionManager.getConnection(target.id) ?? null)
      : null
  if (!target || !connection) {
    return 'unverifiable'
  }
  const context = await resolveKnotportdRemoteContext(target, connection)
  if (!recordsKnotportdLaunchSshSession(context.host)) {
    return 'not-applicable'
  }
  const active = context.activationRecord.active
  if (!active) {
    return 'not-recorded'
  }
  return parseKnotportdLaunchSshSession(
    await execKnotportdRemote(
      { conn: context.connection, host: context.host },
      knotportdLaunchSshSessionProbeCommand(
        context.host,
        managedKnotportdInstallDir(context, active),
        context.userDataDir
      )
    )
  )
}

/** Restart only without terminals: surviving daemons retain the old SSH-session attribution. */
export async function restartManagedKnotportdEnvironment(
  userDataPath: string,
  selector: string
): Promise<KnotportdManagedRestartResult> {
  return await withManagedKnotportdLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedKnotportdContext(environment, deployment)
      if (!context.activationRecord.active) {
        return { outcome: 'not-restarted', reason: 'This host has no activated Knotport server.' }
      }
      const counts = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(
          userDataPath,
          environment,
          context.activationRecord,
          undefined,
          options
        )
      )
      // Reject live terminals before waiting for the host lock.
      const census = await counts.countFirst()
      if (census.liveSessions !== 0) {
        return {
          outcome: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const slot = managedKnotportdSlot(context, deployment.remotePort)
      const stopped = await stopIdleKnotportdForRestart(slot, counts)
      if (stopped.state === 'terminals-running') {
        return {
          outcome: 'terminals-running',
          liveSessions: stopped.liveSessions,
          liveRelays: stopped.liveRelays
        }
      }
      if (stopped.state === 'kept') {
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      // Wake even when daemon retirement failed: the stopped server cannot serve clients.
      const wake = await wakeStoppedManagedKnotportd(slot)
      if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
        return {
          outcome: 'not-restarted',
          reason:
            wake.outcome === 'recovery-refused'
              ? wake.reason
              : `This host’s Knotport server stopped but did not start again (${wake.outcome}); reconnect to start it.`
        }
      }
      // Restart may bind a different port than the existing forward.
      await rebuildKnotportdManagedTunnel(userDataPath, environment.id)
      const dir = knotportdSlotDir(slot, stopped.version)
      if (stopped.state === 'daemon-kept') {
        // A retained daemon keeps old attribution, so preserve the warning.
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      const session = parseKnotportdLaunchSshSession(
        await execKnotportdRemote(
          slot,
          knotportdLaunchSshSessionProbeCommand(slot.host, dir, slot.userDataDir)
        )
      )
      if (session === 'exited') {
        return {
          outcome: 'not-restarted',
          reason:
            'This host’s Knotport server restarted, but its terminals still belong to an SSH session ' +
            'that has ended: its terminal daemon was still running, or this connection opens a ' +
            'new SSH session for each command. Turn on SSH connection reuse for this host if ' +
            'it is off, then restart again.'
        }
      }
      return { outcome: 'restarted', environmentId: environment.id }
    }
  )
}
