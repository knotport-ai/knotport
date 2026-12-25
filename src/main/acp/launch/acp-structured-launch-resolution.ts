import type { AgentSandboxLaunchOptions } from '../../security/universal-agent-sandbox'
import { resolveAcpVersionedSpec } from './acp-launch-version'
import type { McpServer } from '../generated/acp-protocol.generated'
import { botToolsOffInstruction } from '../../bots/bot-launch-tools'
import { withSessionMcpToolsEnv } from '../../mcp-servers/session-mcp-tools'
import { deliverHostMcpServersBesideConfig } from '../../mcp-servers/session-host-mcp-delivery'
import { acpLaunchServers } from '../../bots/bot-tools-acp'
import { acpSpecRelays } from '../process/acp-relay-work-markers'
import { acpSpecUsesRelay } from '../shared-server/acp-shared-server-start'
export { acpSpecUsesRelay }
import { overlayLaunchEnvironment } from '../../../shared/shell/launch/environment-overlay'
import type { StructuredAgentCommand } from '../../native-chat/agent-launch/structured-agent-command-resolution'
// Launch from durable record values for the working directory, pinned account and resume session.

import type { AntigravityChatAuthConfig } from '../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import { agentSessionProviderHandleChainHead } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { resolveCliCommand } from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import type { AgentCliVersionReader } from '../../agent-launch/preflight/agent-cli-version-probe'
import type { StructuredAgentLaunchPartResolver } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV,
  NATIVE_CHAT_SCRATCH_DIR_ENV,
  withNativeChatVisualsEnv
} from '../../native-chat/conversation-files/native-chat-visuals-delivery'
import type { AcpKeptLaunch, AcpLaunchSpec, AcpPreparedAccount } from './acp-launch-contract'
import { homeBeforeFirstTurn } from './acp-launch-home-before-first-turn'
import type { SavedProviderTurnReads } from '../../native-chat/agent-session-journal/journal-provider-turn-saved'
import { resolveAcpLaunchResume } from '../session/start/acp-session-reopen-failure'
import {
  childEnvironmentView,
  loadAcpSkillRoots,
  type AcpLaunchVisualsDeps
} from './acp-structured-launch-skill-roots'
import { linkedSkillsSection } from '../../native-chat/native-chat-skill-roots'
import { noteManagedServerUse } from '../../node-runtime/managed-runtime-release'
import {
  acpInstructionsLaunchFields,
  acpInstructionsWithVisuals,
  visualsByInstructions,
  type AcpInstructionsLaunchFields
} from './acp-visuals-instructions'
import { withAcpToolFreeFolder } from '../session/acp-tool-free-run'
import { withoutCallerIdentity } from '../../runtime/agent-session/environment/structured-session-child-env'
import type { AcpReadOnlyMode } from '../session/acp-read-only-run'
import type { ResolvedTurnToolPolicy } from '../../bots/shared-groups/non-owner-tool-policy'
import { finalizeAcpLaunchConfinement } from './acp-confinement'

/** The environment a launch's process gets; see `AcpLaunchSpec.sharedToolProcess`. */
export function acpProcessEnvironment(
  launch: Pick<AcpStructuredLaunch, 'spec' | 'env' | 'envToDelete' | 'confinedPolicy'>
): { env: Record<string, string>; envToDelete: string[] } {
  return launch.spec.sharedServer || launch.spec.sharedToolProcess || launch.confinedPolicy
    ? withoutCallerIdentity(launch.env, launch.envToDelete)
    : { env: launch.env, envToDelete: launch.envToDelete }
}

export type AcpStructuredLaunch = { sandbox?: AgentSandboxLaunchOptions } & StructuredAgentCommand &
  AcpInstructionsLaunchFields & {
    spec: AcpLaunchSpec
    antigravityChatAuth?: AntigravityChatAuthConfig
    args: string[]
    cwd: string
    /** Sealed for spawns; recovery reads use the unsealed agent environment. */
    env: Record<string, string>
    envToDelete: string[]
    fullAccess: boolean
    /** A tool-free run (`StructuredAgentLaunchBasis.toolFree`) and the empty folder it starts in. */
    toolFree?: { cwd: string }
    /** A bot's look or prep run: the host answers its requests, since nobody is watching. */
    readOnly?: AcpReadOnlyMode
    /** Non-null when this ACP session runs under hard non-owner/UCP confinement. */
    confinedPolicy?: ResolvedTurnToolPolicy
    /** The bot's own tools and `spec.ownMcpServers`, opened with each session; absent: none. */
    mcpServers?: McpServer[]
    /** Whether this launch runs in a bot home (tracks Antigravity MCP scope even when empty). */
    botScopedMcp?: true
    /** Carries grants that end with this app (a bot's tool-relay token), so it can't outlive it. */
    appBoundGrants?: true
    /** `mcpServerSetKey` of the servers Knotport delivered, not the agent's own (its config's). */
    toolsKey?: string
    /** The saved model the launch line carries. */
    launchModel?: string
    /** See `AcpLaunchInvocation.kept`; `only` also when the login couldn't be prepared for it. */
    kept?: AcpKeptLaunch
    /** Set by the account's preparation (`prepareAcpLaunch`). */
    preparedAccount?: AcpPreparedAccount
    /** The launched program's version, when its check or managed release names it. */
    version?: string
    /** The home this launch runs on (moved home before first turn, else the record's home). */
    accountHome?: AgentSessionAccountHome
    /** The home this launch moved the chat to, which the chat keeps from now on. */
    launchedAccountHome?: AgentSessionAccountHome
    resume: {
      sessionId: string
      key: string
      cursor?: string
      /** True when the chat journal durably recorded this provider session as poisoned. */
      poisoned?: boolean
      /** A chat-created session with no exchanged turn may never have been saved. */
      mayBeUnsaved: () => Promise<boolean>
      /** The writer decides which lost conversations still need warning rows. */
      lossKeys: readonly { key: string; reason: string }[]
    } | null
  }

