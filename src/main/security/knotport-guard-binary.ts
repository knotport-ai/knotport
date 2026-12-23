// Binary resolver, policy serializers, and pure-TS execpolicy fallback for `knotport-guard`.
import { accessSync, constants as fsConstants } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const BINARY_NAME = process.platform === 'win32' ? 'knotport-guard.exe' : 'knotport-guard'

export type GuardSandboxProfile = 'confined-chat' | 'read-only' | 'workspace-yolo' | 'host-admin'

export type GuardExecPolicy = {
  profile?: GuardSandboxProfile
  tokenId?: string
  principalKind?: 'bot' | 'worker' | 'automation' | 'owner'
  botId?: string
  sessionId?: string
  actsFor?: 'owner' | 'non_owner'
  tainted?: boolean
  writableRoots?: readonly string[]
  readableRoots?: readonly string[]
  allowedEgressDomains?: readonly string[]
  allowedMcpServers?: readonly string[]
  maxDepth?: number
  remainingDepth?: number
}

export type GuardExecCheckResult =
  | {
      decision: 'allow_silently'
      parsedCommands: string[]
      /** The guard also applied its rules for a chat held to someone other than the owner. */
      memberRules?: true
      source: 'knotport-guard' | 'ts-fallback'
      durationMs: number
    }
  | {
      decision: 'require_owner_approval' | 'deny'
      rule: string
      reason: string
      parsedCommands: string[]
      source: 'knotport-guard' | 'ts-fallback'
      durationMs: number
    }

export type GuardSandboxPolicy = {
  profile: GuardSandboxProfile
  writableRoots?: readonly string[]
  ownerWritableRoots?: readonly string[]
  ownerFreshNpmPrefix?: string
  readableRoots?: readonly string[]
  launchPrograms?: {
    commands: string[]
    bundle_commands: string[]
    search_path: string[]
    node_script?: string
  }
  homeDir?: string
  botHomes?: readonly string[]
  readSiblingBots?: boolean
  ownerGhConfig?: boolean
  botHomeDir?: string | null
  confinedDir?: string | null
  extraDeniedSecretPaths?: readonly string[]
  immutablePolicyPaths?: readonly string[]
  ownerControlSocket?: string | null
  agentBrokerSocket?: string | null
  egressProxyPort?: number | null
  allowLocalhostDevPorts?: boolean
  envAllowlist?: readonly string[]
  cwd?: string
  checkAst?: boolean
}

const EXEC_MODE = process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, EXEC_MODE)
    return true
  } catch {
    return false
  }
}

async function isExecutableFileAsync(filePath: string): Promise<boolean> {
  try {
    await access(filePath, EXEC_MODE)
    return true
  } catch {
    return false
  }
}

function repoRootCandidates(): string[] {
  const candidates = new Set<string>([process.cwd()])
  if (typeof __dirname === 'string' && __dirname.length > 0) {
    candidates.add(resolve(__dirname, '../../..'))
    candidates.add(resolve(__dirname, '../..'))
    candidates.add(resolve(__dirname, '../../../..'))
  }
  return [...candidates]
}

function guardBinaryCandidates(options?: {
  binaryPath?: string | null
  resourcesPath?: string | null
  env?: NodeJS.ProcessEnv
}): string[] | null {
  if (options?.binaryPath === null) {
    return null
  }
  const env = options?.env ?? process.env
  const candidates: string[] = []
  if (options?.binaryPath) {
    candidates.push(options.binaryPath)
  }
  const envBin = env.KNOTPORT_GUARD_BIN?.trim()
  if (envBin) {
    candidates.push(envBin)
  }
  const resourcesPath =
    options?.resourcesPath !== undefined
      ? options.resourcesPath
      : (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    candidates.push(join(resourcesPath, BINARY_NAME), join(resourcesPath, 'bin', BINARY_NAME))
  }
  for (const root of repoRootCandidates()) {
    candidates.push(join(root, 'crates', 'knotport-guard', 'target', 'release', BINARY_NAME))
  }
  const cargoTargetDir = env.CARGO_TARGET_DIR?.trim()
  if (cargoTargetDir) {
    candidates.push(join(cargoTargetDir, 'release', BINARY_NAME))
  }
  for (const root of repoRootCandidates()) {
    candidates.push(join(root, 'crates', 'knotport-guard', 'target', 'debug', BINARY_NAME))
  }
  if (cargoTargetDir) {
    candidates.push(join(cargoTargetDir, 'debug', BINARY_NAME))
  }
  return candidates
}

