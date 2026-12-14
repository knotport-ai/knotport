import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-wire'
import {
  selectHostModelCatalogSnapshot,
  withHostModelCatalogAnswer,
  HOST_MODEL_CATALOG_ACCOUNT_SETTINGS,
  type HostModelCatalogLaunch,
  type HostModelCatalogSnapshot
} from '../../../../../shared/agent-session/options/model-catalog/host-model-catalog-snapshot-rules'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callStructuredAgentSession } from '../requests/structured-agent-session-call'
import { structuredAgentSessionHostKey } from '../host-capabilities/structured-agent-session-host-capability'
import { useAppStore } from '@/store/index'
import { readRuntimeHostStatusEntry } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { lastVerifiedRuntimeStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { runtimeEnvironmentContinuityStamp } from '../../rpc/environment-revisions/runtime-environment-revision'

// Per host and agent; absence or an account-setting change drops them.
const snapshots = new Map<string, { context: string; answer: HostModelCatalogSnapshot }>()
// Bumped when a host's answers are dropped, so a preload sent before then records nothing.
const generations = new Map<string, number>()
const accountGenerations = new Map<string, number>()
const forgottenListeners = new Set<() => void>()
// Bumped per host and agent by each chat's answer, so an older preload never replaces it.
const chatAnswers = new Map<string, number>()

// One preload read per host, agent, options and generation in flight: overlapping preloads (a
// reconnect during startup, React's double mount in dev) share it instead of asking again.
const preloadsInFlight = new Map<string, Promise<AgentSessionModelCatalogResult>>()

function snapshotKey(hostKey: string, agent: string): string {
  return `${hostKey}\u0000${agent}`
}

export function modelMenuCatalogOwnershipContext(target: RuntimeClientTarget) {
  const host = structuredAgentSessionHostKey(target)
  if (target.kind === 'local') {
    const { settings } = useAppStore.getState()
    const selectedId =
      settings?.activeCodexManagedAccountIdsByRuntime?.host ?? settings?.activeCodexManagedAccountId
    const account = settings?.codexManagedAccounts?.find((row) => row.id === selectedId)
    return {
      runtime: host,
      account: JSON.stringify([
        selectedId,
        account?.managedHomePath,
        account?.providerAccountId,
        account?.workspaceAccountId,
        settings?.agentCmdOverrides?.codex,
        settings?.agentDefaultArgs?.codex,
        settings?.agentDefaultEnv?.codex,
        settings?.nativeChatInheritShellEnvironment,
        settings?.nativeChatShellEnvironmentVariables
      ])
    }
  }
  const status = readRuntimeHostStatusEntry(target.environmentId)
  return {
    runtime: JSON.stringify([
      host,
      runtimeEnvironmentContinuityStamp(target.environmentId),
      status?.connectionGeneration,
      lastVerifiedRuntimeStatus(status)?.runtimeId
    ]),
    account: String(accountGenerations.get(host) ?? 0)
  }
}

function modelCatalogRuntimeContext(target: RuntimeClientTarget): string {
  const state = useAppStore.getState()
  const status =
    target.kind === 'environment' ? readRuntimeHostStatusEntry(target.environmentId) : undefined
  return JSON.stringify(
    target.kind === 'local'
      ? HOST_MODEL_CATALOG_ACCOUNT_SETTINGS.map((key) => state.settings?.[key])
      : [
          runtimeEnvironmentContinuityStamp(target.environmentId),
          status?.hostContactEpoch,
          status?.connectionGeneration,
          lastVerifiedRuntimeStatus(status)?.runtimeId,
          accountGenerations.get(structuredAgentSessionHostKey(target))
        ]
  )
}

export function modelMenuRequestContext(target: RuntimeClientTarget): string {
  return `${hostModelCatalogGeneration(target)}\u0000${modelCatalogRuntimeContext(target)}`
}

function readPreloadCatalog(
  target: RuntimeClientTarget,
  key: string,
  context: string,
  agent: string,
  options: { savedOnly?: true }
): Promise<AgentSessionModelCatalogResult> {
  const flightKey = `${key}\u0000${context}\u0000${options.savedOnly === true}`
  const inFlight = preloadsInFlight.get(flightKey)
  if (inFlight) {
    return inFlight
  }
  const request = callStructuredAgentSession<AgentSessionModelCatalogResult>(
    target,
    'agentSession.modelCatalog',
    { agent, ...options }
  ).finally(() => {
    if (preloadsInFlight.get(flightKey) === request) {
      preloadsInFlight.delete(flightKey)
    }
  })
  preloadsInFlight.set(flightKey, request)
  return request
}

/** Undefined until host answers for this frame. */
export function readHostModelCatalogSnapshot(
  target: RuntimeClientTarget,
  agent: string,
  launch: HostModelCatalogLaunch
): AgentSessionModelCatalogResult | undefined {
  const held = snapshots.get(snapshotKey(structuredAgentSessionHostKey(target), agent))
  return held?.context === modelCatalogRuntimeContext(target)
    ? selectHostModelCatalogSnapshot(held.answer, launch)
    : undefined
}

/** Keeps a host answer for the account a new chat pins; `worktree` null for a session-less read. */
export function recordHostModelCatalogSnapshot(
  target: RuntimeClientTarget,
  agent: string,
  worktree: string | null,
  catalog: AgentSessionModelCatalogResult
): void {
  if (catalog.foregroundOnly) {
    return
  }
  const key = snapshotKey(structuredAgentSessionHostKey(target), agent)
  const context = modelCatalogRuntimeContext(target)
  const held = snapshots.get(key)
  const previous = held?.context === context ? held.answer : undefined
  const next = withHostModelCatalogAnswer(previous, worktree, catalog)
  if (worktree !== null && next !== previous && next?.byWorktree.has(worktree)) {
    chatAnswers.set(key, (chatAnswers.get(key) ?? 0) + 1)
  }
  if (next) {
    snapshots.set(key, { context, answer: next })
  } else {
    snapshots.delete(key)
  }
}

/** Drop all or selected agents’ host answers when the account a new chat pins may change. */
export function forgetHostModelCatalogSnapshots(
  target: RuntimeClientTarget,
  agents?: readonly string[]
): void {
  const hostKey = structuredAgentSessionHostKey(target)
  generations.set(hostKey, (generations.get(hostKey) ?? 0) + 1)
  for (const key of snapshots.keys()) {
    const [keyHost, keyAgent] = key.split('\u0000')
    if (keyHost === hostKey && (!agents || agents.includes(keyAgent ?? ''))) {
      snapshots.delete(key)
    }
  }
  forgottenListeners.forEach((listener) => listener())
}

export function notePairedHostModelCatalogAccountChange(environmentId: string): void {
  const target = { kind: 'environment', environmentId } as const
  const host = structuredAgentSessionHostKey(target)
  accountGenerations.set(host, (accountGenerations.get(host) ?? 0) + 1)
  forgetHostModelCatalogSnapshots(target)
}

/** Changes whenever this host's answers are dropped, so a held answer can tell it is out of date. */
export function hostModelCatalogGeneration(target: RuntimeClientTarget): number {
  return generations.get(structuredAgentSessionHostKey(target)) ?? 0
}

export function subscribeHostModelCatalogForgotten(listener: () => void): () => void {
  forgottenListeners.add(listener)
  return () => forgottenListeners.delete(listener)
}

/** The agents a host has answered for, so a reconnect can read them again. */
export function hostModelCatalogSnapshotAgents(target: RuntimeClientTarget): string[] {
  const prefix = `${structuredAgentSessionHostKey(target)}\u0000`
  return [...snapshots.keys()]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
}

/** Preload account-level lists per agent; failed reads prove no absence. Send savedOnly only when host advertises it, avoiding unsaved CLI listing. */
export async function preloadHostModelCatalogSnapshots(
  target: RuntimeClientTarget,
  agents: readonly string[],
  options: { savedOnly?: true } = {}
): Promise<void> {
  const hostKey = structuredAgentSessionHostKey(target)
  const context = modelMenuRequestContext(target)
  await Promise.all(
    agents.map((agent) => {
      const key = snapshotKey(hostKey, agent)
      const answersAtSend = chatAnswers.get(key) ?? 0
      return readPreloadCatalog(target, key, context, agent, options)
        .then((catalog) => {
          if (
            modelMenuRequestContext(target) === context &&
            (chatAnswers.get(key) ?? 0) === answersAtSend
          ) {
            recordHostModelCatalogSnapshot(target, agent, null, catalog)
          }
        })
        .catch(() => undefined)
    })
  )
}

export function resetHostModelCatalogSnapshotsForTests(): void {
  snapshots.clear()
  generations.clear()
  chatAnswers.clear()
  preloadsInFlight.clear()
}
