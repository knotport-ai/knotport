import type { AgentLaunchPreferences } from '../../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { agentChatPermissionModes } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  newChatPermissionMode,
  isAgentChatPermissionChoice
} from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  agentPermissionHasTerminalChoice,
  resolveAgentPermission
} from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { ordinaryOwnerBuild } from '../../../../security/ordinary-owner-authority'
import { queuedPermissionCeiling } from '../../../../native-chat/agent-session-wire/options/structured-agent-session-queued-permission'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import {
  effectiveChatPermission,
  type CoordinatorChatPermission
} from '../../../rpc/methods/orchestration/worker/start/worker-chat-permission'
import { readWorkerResumeSession } from '../../db/dispatch-context/worker-follow-up-lineage'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { OrchestrationError } from '../../orchestration-error'
import {
  resolveStructuredWorkerIdentity,
  structuredWorkerSession
} from '../../terminal-authority/structured-sessions/structured-worker-authority'
import { ownerTerminalDispatch } from './worker-owner-access'
import { workerRecipe } from './worker-resume-recipe'

export function resolveTerminalWorkerLaunchPreferences(
  agent: TuiAgent,
  parent: CoordinatorChatPermission | undefined,
  preferences?: AgentLaunchPreferences
) {
  if (!parent) {
    return preferences
  }
  const inherited = parent.mode === 'own' && parent.agent !== agent ? 'ask' : parent.mode
  const limit = queuedPermissionCeiling(inherited, preferences?.mode) ?? inherited
  return { ...preferences, mode: newChatPermissionMode(agent, limit) ?? limit }
}

/** Read the dispatch after workspace selection, setup retries and asynchronous placement. */
export function planWorkerLaunch(
  {
    runtime,
    db,
    dispatchId,
    launch
  }: {
    runtime: Pick<KnotportRuntimeService, 'requireStore'>
    db: OrchestrationDb
    dispatchId: string
    launch: { preferences?: AgentLaunchPreferences }
  },
  agent: TuiAgent,
  structured: boolean
) {
  const dispatch = db.getDispatchContextById(dispatchId)
  if (
    !dispatch ||
    dispatch.capability_revoked_at !== null ||
    db.isWorkerStopRequested(dispatchId)
  ) {
    throw new OrchestrationError('dispatch_inactive', 'Worker launch authority has expired.')
  }
  const creator = dispatch.creator_knotport_session_id
  const parent = creator
    ? (effectiveChatPermission(creator) ?? { agent, mode: 'ask' as const })
    : undefined
  let preferences = launch.preferences
  if (parent && parent.agent !== agent) {
    const target = resolveAgentPermission(agent, runtime.requireStore().getSettings()).choice
    const ceiling = queuedPermissionCeiling(target, preferences?.mode)
    if (ceiling) {
      preferences = { ...preferences, mode: ceiling }
    }
  }
  const retry = dispatch.retry_of_dispatch_id
    ? db.getWorkerTerminalResourceByOwner(dispatch.retry_of_dispatch_id)
    : undefined
  const identity = retry && resolveStructuredWorkerIdentity(retry.terminal_handle, db)
  if (identity) {
    const running = structuredWorkerSession(identity)
    const prior = effectiveChatPermission(
      running.kind === 'here' ? running.sessionId : identity.sessionId
    )
    if (prior?.agent === agent) {
      preferences = resolveTerminalWorkerLaunchPreferences(agent, prior, preferences)
    }
  }
  const previous = readWorkerResumeSession(retry)
  const owner = ownerTerminalDispatch(db, dispatch)
  if (previous && previous.agent === agent) {
    const saved = workerRecipe(previous)?.workerPermission
    if (
      !owner ||
      !saved ||
      saved === 'saved-thread' ||
      previous.captureHostId !== LOCAL_EXECUTION_HOST_ID
    ) {
      throw new OrchestrationError(
        'worker_not_restartable',
        'Cannot verify the previous worker permission. Start a fresh worker.'
      )
    }
    preferences = resolveTerminalWorkerLaunchPreferences(agent, { agent, mode: saved }, preferences)
  }
  const inherit =
    structured && parent?.mode === 'own' && parent.agent !== agent ? undefined : parent
  preferences = resolveTerminalWorkerLaunchPreferences(agent, inherit, preferences)
  const mode = preferences?.mode
  if (
    mode &&
    mode !== 'own' &&
    mode !== 'full-access' &&
    (!isAgentChatPermissionChoice(mode) ||
      !(structured
        ? newChatPermissionMode(agent, mode)
        : agentPermissionHasTerminalChoice(agent, mode)))
  ) {
    throw new OrchestrationError(
      'agent_unconfigured',
      `This worker cannot enforce ${mode} with ${agent}.`
    )
  }
  if (structured && !agentChatPermissionModes(agent) && preferences) {
    const { mode: _mode, ...rest } = preferences
    preferences = rest
  }
  const binding =
    !structured &&
    owner &&
    ordinaryOwnerBuild() &&
    (mode === 'ask' || mode === 'full-access') &&
    agentPermissionHasTerminalChoice(agent, mode)
      ? ({ agent, mode } as const)
      : undefined
  return {
    binding,
    dispatch,
    preferences,
    sandbox: {
      sessionId: dispatchId,
      principalKind: 'worker',
      githubWorkerDispatch: true,
      actsFor: owner ? 'owner' : 'non_owner',
      blockOwnerHostWrites: !owner
    } as const
  }
}

export type WorkerLaunchBinding = ReturnType<typeof planWorkerLaunch>['binding']
