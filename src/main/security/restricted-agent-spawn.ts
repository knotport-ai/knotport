import { runtimeLaunchPrograms } from './universal-agent-sandbox-roots'
import { homedir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { githubCredentialFiles } from './github-broker-scope'
import { configureWorkspaceGithubBroker } from './workspace-github-broker-launch'
import * as Control from './owner-control-socket-slot'
import * as Guard from './knotport-guard-bridge'
import * as Shims from './runtime-shims'
import { resolveSandboxSessionScope } from './session-attachment-scope'
import { allowsOwnerHostWrites, isHostConfigRuntimeRoot } from './owner-host-writable-roots'
import * as WorkspaceGuard from './workspace-sandbox-guard'
import {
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
  type WrapAgentSpawnInput,
  type WrappedAgentSpawn
} from './universal-agent-sandbox-policy'
import { isWorkspaceSandboxEnabled } from './restricted-workspace-policy'

const CONFINED_CLAUDE_MODEL_HOSTS = ['api.anthropic.com']

/** Keeps a confined CLI's scratch files in its own folder: the shared temp folders hold other chats' output. */
function confinedTempEnv(confinedDir: string): Record<string, string> {
  const dir = join(confinedDir, '.tmp')
  return { TMPDIR: dir, CLAUDE_CODE_TMPDIR: dir }
}

export function restrictedAgentSpawn(
  input: WrapAgentSpawnInput,
  platform: NodeJS.Platform
): WrappedAgentSpawn {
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
  const homeDir = resolve(input.homeDir ?? baseEnv.HOME ?? homedir())
  const ownerControlSocketPath =
    input.ownerControlSocketPath !== undefined
      ? input.ownerControlSocketPath
      : Control.getActiveOwnerControlSocketPath()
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

  const enabled =
    required ||
    input.githubWorkerDispatch ||
    isWorkspaceSandboxEnabled(input.workspaceSandboxEnabled, baseEnv)
  if (!enabled || profile === 'host-admin' || (platform !== 'darwin' && platform !== 'linux')) {
    return passthroughAgentSpawn(input, baseEnv, profile, writableRoots, deniedReadPaths)
  }

  const guardBinaryPath = WorkspaceGuard.resolveWorkspaceSandboxGuard(platform, input.binaryPath)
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
      : { dir: Shims.resolveRuntimeShimsDir({ shimDir: input.shimDir, homeDir: input.homeDir }) }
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
  const confinedDir =
    profile === 'confined-chat' ? (input.conversationScopeDir ?? input.cwd ?? null) : null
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
    ...(confinedDir && platform === 'darwin' ? confinedTempEnv(confinedDir) : {}),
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
    confinedDir,
    ...(confinedDir && platform === 'darwin' && agent === 'claude'
      ? { modelHosts: CONFINED_CLAUDE_MODEL_HOSTS }
      : {}),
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
  const spawn = Guard.buildPreparedSandboxArgs(input.command, input.args, sandboxPolicy, {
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
