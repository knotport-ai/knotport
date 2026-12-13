import { createHash } from 'node:crypto'
import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { botItemsStoreFile } from '../../bots/bot-items-input'
import { botWorkStoreFile } from '../../bots/bot-work-ops'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { orchestrationDbFile } from '../orchestration/db/orchestration-db-file'
import type { RuntimeCrewReadModelHost } from '../workspaces/persisted-surfaces/crew-operations'
import { GatewayShadow, type GatewayShadowReader } from './gateway-shadow'
import { GatewayShadowWorkerClient } from './gateway-shadow-worker-client'
import { readGatewayStructuredPrompts } from './gateway-structured-prompts'

export type GatewayShadowRuntime = Pick<KnotportRuntimeService, 'onNotificationDispatched'> & {
  getCrewReadModelHost: () => Pick<
    RuntimeCrewReadModelHost,
    'orchestrationDbChanges' | 'onClientEvent'
  >
}

const shadows = new WeakMap<GatewayShadowRuntime, GatewayShadowReader>()
const REPAIR_INTERVAL_MS = 30_000
const WAKE_DELAY_MS = 150

export function getGatewayShadow(runtime: GatewayShadowRuntime): GatewayShadowReader | undefined {
  return shadows.get(runtime)
}

function newsId(source: string, ...identity: string[]): string {
  return `${source}:${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`
}

export async function startGatewayShadow(runtime: GatewayShadowRuntime): Promise<void> {
  if (isHostShuttingDown() || shadows.has(runtime)) {
    return
  }
  const userData = getAppEnvironment().getPath('userData')
  const profile = getProfileUserDataPath()
  const directory = join(userData, 'gateway-shadow')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'projection.sqlite')
  const file = await open(path, 'a', 0o600)
  await file.close()
  if (isHostShuttingDown() || shadows.has(runtime)) {
    return
  }

  let warned = false
  const reportFailure = () => {
    if (!warned) {
      warned = true
      console.warn('[gateway] A shadow source could not be read or recorded')
    }
  }
  const worker = new GatewayShadowWorkerClient(path)
  const shadow = new GatewayShadow(
    {
      reconcile: (...args) => worker.call('reconcile', ...args),
      recordInformation: (attention) => worker.call('recordInformation', attention),
      snapshot: () => worker.call('snapshot'),
      eventsAfter: (after) => worker.call('eventsAfter', after),
      close: () => worker.close()
    },
    {
      orchestration: () =>
        worker.call('orchestration', orchestrationDbFile(userData), botWorkStoreFile(profile)),
      botItems: () => worker.call('botItems', botItemsStoreFile(profile), Date.now()),
      structuredPrompts: async () => {
        const host = getStructuredAgentSessionHost()
        return host ? readGatewayStructuredPrompts(host) : null
      }
    },
    reportFailure
  )
  const stops: (() => void)[] = []
  let wake: ReturnType<typeof setTimeout> | undefined
  let stopStructured: (() => void) | undefined
  let stopped = false

  const stop = () => {
    if (stopped) {
      return
    }
    stopped = true
    clearTimeout(wake)
    stopStructured?.()
    for (const unsubscribe of stops) {
      unsubscribe()
    }
    shadows.delete(runtime)
    shadow.stop()
  }
  const refresh = async () => {
    try {
      if (isHostShuttingDown() || getProfileUserDataPath() !== profile) {
        stop()
        return
      }
      await shadow.refresh()
    } catch {
      reportFailure()
    }
  }
  const schedule = () => {
    if (!stopped && !wake) {
      wake = setTimeout(() => {
        wake = undefined
        void refresh()
      }, WAKE_DELAY_MS).unref()
    }
  }
  const bindStructuredHost = () => {
    stopStructured?.()
    stopStructured = getStructuredAgentSessionHost()?.subscribeTurnCompletions({
      id: 'gateway-shadow',
      includePrompts: true,
      emit: (event) => {
        if (event.type === 'completion') {
          const {
            scope,
            sessionId,
            turnId,
            outcome,
            completedAt,
            journalCursor,
            awaitingUser,
            quiet
          } = event.completion
          if (
            scope.executionHostId === LOCAL_EXECUTION_HOST_ID &&
            !awaitingUser &&
            !quiet &&
            (outcome === 'success' || outcome === 'failure')
          ) {
            shadow.recordInformation({
              kind: 'information',
              id: newsId(
                'structured-turn',
                sessionId,
                turnId,
                journalCursor?.epoch ?? '',
                String(journalCursor?.sequence ?? '')
              ),
              outcome: outcome === 'success' ? 'completed' : 'failed',
              summary: outcome === 'success' ? 'Agent turn completed' : 'Agent turn failed',
              occurredAt: completedAt
            })
          }
        }
        schedule()
      },
      onState: schedule,
      onClosed: schedule
    })
    schedule()
  }

  try {
    const crew = runtime.getCrewReadModelHost()
    stops.push(crew.orchestrationDbChanges.subscribe(schedule))
    stops.push(
      crew.onClientEvent((event) => {
        if (event.type === 'botsChanged') {
          schedule()
        }
      })
    )
    stops.push(onStructuredAgentSessionHostChanged(bindStructuredHost))
    stops.push(
      runtime.onNotificationDispatched((event) => {
        if (
          event.type !== 'notification' ||
          event.source !== 'agent-task-complete' ||
          event.agentState !== 'done' ||
          !event.notificationId ||
          event.structuredOrigin ||
          event.executionHost ||
          (event.workspaceExecutionHostId &&
            event.workspaceExecutionHostId !== LOCAL_EXECUTION_HOST_ID)
        ) {
          return
        }
        shadow.recordInformation({
          kind: 'information',
          id: newsId('terminal-news', event.notificationId),
          outcome: 'completed',
          summary: 'Terminal task completed',
          occurredAt: event.emittedAt ?? Date.now()
        })
        schedule()
      })
    )
    // Changes are the fast path. Read again after an idle period to recover a dropped wake.
    let repair: ReturnType<typeof setTimeout> | undefined
    const armRepair = () => {
      if (!stopped) {
        repair = setTimeout(() => {
          void refresh().finally(armRepair)
        }, REPAIR_INTERVAL_MS).unref()
      }
    }
    stops.push(() => clearTimeout(repair))
    armRepair()
    bindStructuredHost()
    shadows.set(runtime, shadow)
    schedule()
  } catch (error) {
    stop()
    throw error
  }
}
