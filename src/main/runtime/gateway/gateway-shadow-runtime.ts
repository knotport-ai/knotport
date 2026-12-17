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
import { workerDockSourceOfSession } from '../orchestration/dock/worker-dock-source'
import type { RuntimeCrewReadModelHost } from '../workspaces/persisted-surfaces/crew-operations'
import { GatewayShadow, type GatewayShadowReader } from './gateway-shadow'
import { GatewayShadowWorkerClient } from './gateway-shadow-worker-client'
import { readGatewayOwnerPrompts } from './gateway-structured-prompts'
import { GatewayCommandAuthority } from './gateway-command-authority'
import { createGatewayCommandEffect } from './gateway-command-runtime'
import { observeGatewayStartedTask } from './gateway-started-task-observation'
import { setGatewayAlertSource, wakeGatewayAlerts } from './gateway-alert-source'
import { gatewayAlertsEnabled } from './gateway-switches'
import { recoverGatewayCommand } from './gateway-command-recovery'
import { clearGatewayRoute, refreshGatewayRoute } from './gateway-queue-binding'
import { gatewayOwnerSession, type GatewaySessionAudience } from './gateway-bot-chat-access'
import {
  gatewayBotChatCovers,
  readGatewayBotChats,
  type GatewayBotChatRuntime
} from './gateway-bot-chat-source'

export type GatewayShadowRuntime = GatewaySessionAudience &
  GatewayBotChatRuntime &
  Pick<KnotportRuntimeService, 'onNotificationDispatched'> & {
    getCrewReadModelHost: () => Pick<
      RuntimeCrewReadModelHost,
      'orchestrationDbChanges' | 'onClientEvent'
    >
  }

const shadows = new WeakMap<GatewayShadowRuntime, GatewayShadowReader>()
const authorities = new WeakMap<KnotportRuntimeService, GatewayCommandAuthority>()
const authorityFactories = new WeakMap<
  GatewayShadowRuntime,
  (runtime: KnotportRuntimeService) => GatewayCommandAuthority
>()
const REPAIR_INTERVAL_MS = 30_000
const WAKE_DELAY_MS = 150

export function getGatewayShadow(runtime: GatewayShadowRuntime): GatewayShadowReader | undefined {
  return shadows.get(runtime)
}

export function getGatewayCommandAuthority(
  runtime: KnotportRuntimeService
): GatewayCommandAuthority | undefined {
  const factory = authorityFactories.get(runtime)
  if (!factory) {
    authorities.delete(runtime)
    return undefined
  }
  const existing = authorities.get(runtime)
  if (existing) {
    return existing
  }
  const authority = factory(runtime)
  authorities.set(runtime, authority)
  return authority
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
  const taskFile = orchestrationDbFile(userData)
  const launchingSessions = new Set<string>()
  const shadow = new GatewayShadow(
    {
      reconcile: (...args) => worker.call('reconcile', ...args),
      recordInformation: async ({ origin, ...attention }) => {
        // The owning task produces its own outcome. A dispatch keeps custody of its bound
        // session or pane, including the announcement that arrives after it reports completion.
        if (
          origin &&
          ((origin.kind === 'session' && (await worker.call('tracksSession', origin.id))) ||
            (await worker.call('dispatchAnnouncement', taskFile, origin)))
        ) {
          return
        }
        await worker.call('recordInformation', attention)
      },
      snapshot: () => worker.call('snapshot'),
      eventsAfter: (after) => worker.call('eventsAfter', after),
      close: () => worker.close()
    },
    {
      orchestration: () => worker.call('orchestration', taskFile, botWorkStoreFile(profile)),
      botItems: () => worker.call('botItems', botItemsStoreFile(profile), Date.now()),
      structuredPrompts: () => readGatewayOwnerPrompts(runtime),
      botChats: () =>
        readGatewayBotChats(
          runtime,
          Date.now(),
          // A phone's task already has its chat while it is still being recorded. Listing that chat
          // too would show the phone the same task twice.
          (root) => launchingSessions.has(root) || worker.call('tracksSession', root)
        )
    },
    reportFailure
  )
  const stops: (() => void)[] = []
  let wake: ReturnType<typeof setTimeout> | undefined
  let stopStructured: (() => void) | undefined
  let stopped = false
  let taskRepair: Promise<void> | undefined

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
    clearGatewayRoute(runtime)
    setGatewayAlertSource(runtime, null)
    authorityFactories.delete(runtime)
    shadow.stop()
  }
  const refresh = async () => {
    try {
      if (isHostShuttingDown() || getProfileUserDataPath() !== profile) {
        stop()
        return
      }
      await shadow.refresh()
      taskRepair ??= repairTasks().finally(() => {
        taskRepair = undefined
      })
      await taskRepair
      if (gatewayAlertsEnabled()) {
        wakeGatewayAlerts(runtime)
      }
    } catch {
      reportFailure()
    }
  }
  const repairTasks = async () => {
    const host = getStructuredAgentSessionHost()
    if (!host) {
      return
    }
    for (const entry of await worker.call('runningTasks')) {
      if (stopped) {
        return
      }
      const outcome = await observeGatewayStartedTask(host, entry).catch(() => undefined)
      if (outcome && !stopped) {
        await worker.call('settleTask', entry.sessionId, outcome.status, outcome.at)
      }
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
          const { scope, sessionId, turnId, outcome, completedAt, awaitingUser, quiet } =
            event.completion
          if (
            scope.executionHostId === LOCAL_EXECUTION_HOST_ID &&
            !launchingSessions.has(sessionId) &&
            !awaitingUser &&
            !quiet &&
            (outcome === 'success' || outcome === 'failure') &&
            gatewayOwnerSession(runtime, sessionId) &&
            // A bot chat tells its own turns, with what the bot said.
            !gatewayBotChatCovers(runtime, sessionId)
          ) {
            shadow.recordInformation({
              kind: 'information',
              id: newsId('structured-turn', sessionId, turnId),
              outcome: outcome === 'success' ? 'completed' : 'failed',
              summary: outcome === 'success' ? 'Agent turn completed' : 'Agent turn failed',
              occurredAt: completedAt,
              origin: { kind: 'session', id: workerDockSourceOfSession(sessionId) }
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
          occurredAt: event.emittedAt ?? Date.now(),
          ...(event.paneKey ? { origin: { kind: 'pane', id: event.paneKey } } : {})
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
    if (gatewayAlertsEnabled()) {
      setGatewayAlertSource(runtime, {
        pending: (now) => worker.call('pendingAlerts', now),
        acknowledge: (id) => worker.call('acknowledgeAlert', id)
      })
    }
    authorityFactories.set(
      runtime,
      (host) =>
        new GatewayCommandAuthority({
          claim: (input) => worker.call('claimCommand', input),
          finish: async (input) => {
            try {
              return await worker.call('finishCommand', input)
            } finally {
              if (input.startedTask) {
                launchingSessions.delete(input.startedTask.sessionId)
              }
            }
          },
          resolution: (id) => worker.call('decisionResolution', id),
          snapshot: () => shadow.snapshot(),
          refresh,
          recover: (...args) => recoverGatewayCommand(host, ...args),
          apply: createGatewayCommandEffect(host, (id, launching) => {
            if (launching) {
              launchingSessions.add(id)
            } else {
              launchingSessions.delete(id)
            }
          }),
          isServing: () => !stopped && !isHostShuttingDown() && getProfileUserDataPath() === profile
        })
    )
    schedule()
    // Publication never blocks when the account transport or listener is still starting.
    void refreshGatewayRoute(runtime).catch(() => {})
  } catch (error) {
    stop()
    throw error
  }
}
