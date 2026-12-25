import { preparedLaunchRoots } from '../../../security/universal-agent-sandbox-roots'
import { prepareSandboxHostWrites } from '../../../security/owner-host-writable-roots'
import { launchNeedsWorkspaceGuard } from '../../../security/ordinary-owner-authority'
import { prepareGuardForLaunch } from '../../../security/launch-guard-preparation'
import { restrictGithubBroker } from '../../../security/workspace-github-broker-launch'
import { toolFreeSession, type ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'
import {
  ensureConfinedSandboxCwd,
  isConfinedTurnPolicy,
  launchToolConfinement,
  resolveLaunchConfinementPolicy
} from '../../../bots/shared-groups/non-owner-confinement-enforcement'
import { formatNonOwnerSessionScenario } from '../../../bots/shared-groups/turn-scenario-context'
import { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import {
  pinProviderRelayFront,
  canPinStructuredProviderRelayFront
} from '../../../provider-relay/provider-relay-front-pins'
import type { AgentSessionJournalIdentity } from '../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { StructuredAgentDefinition } from '../../../native-chat/agent-session-wire/providers/structured-agent-definition'
import { createNativeChatVisualsDelivery } from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { resolveAgentSessionLaunchDirectory } from './agent-session-launch-directory'
import { admittedRecord } from './structured-agent-launch-record-admission'
import { once, sharedChatToolAccess } from './structured-launch-lazy-reads'
import type { StructuredAgentAdapterContext } from '../installation/structured-agent-runtime-registration-types'
import {
  sealStructuredSessionChildAsync,
  STRUCTURED_CHILD_ENV_TO_DELETE
} from '../environment/structured-session-child-env'
import { NO_LINKED_SKILLS } from '../../../native-chat/native-chat-skill-roots'
import type {
  StructuredAgentLaunchPart,
  StructuredAgentLaunchReader,
  StructuredAgentLaunchResolver
} from './structured-launch-request'
import type {
  StructuredAgentLaunchSources,
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchPartResolver
} from './structured-launch-context'
export {
  type StructuredAgentLaunchSources,
  type StructuredAgentLaunchBasis,
  type StructuredAgentLaunchPartResolver
} from './structured-launch-context'

export type * from './structured-launch-request'

async function composedPart<L>(
  definition: StructuredAgentDefinition,
  sources: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>,
  identity: AgentSessionJournalIdentity,
  permissionMode: AgentChatPermissionChoice | undefined,
  /** The launch attempt, whose front pin is its own; absent for a read of the launch (a
   *  conversation copy): no front, and the chat's own launch's pin stays. */
  spawnToken: string | undefined,
  preferLocalToolFront: () => Promise<boolean> = async () => false
): Promise<
  StructuredAgentLaunchPart<L> & {
    cwd: string
    readOnly: ReadOnlySessionMode | null
    scratchDir?: string
  }
> {
  const read = spawnToken === undefined
  const record = admittedRecord(definition, sources.store, identity.sessionId)
  const nonOwnerPolicy = resolveLaunchConfinementPolicy(
    record.sessionId,
    sources.confinedSessionPolicy?.(record.sessionId)
  )
  const sandboxOptIn = nonOwnerPolicy
    ? (await sources.resolveSessionSandbox?.(record))?.workspaceSandboxEnabled
    : undefined
  // Null in a regular build: the model has its tools and decides, told who is asking.
  const confinedPolicy = launchToolConfinement(definition.agent, nonOwnerPolicy, sandboxOptIn)
  const launchEnv = once(() => sources.resolveAgentLaunchEnv?.(definition.agent) ?? {})
  const launchDirectory = nonOwnerPolicy
    ? once(async () => ensureConfinedSandboxCwd(nonOwnerPolicy))
    : once(() => resolveAgentSessionLaunchDirectory(sources, record))
  // The launch after one refused its daemon front gets its tools at the app's own address.
  const mayFront = canPinStructuredProviderRelayFront(record.sessionId, spawnToken)
  const pin = (front: string | null) =>
    !read && pinProviderRelayFront({ chatKey: record.sessionId, spawnToken }, front)
  const readEnvironments = () => ({
    base: once(sources.resolveBaseEnvironment),
    agent: once(() => sources.resolveAgentEnvironment(definition.agent))
  })
  let environments = readEnvironments()
  const refresh = sources.refreshAfterMissingProgram
  const readOnly: ReadOnlySessionMode | null = confinedPolicy
    ? 'reply-only'
    : (sources.readOnlySession?.(record.sessionId) ?? null)
  const toolFree = confinedPolicy !== null || toolFreeSession(readOnly)
  const prepFolder = readOnly === 'goal-prep' && !nonOwnerPolicy ? await launchDirectory() : null
  let scratchDir: string | undefined
  const basis: StructuredAgentLaunchBasis = {
    record,
    launchDirectory,
    baseEnvironment: () => environments.base(),
    launchEnv,
    environment: () => environments.agent(),
    // A read-only session gets no visuals folder, which is a place it could write.
    visuals: once(async () => {
      const visuals = readOnly ? null : await sources.prepareVisuals?.(record.sessionId)
      scratchDir = visuals?.folder
      return visuals ?? null
    }),
    // A launch asks once; the section is the first call's.
    instructions: (() => {
      let read: Promise<string | null> | null = null
      return (linkedSkills: string | null = null) =>
        (read ??= (async () => {
          const own = sources.resolveInstructions
            ? await sources.resolveInstructions(
                record,
                await launchDirectory(),
                linkedSkills,
                definition.instructionsEachStart
              )
            : linkedSkills
          return nonOwnerPolicy && !confinedPolicy
            ? [own, formatNonOwnerSessionScenario(nonOwnerPolicy)].filter(Boolean).join('\n\n')
            : own
        })())
    })(),
    // A read-only session gets none: Look around keeps every tool off.
    toolServers: once(async (relays: boolean = false) => {
      const cwd = await launchDirectory()
      const tools =
        readOnly || !sources.resolveToolServers
          ? SessionMcpTools.none
          : await sources.resolveToolServers(
              record,
              // The bot's one tool grant reaches the folder its latest launch names: always its home.
              nonOwnerPolicy ? await resolveAgentSessionLaunchDirectory(sources, record) : cwd,
              // A turn for someone else never outlives the app that holds its frozen identity.
              relays && !nonOwnerPolicy && mayFront && !(await preferLocalToolFront()),
              spawnToken
            )
      // An agent given a daemon start's tool front may only run under that start.
      pin(tools.front)
      return tools
    }),
    linkedSkills: once(async () =>
      toolFree
        ? NO_LINKED_SKILLS
        : ((await sources.resolveLinkedSkills?.(record)) ?? NO_LINKED_SKILLS)
    ),
    ownSkills: once(async () =>
      toolFree ? [] : ((await sources.resolveOwnSkills?.(record)) ?? [])
    ),
    linkedSkillsRefused: (linkedSkills) =>
      sources.reportLinkedSkills?.(record.sessionId, linkedSkills),
    commandSettings: once(() => sources.resolveCommandSettings?.() ?? {}),
    ...(refresh
      ? {
          refreshAfterMissingProgram: async (askedAt) => {
            await refresh(askedAt)
            environments = readEnvironments()
          }
        }
      : {}),
    // Ask, whatever the chat chose: the agent's part answers its asks from the read-only allow-list.
    ...(readOnly ? { permissionMode: 'ask' as const } : permissionMode ? { permissionMode } : {}),
    readOnly,
    toolFree,
    confinedPolicy,
    nonOwner: nonOwnerPolicy !== null,
    // A prep run's own worktree is the one folder it may write in.
    ...(prepFolder === null ? {} : { conversationEditFolder: () => prepFolder }),
    ...(nonOwnerPolicy && !readOnly ? sharedChatToolAccess(sources, record.sessionId) : {})
  }
  // A launch that resolves no tools leaves no earlier launch's pin behind.
  pin(null)
  await sources.prepareLaunch?.(record, await launchDirectory())
  const composed = await part(basis, identity)
  return {
    ...composed,
    scratchDir,
    readOnly,
    // Why: applied once here so no agent can opt out of stripping the launching pane's identity.
    inheritedEnvToDelete: [...STRUCTURED_CHILD_ENV_TO_DELETE, ...composed.inheritedEnvToDelete],
    cwd: await basis.launchDirectory()
  }
}

export function composeStructuredLaunch<L>(
  definition: StructuredAgentDefinition,
  sources: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchResolver<L> {
  return async ({ identity, spawnToken, permissionMode }) => {
    const record = admittedRecord(definition, sources.store, identity.sessionId)
    const resolveSandbox = once(() => sources.resolveSessionSandbox?.(record))
    const composed = await composedPart(
      definition,
      sources,
      part,
      identity,
      permissionMode,
      spawnToken
    )
    const { launch, cwd, env, inheritedEnvToDelete, cliRuntimeCommand, commandEnv, readOnly } =
      composed
    const { scratchDir } = composed
    admittedRecord(definition, sources.store, identity.sessionId)
    const sessionEnv = isConfinedTurnPolicy(sources.confinedSessionPolicy?.(record.sessionId))
      ? null
      : await sources.resolveSessionEnv?.(record)
    const policy = restrictGithubBroker(await resolveSandbox(), readOnly)
    // Only the host's prepared directory for this launch, never an environment override.
    const sandbox =
      policy &&
      scratchDir &&
      policy.actsFor === 'owner' &&
      !policy.tainted &&
      policy.profile !== 'confined-chat' &&
      policy.profile !== 'read-only' &&
      !policy.blockOwnerHostWrites
        ? { ...policy, botScratchDir: scratchDir }
        : policy
    const child = await sealStructuredSessionChildAsync({
      sandbox,
      sessionId: identity.sessionId,
      spawnToken,
      env: sessionEnv && Object.keys(sessionEnv).length > 0 ? { ...sessionEnv, ...env } : env,
      commandEnv,
      inheritedEnvToDelete,
      cliRuntimeCommand
    })
    const program = sandbox?.agentCommand ?? sandbox?.agentId ?? definition.agent
    const [roots, hostWrites] =
      sandbox && process.platform !== 'win32' && launchNeedsWorkspaceGuard(sandbox)
        ? await Promise.all([
            preparedLaunchRoots(child.env, [cliRuntimeCommand, program, 'node', 'uv']),
            prepareSandboxHostWrites({ ...sandbox, sessionId: identity.sessionId }, child.env),
            // The spawn is synchronous and accepts only a guard already checked here.
            prepareGuardForLaunch(sandbox)
          ])
        : [[], undefined]
    admittedRecord(definition, sources.store, identity.sessionId)
    return {
      ...launch,
      sandbox:
        sandbox && (roots.length || hostWrites)
          ? { ...sandbox, hostWrites, readableRoots: [...(sandbox.readableRoots ?? []), ...roots] }
          : sandbox,
      cwd,
      env: child.env,
      envToDelete: child.envToDelete,
      commandEnv: { ...commandEnv, ...child.commandEnv }
    }
  }
}

export function composeStructuredLaunchRead<L>(
  definition: StructuredAgentDefinition,
  sources: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchReader<L> {
  return async (identity) => {
    const partResult = await composedPart(definition, sources, part, identity, undefined, undefined)
    admittedRecord(definition, sources.store, identity.sessionId)
    return {
      ...partResult.launch,
      cwd: partResult.cwd,
      env: partResult.env,
      envToDelete: [...partResult.inheritedEnvToDelete]
    }
  }
}

/** The shared launch inputs of the runtime an agent's adapter is built in. */
export function structuredAgentLaunchSources(
  context: Pick<StructuredAgentAdapterContext, 'deps' | 'store' | 'environment'>
): StructuredAgentLaunchSources {
  const { deps } = context
  return {
    store: context.store,
    resolveWorkspacePath: deps.resolveWorkspacePath,
    resolveBaseEnvironment: context.environment.resolveBaseEnvironment,
    resolveAgentEnvironment: context.environment.resolveAgentEnvironment,
    refreshAfterMissingProgram: context.environment.refreshAfterMissingProgram,
    ...(deps.resolveAgentLaunchEnv ? { resolveAgentLaunchEnv: deps.resolveAgentLaunchEnv } : {}),
    ...(deps.resolveSessionEnv ? { resolveSessionEnv: deps.resolveSessionEnv } : {}),
    ...(deps.resolveAgentCommandSettings
      ? { resolveCommandSettings: deps.resolveAgentCommandSettings }
      : {}),
    resolveInstructions: deps.resolveSessionInstructions,
    ...(deps.readOnlySession ? { readOnlySession: deps.readOnlySession } : {}),
    resolveSessionSandbox: deps.resolveSessionSandbox,
    ...(deps.confinedSessionPolicy ? { confinedSessionPolicy: deps.confinedSessionPolicy } : {}),
    ...(deps.resolveSessionToolServers
      ? { resolveToolServers: deps.resolveSessionToolServers }
      : {}),
    ...(deps.prepareSessionLaunch ? { prepareLaunch: deps.prepareSessionLaunch } : {}),
    ...(deps.resolveSessionLinkedSkills
      ? { resolveLinkedSkills: deps.resolveSessionLinkedSkills }
      : {}),
    ...(deps.resolveSessionOwnSkills ? { resolveOwnSkills: deps.resolveSessionOwnSkills } : {}),
    ...(deps.reportSessionLinkedSkills
      ? { reportLinkedSkills: deps.reportSessionLinkedSkills }
      : {}),
    // Wired by the real hosts only, so a test runtime never loads the bundled skill.
    ...(deps.nativeChatVisuals
      ? {
          prepareVisuals: createNativeChatVisualsDelivery({
            stateDirectory: deps.stateDirectory,
            logger: deps.logger,
            isEnabled: deps.nativeChatVisuals.isEnabled
          })
        }
      : {})
  }
}
