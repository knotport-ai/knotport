// Who is calling `collab.*`. Only a session or terminal the host itself verified counts; no param
// names the caller, and no paired machine or outside person's turn is one.
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'
import { botOfSession } from '../../../bots/bot-session-tabs'
import type { CollabCaller } from '../../../collab/collab-raised-conflicts'
import { projectById, projectOfWorktree } from '../../../collab/collab-project-resolver'
import { externalClientIdOf } from '../../../context-adapters/connector-grant-store'
import { getContextAdapterRuntime } from '../../../context-adapters/context-adapter-runtime'
import { isSessionTainted } from '../../../security/taint-policy'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { InvalidArgumentError, type RpcContext } from '../core'

type Context = Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'> &
  Partial<Pick<RpcContext, 'orchestrationCompatibilityEvidence' | 'caller'>>

type VerifiedAgent = Omit<CollabCaller, 'project' | 'taskId' | 'label'> & {
  handle: string
  agent: string | null
  name: string | null
  /** The Project a bot works for, when its own chats run outside any checkout. */
  botProjectId: string | null
}

/** A turn that acts for someone other than the owner neither reads nor writes the owner's Project. */
function actsForOthers(context: Context, sessionId: string): boolean {
  const actsFor = context.runtime.getOrchestrationDb().getBotConversationActsFor(sessionId)?.actsFor
  return (
    isSessionTainted(sessionId) ||
    actsFor?.some((asker) => asker.kind !== 'owner') === true ||
    sessionId.includes('-confined-') ||
    context.runtime.getSessionConfinementPolicy?.(sessionId)?.confined === true
  )
}

function verifiedSession(context: Context): VerifiedAgent | null {
  const session = sessionCallerOf(context.orchestrationCaller)
  if (!session || actsForOthers(context, session.sessionId)) {
    return null
  }
  const record = readAgentSessionRecordStore()?.getRecord(session.sessionId)
  return {
    paneKey: session.paneKey ?? chatPaneKey(session.knotportSessionId),
    sessionId: session.sessionId,
    address: session.address,
    handle: session.address,
    worktreeId: session.workspaceId,
    agent: record?.provider ?? null,
    name: record?.conversationName ?? null,
    botProjectId: botOfSession(context.runtime.bots, session.sessionId)?.projectId ?? null
  }
}

function verifiedTerminal({
  runtime,
  orchestrationCompatibilityEvidence: evidence
}: Context): VerifiedAgent | null {
  const caller = runtime.verifyOrchestrationCompatibilityCaller(evidence, {
    currentRuntimeLaunchSufficient: true
  })
  const terminal = caller && runtime.getOrchestrationDispatchAuthority(caller.terminalHandle)
  if (!terminal || caller.hostScope.kind !== 'local') {
    return null
  }
  const [status] = agentHookServer.getStatusSnapshotForPane(caller.paneKey)
  return {
    paneKey: caller.paneKey,
    sessionId: null,
    address: caller.terminalHandle,
    handle: caller.terminalHandle,
    worktreeId: terminal.worktreeId,
    agent: status?.agentType ?? null,
    name: null,
    botProjectId: null
  }
}

/** The external client this host runs a call for; it works in no checkout, so it names its Project. */
function externalClientCaller(context: Context, projectId: string | undefined) {
  const { caller } = context
  const clientId =
    caller?.kind === 'mcp-hub'
      ? caller.clientId
      : caller?.kind === 'approved-write'
        ? externalClientIdOf(caller.principalKey)
        : null
  if (clientId === null) {
    if (projectId !== undefined) {
      throw new InvalidArgumentError('An agent in Knotport works in its own Project.')
    }
    return null
  }
  const project = projectId ? projectById(context.runtime.requireStore(), projectId) : null
  if (!project) {
    throw new InvalidArgumentError('Name a Project on this computer by its id.')
  }
  return {
    project,
    paneKey: `mcp:${clientId}`,
    sessionId: null,
    address: null,
    worktreeId: '',
    taskId: null,
    label:
      getContextAdapterRuntime().indexDb.externalClients.get(clientId)?.label ?? 'External agent'
  } satisfies CollabCaller
}

/** The calling agent and its Project, or null when either cannot be told. */
export function collabCaller(context: Context, projectId?: string): CollabCaller | null {
  const client = externalClientCaller(context, projectId)
  if (client) {
    return client
  }
  if (context.pairedDeviceId !== undefined || context.orchestrationCaller?.kind === 'peer') {
    return null
  }
  const agent = context.orchestrationCaller ? verifiedSession(context) : verifiedTerminal(context)
  if (!agent) {
    return null
  }
  const store = context.runtime.requireStore()
  const project =
    projectOfWorktree(store, agent.worktreeId) ??
    (agent.botProjectId ? projectById(store, agent.botProjectId) : null)
  if (!project) {
    return null
  }
  const db = context.runtime.getOrchestrationDb()
  const taskId = db.getActiveDispatchForIdentity(agent.handle, agent.paneKey)?.task_id ?? null
  const task = taskId ? db.getTask(taskId) : undefined
  const kind = agent.agent ? (tuiAgentDisplayName(agent.agent) ?? agent.agent) : 'Agent'
  const name = agent.name ?? task?.display_name ?? task?.task_title
  return {
    project,
    paneKey: agent.paneKey,
    sessionId: agent.sessionId,
    address: agent.address,
    worktreeId: agent.worktreeId,
    taskId,
    label: name ? `${kind} · ${name.replace(/\s+/g, ' ').trim().slice(0, 40)}` : kind
  }
}

/** The caller of a write; the refusal says which half is missing. */
export function collabWriter(context: Context, projectId?: string): CollabCaller {
  const caller = collabCaller(context, projectId)
  if (caller) {
    return caller
  }
  const verified =
    context.pairedDeviceId === undefined &&
    context.orchestrationCaller?.kind !== 'peer' &&
    (context.orchestrationCaller ? verifiedSession(context) : verifiedTerminal(context))
  throw new InvalidArgumentError(
    verified
      ? 'This folder is not part of a Project.'
      : 'Only an agent Knotport started on this computer for its owner can write here. Run this from that agent.'
  )
}
