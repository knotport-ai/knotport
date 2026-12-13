// Runtime-agnostic OS workspace sandbox & PATH-shim wrapper for ALL local AI agent / Bot / worker spawns.
import { runtimeLaunchPrograms } from './universal-agent-sandbox-roots'
import { homedir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { GITHUB_BROKER_GIT_PROXY_ENV } from '../../shared/security/github-broker-contract'
import { githubCredentialFiles, injectSandboxAgentCapabilities } from './github-broker-scope'
import { isSessionTainted } from './taint-policy'
import {
  getActiveAgentBrokerEndpoint,
  getActiveAgentBrokerGitProxyPort,
  getActiveOwnerControlSocketPath
} from './owner-control-socket-slot'
import {
  buildSandboxedSpawnArgs,
  serializeEffectiveEnvelope,
  type GuardSandboxPolicy,
  type GuardSandboxProfile
} from './knotport-guard-bridge'
import {
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  ensureRuntimeShimsDir,
  prependRuntimeShimsToPath
} from './runtime-shims'
import { resolveSandboxSessionScope } from './session-attachment-scope'
import { recordLaunchReadScope } from './session-read-scope'
import { allowsOwnerHostWrites, isHostConfigRuntimeRoot } from './owner-host-writable-roots'
import {
  requiresPackagedWorkspaceSandbox,
  resolveWorkspaceSandboxGuard
} from './workspace-sandbox-guard'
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
  parseSandboxEnvFlag,
  passthroughAgentSpawn,
  sandboxAgentRuntimeDirs,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
} from './universal-agent-sandbox-policy'

export {
  KNOTPORT_WORKSPACE_SANDBOX_ENV,
  type AgentSandboxLaunchOptions,
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
}

let globalWorkspaceSandboxEnabled = true

export function getGlobalWorkspaceSandboxEnabled(): boolean {
  return globalWorkspaceSandboxEnabled
}

export function setGlobalWorkspaceSandboxEnabled(enabled: boolean): void {
  globalWorkspaceSandboxEnabled = enabled
}

export function isWorkspaceSandboxEnabled(
  explicit?: boolean,
  env?: Readonly<Record<string, string | undefined>>
): boolean {
  if (requiresPackagedWorkspaceSandbox()) {
    return true
  }
  if (explicit !== undefined) {
    return explicit
  }
  return (
    parseSandboxEnvFlag(env?.[KNOTPORT_WORKSPACE_SANDBOX_ENV]) ??
    parseSandboxEnvFlag(process.env[KNOTPORT_WORKSPACE_SANDBOX_ENV]) ??
    globalWorkspaceSandboxEnabled
  )
}

/** Wraps any local AI agent / Bot / worker spawn in `knotport-guard exec` + PATH-prepended shims. */
export function wrapAgentSpawnWithWorkspaceSandbox(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  return recordLaunchReadScope(input, guardAgentSpawn(input))
}