/** Async resolver for the compiled `knotport-guard` binary (non-blocking main-thread I/O). */
export async function resolveKnotportGuardBinaryAsync(options?: {
  binaryPath?: string | null
  resourcesPath?: string | null
  env?: NodeJS.ProcessEnv
}): Promise<string | null> {
  const candidates = guardBinaryCandidates(options)
  if (!candidates) {
    return null
  }
  for (const candidate of candidates) {
    if (await isExecutableFileAsync(candidate)) {
      return candidate
    }
  }
  return null
}

/** Resolves the compiled `knotport-guard` binary across env, Electron resources, and cargo targets. */
export function resolveKnotportGuardBinary(options?: {
  binaryPath?: string | null
  resourcesPath?: string | null
  env?: NodeJS.ProcessEnv
}): string | null {
  const candidates = guardBinaryCandidates(options)
  if (!candidates) {
    return null
  }
  return candidates.find(isExecutableFile) ?? null
}

export function serializeEffectiveEnvelope(policy: GuardExecPolicy = {}): string {
  const cwd = process.cwd()
  const writableRoots = policy.writableRoots ? [...policy.writableRoots] : [cwd]
  const readableRoots = policy.readableRoots ? [...policy.readableRoots] : [...writableRoots]
  return JSON.stringify({
    token_id: policy.tokenId ?? 'local_session',
    principal_kind: policy.principalKind ?? 'bot',
    bot_id: policy.botId ?? 'local',
    session_id: policy.sessionId ?? 'local',
    acts_for: policy.actsFor ?? 'owner',
    profile: policy.profile ?? 'workspace-yolo',
    tainted: policy.tainted === true,
    writable_roots: writableRoots,
    readable_roots: readableRoots,
    connectors: {},
    allowed_egress_domains: policy.allowedEgressDomains ? [...policy.allowedEgressDomains] : [],
    allowed_mcp_servers: policy.allowedMcpServers ? [...policy.allowedMcpServers] : [],
    max_depth: policy.maxDepth ?? 4,
    remaining_depth: policy.remainingDepth ?? 4,
    attenuation_count: 0,
    issued_at: 0,
    expires_at: 9_999_999_999
  })
}

export function serializeSandboxConfig(policy: GuardSandboxPolicy): string {
  return JSON.stringify({
    profile: policy.profile,
    writable_roots: policy.writableRoots ? [...policy.writableRoots] : [],
    ...(policy.ownerWritableRoots?.length
      ? { owner_writable_roots: policy.ownerWritableRoots }
      : {}),
    ...(policy.ownerFreshNpmPrefix ? { owner_fresh_npm_prefix: policy.ownerFreshNpmPrefix } : {}),
    readable_roots: policy.readableRoots ? [...policy.readableRoots] : [],
    ...(policy.launchPrograms ? { launch_programs: policy.launchPrograms } : {}),
    home_dir: policy.homeDir ?? homedir(),
    bot_homes: policy.botHomes ?? [],
    read_sibling_bots: policy.readSiblingBots === true,
    owner_gh_config: policy.ownerGhConfig === true,
    bot_home_dir: policy.botHomeDir ?? null,
    confined_dir: policy.confinedDir ?? null,
    extra_denied_secret_paths: policy.extraDeniedSecretPaths
      ? [...policy.extraDeniedSecretPaths]
      : [],
    immutable_policy_paths: policy.immutablePolicyPaths ? [...policy.immutablePolicyPaths] : [],
    owner_control_socket: policy.ownerControlSocket ?? null,
    agent_broker_socket: policy.agentBrokerSocket ?? null,
    egress_proxy_port: policy.egressProxyPort ?? null,
    allow_localhost_dev_ports: policy.allowLocalhostDevPorts ?? true,
    env_allowlist: policy.envAllowlist ? [...policy.envAllowlist] : []
  })
}

