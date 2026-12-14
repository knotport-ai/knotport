import type { NativeWorkerTerminalMode } from './ordinary-worker-terminal-permissions'
// Pure profile and env-allowlist policy builders for universal agent workspace sandboxing.
import { basename, isAbsolute, join } from 'node:path'
import type { GuardSandboxProfile } from './knotport-guard-bridge'
import type { PreparedSandboxHostWrites } from './owner-host-writable-roots'
import type { GitHubBrokerScope } from './github-broker-scope'
import {
  buildImmutablePolicyPaths,
  cliAndAgentReadableRoots,
  dedupeResolvedPaths,
  defaultAgentReadableRuntimeDirs,
  defaultAgentRuntimeDirs,
  isImmutablePolicyPath,
  isSensitiveSecretPath
} from './universal-agent-sandbox-roots'

export {
  buildImmutablePolicyPaths,
  cliAndAgentReadableRoots,
  dedupeResolvedPaths,
  defaultAgentReadableRuntimeDirs,
  defaultAgentRuntimeDirs,
  isImmutablePolicyPath,
  isSensitiveSecretPath
}
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import {
  SAFE_INHERITED_ENV_ALLOWLIST,
  isSensitiveInheritedEnvVar
} from '../../shared/native-chat/settings/native-chat-shell-environment'
import {
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV
} from './runtime-shims'

export const KNOTPORT_WORKSPACE_SANDBOX_ENV = 'KNOTPORT_WORKSPACE_SANDBOX'

import type { GithubWorkerAuthority } from './github-worker-grant'

import type { OrdinaryOwnerInspection, OrdinaryOwnerLaunch } from './ordinary-owner-execution'

export type AgentSandboxLaunchOptions = {
  ordinaryOwnerLaunch?: OrdinaryOwnerLaunch
  ordinaryOwnerInspection?: OrdinaryOwnerInspection
  ordinaryWorkerRequested?: true
  nativeWorkerTerminal?: {
    mode: NativeWorkerTerminalMode
    cwd: string
  }
  profile?: GuardSandboxProfile
  agentCommand?: string
  stdioCommands?: readonly string[]
  agentId?: string
  workspaceSandboxEnabled?: boolean
  botId?: string | null
  botHomes?: readonly string[]
  botHomeDir?: string | null
  botScratchDir?: string | null
  conversationScopeDir?: string | null
  writableRoots?: readonly string[]
  readableRoots?: readonly string[]
  deniedReadPaths?: readonly string[]
  immutablePolicyPaths?: readonly string[]
  ownerControlSocketPath?: string | null
  githubBrokerScope?: GitHubBrokerScope
  githubBrokerReadOnly?: boolean
  githubWorkerDispatch?: true
  githubProjectUnattended?: true
  githubWorkerAuthority?: GithubWorkerAuthority
  egressProxyPort?: number | null
  allowLocalhostDevPorts?: boolean
  homeDir?: string
  tainted?: boolean
  blockOwnerHostWrites?: boolean
  hostWrites?: PreparedSandboxHostWrites
  principalKind?: 'bot' | 'worker' | 'automation' | 'owner'
  sessionId?: string
  actsFor?: 'owner' | 'non_owner'
  envAllowlist?: readonly string[]
  binaryPath?: string | null
  shimDir?: string | null
  enableRuntimeShims?: boolean
}

export type WrapAgentSpawnInput = AgentSandboxLaunchOptions & {
  command: string
  args: readonly string[]
  cwd?: string
  env?: Readonly<Record<string, string | undefined>>
  platform?: NodeJS.Platform
}

export type WrappedAgentSpawn = {
  sandboxed: boolean
  /** Host decision at the actual spawn boundary, independent of PATH setup. */
  nativeOwnerExecution?: true
  shimsEnabled: boolean
  shimDir: string | null
  command: string
  args: string[]
  env: Record<string, string>
  profile: GuardSandboxProfile
  guardBinaryPath: string | null
  sandboxPolicyJson: string | null
  execPolicyJson: string | null
  writableRoots: string[]
  readableRoots: string[]
  deniedReadPaths: string[]
}

const GUARD_DENIED_ENV_PREFIXES = [
  'AWS_',
  'OPENAI_',
  'ANTHROPIC_',
  'GOOGLE_API_',
  'GEMINI_API_',
  'GITHUB_',
  'GH_',
  'SSH_',
  'NPM_TOKEN',
  'KNOTPORT_SECRET',
  'KNOTPORT_ROOT_KEY'
] as const

export const AGENT_RUNTIME_DIR_ENV_KEYS = [
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'GROK_HOME',
  'PI_CODING_AGENT_DIR',
  'GEMINI_HOME',
  'ANTIGRAVITY_APP_DATA_DIR',
  'HERMES_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME'
] as const

