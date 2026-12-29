import { availableParallelism, totalmem } from 'node:os'
import {
  resolveMaxConcurrentWorkersPerAgent,
  type WorkerAgentConcurrencySettings
} from '../../../../../shared/orchestration/workers/worker-agent-concurrency'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { orchestrationReader } from '../../db/reader-worker/orchestration-reader-client'
import { ResourceTelemetryClient } from '../../../../native-backend/resource-telemetry'
import { getCanonicalUserDataPath } from '../../../../persistence/loading-store/user-data-path'
import { isWorkIntakeHeld } from '../../../../startup/quit/work-intake-hold'
import { ConcurrencyGovernor, hostSlotBounds } from '../../scheduler/concurrency-governor'
import { admissionCards } from '../../scheduler/admission-cards'
import { workerPoolLifetime, workerPoolStopped, PoolClosed } from './worker-pool-lifetime'
import { WorkerAgentSlots } from './worker-agent-slots'

type SlotRuntime = Pick<KnotportRuntimeService, 'getOrchestrationDb' | 'requireStore'> &
  Partial<Pick<KnotportRuntimeService, 'peekStore'>>

const byRuntime = new WeakMap<SlotRuntime, ReturnType<typeof createPool>>()

function createPool(runtime: SlotRuntime) {
  const db = runtime.getOrchestrationDb()
  const lifetime = workerPoolLifetime(runtime, db)
  // A storeless runtime has no profile preferences. It still uses the normal static host
  // and account limits. Exceptions reading a configured store or occupancy propagate.
  const store = runtime.peekStore ? runtime.peekStore() : runtime.requireStore()
  const accountCap = () => resolveMaxConcurrentWorkersPerAgent(store?.getSettings())
  let governor: ConcurrencyGovernor
  let unsubscribe: (() => void) | undefined
  const slots = new WorkerAgentSlots({
    openWorkers: () => orchestrationReader().read(db, 'workerOccupancy', admissionCards(db)),
    cap: accountCap,
    hostCap: () => governor.state.effectiveLimit,
    held: isWorkIntakeHeld,
    setTimer: (run, delayMs) => {
      const timer = setTimeout(run, delayMs)
      timer.unref?.()
      return { cancel: () => clearTimeout(timer) }
    }
  })

  const boundsOf = (settings: WorkerAgentConcurrencySettings) =>
    hostSlotBounds(availableParallelism(), totalmem() / 2 ** 20, settings.maxConcurrentWorkers)
  function configure(settings: WorkerAgentConcurrencySettings) {
    governor?.stop()
    unsubscribe?.()
    unsubscribe = undefined
    const adaptive = settings.adaptiveWorkerConcurrency === true
    const next = new ConcurrencyGovernor({
      ...boundsOf(settings),
      adaptive
    })
    governor = next
    if (adaptive) {
      const path = getCanonicalUserDataPath()
      const client = new ResourceTelemetryClient(path, path)
      unsubscribe = client.subscribe((sample) => next.observe(sample))
      next.start(
        () => slots.queueDepth,
        () => {
          if (slots.queueDepth) {
            slots.pump()
          }
        }
      )
    }
    if (slots.queueDepth) {
      slots.pump()
    }
  }
  db.workerAdmissionChanged = (id) => slots.invalidate(id)
  configure(store?.getSettings() ?? {})
  const off = store?.onSettingsChanged?.((updates, settings) => {
    if (
      'adaptiveWorkerConcurrency' in updates &&
      (settings.adaptiveWorkerConcurrency === true) !== (governor.state.policyMode === 'adaptive')
    ) {
      configure(settings)
      return
    }
    if ('maxConcurrentWorkers' in updates) {
      governor.updateBounds(boundsOf(settings))
    }
    if ('maxConcurrentWorkersPerAgent' in updates || 'maxConcurrentWorkers' in updates) {
      slots.pump()
    }
  })
  lifetime.addEventListener(
    'abort',
    () => {
      off?.()
      governor.stop()
      unsubscribe?.()
      db.workerAdmissionChanged = undefined
      slots.dispose()
      byRuntime.delete(runtime)
    },
    { once: true }
  )
  return {
    slots,
    lifetime,
    accountCap,
    get governor() {
      return { ...governor.state, queueDepth: slots.queueDepth }
    }
  }
}

export function workerAgentPool(runtime: SlotRuntime) {
  if (workerPoolStopped(runtime)) {
    throw new PoolClosed()
  }
  let pool = byRuntime.get(runtime)
  if (!pool) {
    pool = createPool(runtime)
    byRuntime.set(runtime, pool)
  }
  return pool
}