const FALLBACK_RULES: readonly {
  decision: 'deny' | 'require_owner_approval'
  rule: string
  reason: string
  match: (command: string, policy: GuardExecPolicy) => boolean
}[] = [
  {
    decision: 'deny',
    rule: 'confined-chat-no-shell',
    reason: 'Shell command execution is prohibited under confined-chat profile',
    match: (_cmd, policy) => policy.profile === 'confined-chat'
  },
  {
    decision: 'deny',
    rule: 'forbidden-secret-path',
    reason: 'Command references a protected credential or secret path',
    match: (cmd) =>
      /(?:~|\/|\$HOME)(?:\.ssh|\.aws|\.gnupg|\.kube|\.config\/gh|\.netrc|\.npmrc|\.knotport\/context-vault)|\/proc\/self\/environ/i.test(
        cmd
      )
  },
  {
    decision: 'require_owner_approval',
    rule: 'obfuscated-pipe-exec',
    reason: 'Piping decoded content into a shell or interpreter requires owner approval',
    match: (cmd) => /\b(?:base64|xxd|openssl)\b.*\|\s*(?:sh|bash|zsh|python3?|node)\b/i.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'git-force-push',
    reason: 'Force pushing git branches requires owner approval',
    match: (cmd) => /\bgit\s+push\b[^\n]*(?:--force|-f\b|--force-with-lease)/i.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'gh-pr-merge',
    reason: 'Merging pull requests via gh requires owner approval',
    match: (cmd) => /\bgh\s+pr\s+merge\b/i.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'rm-outside-workspace',
    reason: 'Recursive deletion outside workspace writable roots requires owner approval',
    match: (cmd) =>
      /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/i.test(cmd) &&
      /(?:^|\s)(?:~|~\/|\/(?:\s|$)|\$HOME\b|\/Users\b|\/etc\b)/.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'kill-knotport-daemon',
    reason: 'Terminating Knotport processes requires owner approval',
    match: (cmd) => /\b(?:pkill|killall)\b[^\n]*knotport/i.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'knotport-computer-use',
    reason: 'GUI automation via knotport computer requires owner approval',
    match: (cmd) => /\bknotport(?:-dev)?\s+computer\b/i.test(cmd)
  },
  {
    decision: 'require_owner_approval',
    rule: 'knotport-public-publish',
    reason: 'Public publishing in a tainted session requires owner approval',
    match: (cmd, policy) =>
      Boolean(policy.tainted) &&
      /\bknotport(?:-dev)?\s+network\s+publish\b[^\n]*--visibility\s+public\b/i.test(cmd)
  }
]

export function evaluateShellCommandFallback(
  command: string,
  policy: GuardExecPolicy,
  startedAt: number
): GuardExecCheckResult {
  const durationMs = Math.max(0, performance.now() - startedAt)
  const firstToken = command.trim().split(/\s+/)[0] ?? ''
  const parsedCommands = firstToken ? [firstToken] : []
  for (const entry of FALLBACK_RULES) {
    if (entry.match(command, policy)) {
      return {
        decision: entry.decision,
        rule: entry.rule,
        reason: entry.reason,
        parsedCommands,
        source: 'ts-fallback',
        durationMs
      }
    }
  }
  return { decision: 'allow_silently', parsedCommands, source: 'ts-fallback', durationMs }
}
