import * as Owner from './ordinary-owner-execution'
import * as Capability from '../../shared/security/agent-capability-env'
import { localOwnerQueueDeniedPath } from './local-owner-queue-facts'
import { activateNativeProjectGithub } from './github-project-provider'
import { runtimeLaunchPrograms } from './universal-agent-sandbox-roots'
import { homedir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { githubCredentialFiles } from './github-broker-scope'
import { configureWorkspaceGithubBroker } from './workspace-github-broker-launch'
import * as Control from './owner-control-socket-slot'
import * as Guard from './knotport-guard-bridge'
import * as Shims from './runtime-shims'
import { resolveSandboxSessionScope } from './session-attachment-scope'
import { recordLaunchReadScope } from './session-read-scope'
import { allowsOwnerHostWrites, isHostConfigRuntimeRoot } from './owner-host-writable-roots'
import * as WorkspaceGuard from './workspace-sandbox-guard'
import {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  buildImmutablePolicyPaths,
  buildSandboxEnvAllowlist,
  cliAndAgentReadableRoots,
  dedupeResolvedPaths,
  defaultAgentReadableRuntimeDirs,
  definedEnvRecord,
  isAlreadyWrappedByGuard,
  isImmutablePolicyPath,
  isSensitiveSecretPath,
  passthroughAgentSpawn,
  sandboxAgentRuntimeDirs,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
} from './universal-agent-sandbox-policy'
import { isWorkspaceSandboxEnabled, spawnOrdinaryOwner } from './ordinary-owner-spawn'
export {
  getGlobalWorkspaceSandboxEnabled,
  setGlobalWorkspaceSandboxEnabled,
  isWorkspaceSandboxEnabled,
  ORDINARY_OWNER_ENV_TO_DELETE
} from './ordinary-owner-spawn'

export {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
}

/** Wraps any local AI agent / Bot / worker spawn in `knotport-guard exec` + PATH-prepended shims. */
export function wrapAgentSpawnWithWorkspaceSandbox(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  return recordLaunchReadScope(input, guardAgentSpawn(input))
}

function guardAgentSpawn(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  const platform = input.platform ?? process.platform
  if (input.githubProjectUnattended && platform !== 'darwin' && platform !== 'linux') {
    throw new Error('Scheduled project chats require a supported local workspace guard')
  }
  const required =
    WorkspaceGuard.requiresPackagedWorkspaceSandbox(platform) ||
    input.githubProjectUnattended === true
  const profile: Guard.GuardSandboxProfile =
    required && input.profile === 'host-admin'
      ? 'workspace-yolo'
      : (input.profile ?? 'workspace-yolo')
  const baseEnv = definedEnvRecord(input.env)
  const ordinaryWorker = Owner.mayUseOrdinaryWorkerLaunch(input, platform, input.cwd)
  if (input.nativeWorkerTerminal && !ordinaryWorker) {
    throw new Error('The worker’s native execution authority changed before launch')
  }
  const inspection = input.ordinaryOwnerInspection
  const ordinaryInspection =
    inspection && Owner.mayUseOrdinaryOwnerInspection(input, platform, input.cwd)
  const ordinaryChat = Owner.mayUseOrdinaryOwnerLaunch(input, platform)
  if (inspection && !ordinaryInspection) {
    throw new Error('The foreground inspection authority is no longer current')
  }
  if (ordinaryWorker || ordinaryInspection || ordinaryChat) {
    if (ordinaryInspection) {
      delete baseEnv[Capability.AGENT_CAPABILITY_TOKEN_ENV]
      delete baseEnv[Capability.AGENT_RPC_ENDPOINT_ENV]
    }
    const spawn = spawnOrdinaryOwner(input, baseEnv)
    if (ordinaryChat && input.ordinaryOwnerLaunch) {
      const { sessionId, spawnToken } = input.ordinaryOwnerLaunch
      activateNativeProjectGithub(sessionId, spawnToken)
    }
    if (ordinaryInspection) {
      Owner.consumeOrdinaryOwnerInspection(inspection)
    }
    if (ordinaryWorker) {
      Owner.consumeOrdinaryWorkerLaunch(input.sessionId)
    }
    return spawn
  }
  const homeDir = resolve(input.homeDir ?? baseEnv.HOME ?? homedir())
  const ownerControlSocketPath =
    input.ownerControlSocketPath !== undefined
      ? input.ownerControlSocketPath
      : Control.getActiveOwnerControlSocketPath()
  const deniedReadPaths = dedupeResolvedPaths([
    ...(input.deniedReadPaths ?? []),
    ...githubCredentialFiles(process.env),
    ...githubCredentialFiles(baseEnv),
    ownerControlSocketPath,
    localOwnerQueueDeniedPath()
  ])
  const agent = input.agentId ?? basename(input.agentCommand ?? input.command)
  if (platform === 'darwin' && !baseEnv.USER) {
    baseEnv.USER = userInfo().username
  }
  const agentRuntimeDirs = sandboxAgentRuntimeDirs(agent, homeDir, baseEnv, platform)
  const writableRuntimeDirs = agentRuntimeDirs.filter(
    (dir) => !isHostConfigRuntimeRoot(dir, homeDir, input.hostWrites)
  )
  const writableRoots =
    profile === 'confined-chat'
      ? []
      : dedupeResolvedPaths([
          input.cwd,
          input.conversationScopeDir,
          input.botScratchDir,
          ...(input.writableRoots ?? []),
          ...(profile === 'workspace-yolo' ? writableRuntimeDirs : [])
        ]).filter(
          (entry) => !isImmutablePolicyPath(entry) && !isSensitiveSecretPath(entry, homeDir)
        )

  const enabled =
    required ||
    input.githubWorkerDispatch ||
    isWorkspaceSandboxEnabled(input.workspaceSandboxEnabled, baseEnv)
  if (!enabled || profile === 'host-admin' || (platform !== 'darwin' && platform !== 'linux')) {
    return passthroughAgentSpawn(input, baseEnv, profile, writableRoots, deniedReadPaths)
  }

  const guardBinaryPath = WorkspaceGuard.resolveWorkspaceSandboxGuard(platform, input.binaryPath, {
    ...process.env,
    ...baseEnv
  })
  if (!guardBinaryPath) {
    if (platform === 'linux') {
      throw new Error('The Linux workspace sandbox requires knotport-guard on the execution host')
    }
    if (input.githubWorkerDispatch) {
      throw new Error('Orchestration workers require knotport-guard on this host')
    }
    if (input.githubProjectUnattended) {
      throw new Error('Scheduled project chats require knotport-guard on this host')
    }
    return passthroughAgentSpawn(input, baseEnv, profile, writableRoots, deniedReadPaths)
  }

  const shimResult =
    input.enableRuntimeShims === false && !input.githubProjectUnattended
      ? null
      : Shims.ensureRuntimeShimsDir({ shimDir: input.shimDir, homeDir: input.homeDir, platform })
  const scope = resolveSandboxSessionScope(input, baseEnv)
  const ownerSession = input.actsFor === 'owner' && !input.tainted && profile !== 'confined-chat'
  const ownerWrites = allowsOwnerHostWrites({ ...input, profile }) ? input.hostWrites?.owner : null
  const ownerWritableRoots = ownerWrites?.roots ?? []
  const effectiveWritableRoots = dedupeResolvedPaths([
    ...writableRoots,
    ...ownerWritableRoots,
    ownerWrites?.freshNpmPrefix
  ])
  const effectiveDeniedReadPaths = deniedReadPaths.concat(ownerWrites?.extraDeniedPaths ?? [])
  const readableRoots = dedupeResolvedPaths([
    scope.sessionAttachmentScopeDir,
    ...(platform === 'linux' && profile === 'confined-chat'
      ? []
      : [
          ...(input.readableRoots ?? []),
          ...agentRuntimeDirs,
          ...defaultAgentReadableRuntimeDirs(agent, homeDir),
          ...cliAndAgentReadableRoots(baseEnv, guardBinaryPath),
          shimResult?.dir,
          guardBinaryPath,
          ...(platform === 'darwin' ? ['/private/var/db/timezone'] : []),
          ...(platform === 'darwin' && ownerSession
            ? [join(homeDir, 'Library', 'Keychains', 'login.keychain-db')]
            : []),
          ...(agent === 'claude' && !baseEnv.CLAUDE_CONFIG_DIR
            ? [join(homeDir, '.claude.json')]
            : [])
        ])
  ]).filter((entry) => !isSensitiveSecretPath(entry, homeDir))

  const execPolicyJson = Guard.serializeEffectiveEnvelope({
    profile,
    principalKind: input.principalKind ?? (input.botId ? 'bot' : 'worker'),
    ...(input.botId ? { botId: input.botId } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.actsFor ? { actsFor: input.actsFor } : {}),
    tainted: input.tainted === true,
    writableRoots:
      profile === 'confined-chat'
        ? dedupeResolvedPaths([input.conversationScopeDir, input.cwd])
        : effectiveWritableRoots,
    readableRoots
  })

  const agentBroker = Control.getActiveAgentBrokerEndpoint()
  const { brokeredGithub, botIssueScope, ownerGhConfig } = configureWorkspaceGithubBroker(
    input,
    baseEnv,
    { agentBroker, ownerSession, platform, profile, shimsEnabled: shimResult !== null }
  )
  const envWithBasePath: Record<string, string> = {
    ...(baseEnv.PATH === undefined && process.env.PATH ? { PATH: process.env.PATH } : {}),
    ...baseEnv
  }
  const envWithShims = shimResult
    ? Shims.prependRuntimeShimsToPath(envWithBasePath, shimResult.dir, platform)
    : envWithBasePath
  const finalEnv: Record<string, string> = {
    ...envWithShims,
    ...ownerWrites?.env,
    [Shims.KNOTPORT_GUARD_BIN_ENV]: guardBinaryPath,
    [Shims.KNOTPORT_GUARD_POLICY_JSON_ENV]: execPolicyJson
  }

  if (
    (!required || input.command === guardBinaryPath) &&
    isAlreadyWrappedByGuard(input.command, input.args, guardBinaryPath)
  ) {
    return {
      sandboxed: true,
      shimsEnabled: shimResult !== null,
      shimDir: shimResult?.dir ?? null,
      command: input.command,
      args: [...input.args],
      env: finalEnv,
      profile,
      guardBinaryPath,
      sandboxPolicyJson: null,
      execPolicyJson,
      writableRoots: effectiveWritableRoots,
      readableRoots,
      deniedReadPaths: effectiveDeniedReadPaths
    }
  }

  const sandboxPolicy: Guard.GuardSandboxPolicy = {
    profile,
    writableRoots,
    ownerWritableRoots,
    ownerFreshNpmPrefix: ownerWrites?.freshNpmPrefix,
    readableRoots,
    launchPrograms: runtimeLaunchPrograms(
      input,
      baseEnv,
      guardBinaryPath,
      ownerWrites ? ['npm'] : []
    ),
    homeDir,
    botHomeDir: scope.botHomeDir,
    botHomes: input.botHomes,
    readSiblingBots: ownerSession,
    ownerGhConfig,
    confinedDir:
      profile === 'confined-chat' ? (input.conversationScopeDir ?? input.cwd ?? null) : null,
    extraDeniedSecretPaths: effectiveDeniedReadPaths,
    immutablePolicyPaths: buildImmutablePolicyPaths(
      [input.cwd, scope.botHomeDir, input.conversationScopeDir, ...writableRoots],
      [...(input.immutablePolicyPaths ?? []), ...(ownerWrites?.immutablePaths ?? [])]
    ),
    ownerControlSocket: ownerControlSocketPath ?? null,
    agentBrokerSocket:
      (platform === 'linux' && ownerSession) || (platform === 'darwin' && brokeredGithub)
        ? agentBroker
        : null,
    egressProxyPort: input.egressProxyPort ?? null,
    allowLocalhostDevPorts: input.allowLocalhostDevPorts ?? true,
    envAllowlist: buildSandboxEnvAllowlist(finalEnv, input.envAllowlist),
    ...(input.cwd ? { cwd: input.cwd } : {})
  }
  const spawn = Guard.buildSandboxedSpawnArgs(input.command, input.args, sandboxPolicy, {
    binaryPath: guardBinaryPath,
    platform
  })
  if (brokeredGithub && !botIssueScope && spawn.sandboxed && platform === 'darwin') {
    setImmediate(() => {
      void import('./github-broker-prewarm.js')
        .then(({ prewarmGithubBroker }) =>
          prewarmGithubBroker({ binaryPath: guardBinaryPath, policy: sandboxPolicy, env: finalEnv })
        )
        .catch(() => {})
    }).unref()
  }
  return {
    sandboxed: spawn.sandboxed,
    shimsEnabled: shimResult !== null,
    shimDir: shimResult?.dir ?? null,
    command: spawn.program,
    args: spawn.args,
    env: finalEnv,
    profile,
    guardBinaryPath,
    sandboxPolicyJson: spawn.policyJson,
    execPolicyJson,
    writableRoots: effectiveWritableRoots,
    readableRoots,
    deniedReadPaths: effectiveDeniedReadPaths
  }
}
