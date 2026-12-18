import type { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'
import { SchedulePropose, ScheduleSubscribe } from '../../../../../shared/orchestration/scheduler'
import { telemetryMemory } from '../../../../memory/telemetry-memory'
import { ScheduleSession } from '../../../orchestration/scheduler/session'
import { readPoolResources } from '../../../orchestration/scheduler/pool-resources'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import type { RpcContext } from '../../core'
import {
  defineOrchestrationMethod,
  defineOrchestrationStreamingMethod
} from './access/orchestration-method-access'
import { isPersonCaller } from './access/worker-approval-access'

const sessions = new Map<string, ScheduleSession>()
const access = {
  kind: 'localOnly',
  targets: {},
  rule: ({ ctx }: { ctx: RpcContext }) => {
    if (!isPersonCaller(ctx)) {
      throw new OrchestrationError('owner_required', 'Open Tasks in Knotport.')
    }
  }
} as const

export async function memorySample(): Promise<ResourceTelemetrySnapshot> {
  const memory = await telemetryMemory()
  const sampledAtMs = Date.now()
  return {
    v: 1,
    seq: sampledAtMs,
    sampledAtMs,
    stale: false,
    source: 'fallback',
    host: {
      ...memory,
      cpuBusyPct: null,
      foregroundHeadroomPct: null,
      memoryPressure: 'unknown',
      swapUsedMiB: null,
      diskFreeGiB: null,
      diskTotalGiB: null
    },
    power: {
      source: 'unknown',
      chargePct: null,
      remainingMinutes: null,
      lowPowerMode: null,
      thermal: 'unknown',
      policyMode: 'unknown'
    }
  }
}

export const SCHEDULE_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.scheduleMemory',
    permission: 'workspace',
    share: 'not-shared',
    access,
    params: null,
    handler: memorySample
  }),
  defineOrchestrationMethod({
    name: 'orchestration.schedulePropose',
    permission: 'workspace',
    share: 'not-shared',
    access,
    params: SchedulePropose,
    handler: ({ stream, ...change }, { runtime }) => {
      const session = sessions.get(stream)
      if (!session || session.db !== runtime.getOrchestrationDb()) {
        throw new OrchestrationError('schedule_closed', 'Reload the task schedule.')
      }
      return session.propose(change)
    }
  }),
  defineOrchestrationStreamingMethod({
    name: 'orchestration.scheduleSubscribe',
    permission: 'workspace',
    share: 'not-shared',
    access,
    params: ScheduleSubscribe,
    handler: async ({ cards, since = 0 }, { runtime, connectionId, requestId, signal }, emit) => {
      if (signal?.aborted) {
        return
      }
      const db = runtime.getOrchestrationDb()
      const session = new ScheduleSession(
        db,
        cards,
        since,
        (agents) => readPoolResources(runtime, agents),
        emit
      )
      const key = `schedule:${session.stream}`
      const close = () => runtime.cleanupSubscription(key)
      const off = db.onClose(close)
      sessions.set(session.stream, session)
      await new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout>
        runtime.registerSubscriptionCleanup(
          key,
          () => {
            clearTimeout(timer)
            off()
            sessions.delete(session.stream)
            session.close()
            signal?.removeEventListener('abort', close)
            emit({ type: 'end' })
            resolve()
          },
          connectionId,
          requestId
        )
        signal?.addEventListener('abort', close, { once: true })
        const poll = () => {
          void session.refresh().then(
            () => {
              if (sessions.has(session.stream)) {
                timer = setTimeout(poll, 5000)
              }
            },
            (error) => {
              reject(error)
              close()
            }
          )
        }
        if (signal?.aborted) {
          close()
        } else {
          poll()
        }
      })
    }
  })
]