function guardAgentSpawn(input: WrapAgentSpawnInput): WrappedAgentSpawn {
  const platform = input.platform ?? process.platform
  const required = requiresPackagedWorkspaceSandbox(platform)
  const profile: GuardSandboxProfile =
    required && input.profile === 'host-admin'
      ? 'workspace-yolo'
      : (input.profile ?? 'workspace-yolo')
  const baseEnv = definedEnvRecord(input.env)
  const homeDir = resolve(input.homeDir ?? baseEnv.HOME ?? homedir())
  const ownerControlSocketPath =
    input.ownerControlSocketPath !== undefined
      ? input.ownerControlSocketPath
      : getActiveOwnerControlSocketPath()
  const deniedReadPaths = dedupeResolvedPaths([
    ...(input.deniedReadPaths ?? []),
    ...githubCredentialFiles(process.env),
    ...githubCredentialFiles(baseEnv),
    ownerControlSocketPath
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

  const enabled = required || isWorkspaceSandboxEnabled(input.workspaceSandboxEnabled, baseEnv)
  if (!enabled || profile === 'host-admin' || (platform !== 'darwin' && platform !== 'linux')) {
    return passthroughAgentSpawn(input, baseEnv, profile, writableRoots, deniedReadPaths)
  }

  const guardBinaryPath = resolveWorkspaceSandboxGuard(platform, input.binaryPath, {
    ...process.env,
    ...baseEnv
  })
  if (!guardBinaryPath) {
    if (platform === 'linux') {
      throw new Error('The Linux workspace sandbox requires knotport-guard on the execution host')
    }
    return passthroughAgentSpawn(input, baseEnv, profile, writableRoots, deniedReadPaths)
  }

  const shimResult =
    input.enableRuntimeShims === false
      ? null
      : ensureRuntimeShimsDir({ shimDir: input.shimDir, homeDir: input.homeDir, platform })
  const scope = resolveSandboxSessionScope(input, baseEnv)
  const ownerSession = input.actsFor === 'owner' && !input.tainted && profile !== 'confined-chat'
  const ownerWrites = allowsOwnerHostWrites({ ...input, profile }) ? input.hostWrites?.owner : null
  const ownerWritableRoots = ownerWrites?.roots ?? []
  const effectiveWritableRoots = dedupeResolvedPaths([...writableRoots, ...ownerWritableRoots])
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

  const execPolicyJson = serializeEffectiveEnvelope({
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

  const agentBroker = getActiveAgentBrokerEndpoint()
  const githubOwner =
    ownerSession &&
    input.principalKind !== 'automation' &&
    !input.blockOwnerHostWrites &&
    (!input.sessionId || !isSessionTainted(input.sessionId)) &&
    !isBotGroupMemberSession(input.sessionId)
  const nativeGithubOnMacos = platform === 'darwin' && process.env.KNOTPORT_GITHUB_BROKER === '0'
  const brokeredGithub = injectSandboxAgentCapabilities(
    baseEnv,
    ownerSession ? agentBroker : null,
    input,
    {
      enabled: githubOwner && shimResult !== null && !nativeGithubOnMacos,
      writable: profile === 'workspace-yolo'
    }
  )
  delete baseEnv[GITHUB_BROKER_GIT_PROXY_ENV]
  const githubGitProxyPort = brokeredGithub ? getActiveAgentBrokerGitProxyPort() : undefined
  if (githubGitProxyPort !== undefined) {
    baseEnv[GITHUB_BROKER_GIT_PROXY_ENV] = String(githubGitProxyPort)
  }
  const envWithBasePath: Record<string, string> = {
    ...(baseEnv.PATH === undefined && process.env.PATH ? { PATH: process.env.PATH } : {}),
    ...baseEnv
  }
  const envWithShims = shimResult
    ? prependRuntimeShimsToPath(envWithBasePath, shimResult.dir, platform)
    : envWithBasePath
  const finalEnv: Record<string, string> = {
    ...envWithShims,
    ...ownerWrites?.env,
    [KNOTPORT_GUARD_BIN_ENV]: guardBinaryPath,
    [KNOTPORT_GUARD_POLICY_JSON_ENV]: execPolicyJson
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

  const sandboxPolicy: GuardSandboxPolicy = {
    profile,
    writableRoots,
    ownerWritableRoots,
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
    ownerGhConfig: githubOwner && nativeGithubOnMacos,
    confinedDir:
      profile === 'confined-chat' ? (input.conversationScopeDir ?? input.cwd ?? null) : null,
    extraDeniedSecretPaths: effectiveDeniedReadPaths,
    immutablePolicyPaths: buildImmutablePolicyPaths(
      [input.cwd, scope.botHomeDir, input.conversationScopeDir, ...writableRoots],
      [...(input.immutablePolicyPaths ?? []), ...(ownerWrites?.immutablePaths ?? [])]
    ),
    ownerControlSocket: ownerControlSocketPath ?? null,
    agentBrokerSocket: platform === 'linux' && ownerSession ? agentBroker : null,
    egressProxyPort: input.egressProxyPort ?? null,
    allowLocalhostDevPorts: input.allowLocalhostDevPorts ?? true,
    envAllowlist: buildSandboxEnvAllowlist(finalEnv, input.envAllowlist),
    ...(input.cwd ? { cwd: input.cwd } : {})
  }
  const spawn = buildSandboxedSpawnArgs(input.command, input.args, sandboxPolicy, {
    binaryPath: guardBinaryPath,
    platform
  })
  if (brokeredGithub && spawn.sandboxed && platform === 'darwin') {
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