export type AcpStructuredLaunchPartDeps = {
  savedSession: SavedProviderTurnReads
  resolveCommand?: typeof resolveCliCommand
  resolveLaunchArgs?: () => Promise<string[]> | string[]
  homePath?: string
  inheritedEnv?: NodeJS.ProcessEnv
  probeVersion?: AgentCliVersionReader
  dataDirectory: string
} & Pick<AcpLaunchVisualsDeps, 'logger'>

export {
  resolveAcpLaunchInvocation,
  type AcpLaunchInvocation,
  type AcpLaunchInvocationDeps,
  type AcpLaunchSettings
} from './acp-launch-invocation'
import { resolveAcpLaunchInvocation, resolveAcpLaunchUserOverrides } from './acp-launch-invocation'

export function acpStructuredLaunchPart(
  agentSpec: AcpLaunchSpec,
  deps: AcpStructuredLaunchPartDeps
): StructuredAgentLaunchPartResolver<AcpStructuredLaunch> {
  return withAcpToolFreeFolder(deps, async (basis, identity) => {
    const { record } = basis
    const movedHome = await homeBeforeFirstTurn(agentSpec, record, basis, deps.dataDirectory)
    const accountHome = movedHome ?? record.accountHome
    const invocation = await resolveAcpLaunchInvocation(agentSpec, accountHome, {
      chat: identity.sessionId,
      resolveEnvironment: basis.baseEnvironment,
      resolveLaunchEnv: () => basis.launchEnv(),
      resolveCommandSettings: basis.commandSettings,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: basis.launchDirectory,
      ...(deps.resolveCommand ? { resolveCommand: deps.resolveCommand } : {}),
      ...(deps.homePath ? { homePath: deps.homePath } : {}),
      ...(deps.inheritedEnv ? { inheritedEnv: deps.inheritedEnv } : {}),
      dataDirectory: deps.dataDirectory
    })
    const {
      env,
      envToDelete,
      command,
      prefixArgs,
      configuredProgram,
      spec,
      antigravityChatAuth,
      version
    } = invocation
    noteManagedServerUse(spec.agent, spec.managedRuntime, version)
    const cwd = await basis.launchDirectory()
    const visuals = spec.skillRoots || visualsByInstructions(spec) ? await basis.visuals() : null
    const linked = await basis.linkedSkills()
    // Only a folder with skills: these agents read it once, so a later link reaches them as a list.
    const linkedRoot = linked.projects.length > 0 ? linked.root : null
    const roots = [...(visuals ? [visuals.skill] : []), ...(linkedRoot ? [linkedRoot] : [])]
    // PATH may have changed since chat creation; a kept-only reattach never runs the program.
    const versioned = await resolveAcpVersionedSpec(
      invocation,
      basis,
      { cwd, chat: identity.sessionId, wantVersion: roots.length > 0 },
      deps.probeVersion
    )
    const { probedVersion, launchedVersion, spec: versionedSpec } = versioned
    const confinedPolicy = basis.confinedPolicy ?? null
    const { userArgs, kept, fullAccess } = await resolveAcpLaunchUserOverrides(
      invocation,
      basis,
      deps.resolveLaunchArgs,
      cwd
    )
    const inherited = deps.inheritedEnv ?? process.env
    const skill = await loadAcpSkillRoots(spec, deps, {
      sessionId: identity.sessionId,
      roots,
      visualsRoot: visuals?.skill ?? null,
      version: probedVersion,
      env,
      envToDelete,
      inherited
    })
    const loaded = skill?.loaded ?? []
    const skillLoaded = visuals && loaded.includes(visuals.skill) ? visuals : null
    const afterSkill = overlayLaunchEnvironment({ env, envToDelete }, process.platform, skill?.env)
    // The agent's own servers, which a same-named server from the host's list leaves running. Like
    // its other tools, a read-only session gets none.
    const ownServers = basis.readOnly
      ? []
      : ((await spec.ownMcpServers?.({
          cwd,
          env: childEnvironmentView(env, inherited, envToDelete),
          version: launchedVersion
        })) ?? [])
    // An agent that ignores a session's servers gets none of the host list's; a bot's own are noted off.
    const also = ownServers.map((one) => one.name)
    // Pooled servers do not consume daemon tool-front pins; keep daemon fronts on per-chat relays only.
    const named = { env, cwd, also, hostOff: !!spec.botToolsOff, relays: acpSpecRelays(spec) }
    const tools = await deliverHostMcpServersBesideConfig(basis, spec.agent, named)
    // Why a bot's tools are off for this agent; its chat starts without them and is told so.
    const toolsOff = tools.servers.length > 0 ? spec.botToolsOff : undefined
    const unloaded = linkedRoot && loaded.includes(linkedRoot) ? [] : linked.projects
    const own = await basis.instructions(linkedSkillsSection(linked.projects, unloaded))
    const delivered = await acpInstructionsWithVisuals(
      spec,
      deps,
      {
        sessionId: identity.sessionId,
        text: toolsOff ? [own, botToolsOffInstruction(toolsOff)].filter(Boolean).join('\n\n') : own,
        env: childEnvironmentView(afterSkill.env, inherited, afterSkill.envToDelete),
        cwd,
        version: probedVersion
      },
      visuals && !skillLoaded ? visuals : null
    )
    const instructions = delivered.launch
    const visualsLoaded = skillLoaded ?? (delivered.visuals ? visuals : null)
    const launched = overlayLaunchEnvironment(afterSkill, process.platform, instructions?.env)
    // The host list's never shares a name with the agent's own (above).
    // A loader that needs the agent's version reads nothing without it (a kept agent's launch).
    const ownRead = !spec.ownMcpServers || (launchedVersion ?? null) !== null
    const { mcpServers, toolsKey } = await acpLaunchServers(tools, ownServers, toolsOff, ownRead, {
      agent: spec.agent,
      dataDirectory: deps.dataDirectory,
      absoluteCommandsIn: spec.absoluteMcpCommands
        ? { env: childEnvironmentView(launched.env, inherited, launched.envToDelete), cwd }
        : undefined
    })
    const head = agentSessionProviderHandleChainHead(record.providerHandleChain)
    // A load restores the conversation's own model, and a stale role there would stop the agent
    // before it opens; resumed chats apply their model through the session instead.
    const model = spec.launchesWithModel && !head ? record.options?.model : undefined
    const rawArgs = [
      ...spec.args({
        fullAccess,
        pluginDirs: confinedPolicy ? [] : (skill?.pluginDirs ?? []),
        model,
        ...(confinedPolicy ? { confined: true } : {})
      }),
      ...(confinedPolicy ? [] : [...userArgs, ...(skill?.args ?? [])]),
      ...(instructions?.args ?? [])
    ]
    const finalized = finalizeAcpLaunchConfinement({
      confinedPolicy,
      nonOwner: basis.nonOwner === true,
      spec: versionedSpec,
      rawArgs,
      env: withNativeChatVisualsEnv(withSessionMcpToolsEnv(launched.env, tools), visualsLoaded),
      envToDelete: [
        ...launched.envToDelete,
        ...(visualsLoaded ? [] : [NATIVE_CHAT_SCRATCH_DIR_ENV]),
        LEGACY_NATIVE_CHAT_VISUALS_DIR_ENV
      ]
    })
    return {
      launch: {
        spec: finalized.spec,
        ...(antigravityChatAuth ? { antigravityChatAuth } : {}),
        command,
        prefixArgs,
        ...(configuredProgram ? { configuredProgram } : {}),
        args: [...prefixArgs, ...finalized.args],
        fullAccess,
        ...(confinedPolicy
          ? { confinedPolicy, mcpServers: [] }
          : mcpServers.length > 0
            ? { mcpServers }
            : {}),
        ...(basis.readOnly && basis.readOnly !== 'reply-only' && !confinedPolicy
          ? { readOnly: basis.readOnly }
          : {}),
        ...acpInstructionsLaunchFields(instructions),
        ...(tools.botId || basis.readOnly ? { botScopedMcp: true as const } : {}),
        ...(toolsKey ? { toolsKey } : {}),
        ...(tools.appBound ? { appBoundGrants: true as const } : {}),
        ...(model ? { launchModel: model } : {}),
        ...(launchedVersion ? { version: launchedVersion } : {}),
        accountHome,
        ...(movedHome ? { launchedAccountHome: movedHome } : {}),
        ...(kept ? { kept } : {}),
        resume: await resolveAcpLaunchResume({
          agent: spec.agent,
          sessionId: identity.sessionId,
          dialect: spec.dialect,
          providerHandleChain: record.providerHandleChain,
          savedSession: deps.savedSession
        })
      },
      env: finalized.env,
      inheritedEnvToDelete: finalized.envToDelete
    }
  })
}

export function sharedLaunchAccountKey(launch: AcpStructuredLaunch): string | undefined {
  const { launchAccount: account } = launch.spec
  const prepared = launch.preparedAccount
  const foreign = prepared !== undefined && 'foreign' in prepared
  const login = prepared && !('foreign' in prepared) ? prepared : undefined
  return account?.usedBy?.(launch) === false || foreign
    ? undefined
    : (login?.key ?? account?.current() ?? undefined)
}