const XDG_PROVIDER_DIRS: Readonly<Record<string, string>> = {
  opencode: 'opencode',
  opencode2: 'opencode',
  devin: 'devin',
  kilo: 'kilo',
  mimo: 'mimocode',
  'mimo-code': 'mimocode',
  omp: 'omp',
  copilot: 'github-copilot'
}

export function sandboxAgentRuntimeDirs(
  agent: string,
  homeDir: string,
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform
): string[] {
  const xdgProviderDir = XDG_PROVIDER_DIRS[agent.toLowerCase()]
  const configured = AGENT_RUNTIME_DIR_ENV_KEYS.map((key) => {
    const dir = env[key]?.trim()
    if (platform === 'linux' && key.startsWith('XDG_')) {
      return dir && isAbsolute(dir) && xdgProviderDir ? join(dir, xdgProviderDir) : undefined
    }
    return dir
  })
  return dedupeResolvedPaths([
    ...configured,
    ...defaultAgentRuntimeDirs(agent, homeDir, env)
  ]).filter((dir) => !isSensitiveSecretPath(dir, homeDir) && !isImmutablePolicyPath(dir))
}

const ALWAYS_ALLOWLISTED_AGENT_ENV_KEYS: readonly string[] = [
  ...SAFE_INHERITED_ENV_ALLOWLIST,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV,
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV,
  'KNOTPORT_AGENT_SESSION_ID',
  'KNOTPORT_AGENT_SESSION_SPAWN_TOKEN',
  'KNOTPORT_AGENT_SESSION_TOOL_TOKEN',
  'KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER',
  'KNOTPORT_STRUCTURED_SESSION',
  'KNOTPORT_TERMINAL_HANDLE',
  'KNOTPORT_BOT_TOOLS_TOKEN',
  'KNOTPORT_BOT_TOOLS_PORT',
  'KNOTPORT_MCP_TOKEN',
  'KNOTPORT_RUNTIME_SOURCE_ID',
  'KNOTPORT_RUNTIME_SOURCE_INCARNATION',
  'KNOTPORT_RUNTIME_SOURCE_PROFILE_PATH',
  'ANTIGRAVITY_CONVERSATION_ID',
  'ANTIGRAVITY_APP_DATA_DIR',
  'GEMINI_HOME',
  'HERMES_HOME',
  'HERMES_SESSION_ID',
  'HERMES_SESSION_CHAT_ID'
]

export function parseSandboxEnvFlag(value: string | undefined): boolean | null {
  if (value === undefined) {
    return null
  }
  const normalized = value.trim().toLowerCase()
  if (normalized === '0' || normalized === 'false' || normalized === 'off' || normalized === 'no') {
    return false
  }
  if (normalized === '1' || normalized === 'true' || normalized === 'on' || normalized === 'yes') {
    return true
  }
  return null
}

export function definedEnvRecord(
  env?: Readonly<Record<string, string | undefined>>
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!env) {
    return out
  }
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      out[key] = value
    }
  }
  return out
}

export function buildSandboxEnvAllowlist(
  env: Readonly<Record<string, string>>,
  explicitAllowlist?: readonly string[]
): string[] {
  const allowed = new Set<string>(ALWAYS_ALLOWLISTED_AGENT_ENV_KEYS)
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase()
    const denied =
      GUARD_DENIED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix)) ||
      isSensitiveInheritedEnvVar(key)
    if (!denied) {
      allowed.add(key)
    }
  }
  for (const key of explicitAllowlist ?? []) {
    if (key.trim()) {
      allowed.add(key.trim())
    }
  }
  return [...allowed]
}

export function isAlreadyWrappedByGuard(
  command: string,
  args: readonly string[],
  guardBinaryPath: string
): boolean {
  return (
    (command === guardBinaryPath || basename(command) === 'knotport-guard') && args[0] === 'exec'
  )
}

export function passthroughAgentSpawn(
  input: WrapAgentSpawnInput,
  baseEnv: Record<string, string>,
  profile: GuardSandboxProfile,
  writableRoots: string[],
  deniedReadPaths: string[]
): WrappedAgentSpawn {
  return {
    sandboxed: false,
    shimsEnabled: false,
    shimDir: null,
    command: input.command,
    args: [...input.args],
    env: baseEnv,
    profile,
    guardBinaryPath: null,
    sandboxPolicyJson: null,
    execPolicyJson: null,
    writableRoots,
    readableRoots: dedupeResolvedPaths(input.readableRoots ?? []),
    deniedReadPaths
  }
}
