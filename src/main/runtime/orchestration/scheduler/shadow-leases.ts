import { setImmediate as yieldToRuntime } from 'node:timers/promises'
import { orchestrationReader } from '../db/reader-worker/orchestration-reader-client'
import { getRegisteredPtyPid } from '../../../memory/pty-registry'
import { LeaseClient, type Reservation } from '../../../native-backend/lease-client'
import { orchestrationShadowSupervisor } from '../../../native-backend/rust-backend-flags'
import { ShadowSupervisor } from '../../../native-backend/shadow-supervisor'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { ResourceTelemetrySnapshot } from '../../../../shared/orchestration/resource-telemetry'

const supervisors = new WeakMap<KnotportRuntimeService, ShadowSupervisor>()

export function withLeaseHealth(
  runtime: KnotportRuntimeService,
  sample: ResourceTelemetrySnapshot
): ResourceTelemetrySnapshot {
  const leases = supervisors.get(runtime)?.health
  return leases ? { ...sample, leases } : sample
}

export async function reservations(
  db: OrchestrationDb,
  runtime: Pick<KnotportRuntimeService, 'readBoundLocalPty'>,
  signal: AbortSignal
): Promise<Reservation[]> {
  signal.throwIfAborted()
  const rows = await orchestrationReader().read(db, 'shadowDispatches', null, signal)
  signal.throwIfAborted()
  const result: Reservation[] = []
  for (const [index, row] of rows.entries()) {
    if (index > 0 && index % 64 === 0) {
      await yieldToRuntime(undefined, { signal })
    }
    signal.throwIfAborted()
    const pty = row.handle && row.incarnation ? runtime.readBoundLocalPty(row.handle) : null
    const pid =
      pty &&
      pty.incarnation === row.incarnation &&
      (!row.workspace || row.workspace === pty.worktreeId)
        ? getRegisteredPtyPid(pty.ptyId)
        : null
    // Creation can precede binding. Never freeze an awaiting start to a null PID.
    if (row.awaiting && !pid) {
      continue
    }
    result.push({
      id: row.id,
      owner: row.id,
      task: row.task,
      resource: row.workspace ?? 'local',
      kind: 'worker',
      slot: row.id,
      pid,
      metadata: { agent: row.agent }
    })
  }
  return result
}

export function installShadowLeases(
  runtime: KnotportRuntimeService,
  db: OrchestrationDb,
  profile: string
) {
  if (process.platform !== 'darwin' || !orchestrationShadowSupervisor()) {
    return
  }
  const controller = new AbortController()
  const supervisor = new ShadowSupervisor(
    (signal) => reservations(db, runtime, signal),
    new LeaseClient(profile, controller.signal)
  )
  supervisors.set(runtime, supervisor)
  const stop = () => {
    controller.abort()
    detach()
    if (supervisors.get(runtime) === supervisor) {
      supervisors.delete(runtime)
    }
  }
  const detach = db.onClose(stop)
  void supervisor.run(controller.signal)
  return stop
}
