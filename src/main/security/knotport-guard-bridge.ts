// Typed Node.js bridge to the compiled `crates/knotport-guard` Rust security kernel binary.
// Exposes fast check-exec, OS sandbox spawn wrapping, MCP manifest pin verification, and
// Tailnet-Lock Ed25519 owner command verification with safe fallbacks for unbuilt dev checkouts.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { computeMcpServerSchemaHash, type McpToolSchemaDescriptor } from './mcp-schema-pin-store'
import {
  OwnerCommandVerifier,
  type OwnerCommandEnvelope,
  type OwnerCommandVerifyResult
} from './owner-command-verifier'
import {
  evaluateShellCommandFallback,
  resolveKnotportGuardBinary,
  resolveKnotportGuardBinaryAsync,
  serializeEffectiveEnvelope,
  serializeSandboxConfig,
  type GuardExecCheckResult,
  type GuardExecPolicy,
  type GuardSandboxPolicy,
  type GuardSandboxProfile
} from './knotport-guard-binary'

export {
  resolveKnotportGuardBinary,
  resolveKnotportGuardBinaryAsync,
  serializeEffectiveEnvelope,
  serializeSandboxConfig,
  type GuardExecCheckResult,
  type GuardExecPolicy,
  type GuardSandboxPolicy,
  type GuardSandboxProfile
}

const execFileAsync = promisify(execFile)
const DEFAULT_GUARD_TIMEOUT_MS = 1_500

export type SandboxedSpawnArgs = {
  sandboxed: boolean
  program: string
  args: string[]
  binaryPath: string | null
  policyJson: string
}

export type GuardMcpManifestVerifyResult =
  | {
      ok: true
      status: 'computed' | 'matched'
      serverId: string
      hash: string
      source: 'knotport-guard' | 'ts-fallback'
    }
  | {
      ok: false
      status: 'drifted'
      serverId: string
      expected: string
      actual: string
      changedTools: string[]
      source: 'knotport-guard' | 'ts-fallback'
    }

export type GuardBridgeOptions = {
  binaryPath?: string | null
  timeoutMs?: number
}

function stdoutFromExecError(error: unknown): string {
  const execErr = error as { stdout?: string | Buffer }
  if (typeof execErr.stdout === 'string') {
    return execErr.stdout
  }
  return Buffer.isBuffer(execErr.stdout) ? execErr.stdout.toString('utf8') : ''
}

function parseGuardExecJson(stdout: string, durationMs: number): GuardExecCheckResult | null {
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the app's own guard binary printed this; an unknown decision is refused below.
    const parsed = JSON.parse(stdout) as {
      decision?: 'allow_silently' | 'require_owner_approval' | 'deny'
      rule?: string
      reason?: string
      parsed_commands?: string[]
      member_rules?: boolean
    }
    const parsedCommands = Array.isArray(parsed.parsed_commands) ? parsed.parsed_commands : []
    const checked = { parsedCommands, source: 'knotport-guard' as const, durationMs }
    if (parsed.decision === 'allow_silently') {
      return {
        ...checked,
        decision: 'allow_silently',
        ...(parsed.member_rules === true ? { memberRules: true as const } : {})
      }
    }
    if (parsed.decision === 'require_owner_approval' || parsed.decision === 'deny') {
      return {
        ...checked,
        decision: parsed.decision,
        rule: parsed.rule ?? 'execpolicy-rule',
        reason: parsed.reason ?? 'Blocked by knotport-guard execpolicy'
      }
    }
  } catch {
    // Fall through to caller fallback.
  }
  return null
}

/** Evaluates a shell command through `knotport-guard check-exec` with safe TS fallback. */
export async function checkShellCommandWithGuard(
  command: string,
  policy: GuardExecPolicy = {},
  options?: GuardBridgeOptions
): Promise<GuardExecCheckResult> {
  const startedAt = performance.now()
  const binaryPath = await resolveKnotportGuardBinaryAsync({ binaryPath: options?.binaryPath })
  if (!binaryPath) {
    return evaluateShellCommandFallback(command, policy, startedAt)
  }
  const policyJson = serializeEffectiveEnvelope(policy)
  try {
    const { stdout } = await execFileAsync(
      binaryPath,
      ['check-exec', '--command', command, '--policy-json', policyJson],
      { timeout: options?.timeoutMs ?? DEFAULT_GUARD_TIMEOUT_MS, maxBuffer: 512 * 1024 }
    )
    return (
      parseGuardExecJson(stdout, performance.now() - startedAt) ??
      evaluateShellCommandFallback(command, policy, startedAt)
    )
  } catch (error) {
    const stdoutText = stdoutFromExecError(error)
    if (stdoutText.trim()) {
      const parsed = parseGuardExecJson(stdoutText, performance.now() - startedAt)
      if (parsed) {
        return parsed
      }
    }
    return evaluateShellCommandFallback(command, policy, startedAt)
  }
}

/** Wraps process launch with `knotport-guard exec` when OS sandbox mode is enabled and supported. */
export function buildSandboxedSpawnArgs(
  command: string,
  args: readonly string[],
  policy: GuardSandboxPolicy,
  options?: { binaryPath?: string | null; platform?: NodeJS.Platform }
): SandboxedSpawnArgs {
  const platform = options?.platform ?? process.platform
  const binaryPath =
    options?.binaryPath !== undefined ? options.binaryPath : resolveKnotportGuardBinary()
  return buildPreparedSandboxArgs(command, args, policy, { binaryPath, platform })
}

/** Spawn callbacks consume the binary selected during asynchronous launch preparation. */
export function buildPreparedSandboxArgs(
  command: string,
  args: readonly string[],
  policy: GuardSandboxPolicy,
  { binaryPath, platform }: { binaryPath: string | null; platform: NodeJS.Platform }
): SandboxedSpawnArgs {
  const policyJson = serializeSandboxConfig(policy)
  if (policy.profile === 'host-admin' || (platform !== 'darwin' && platform !== 'linux')) {
    return { sandboxed: false, program: command, args: [...args], binaryPath: null, policyJson }
  }
  if (!binaryPath) {
    return { sandboxed: false, program: command, args: [...args], binaryPath: null, policyJson }
  }
  const guardArgs: string[] = ['exec', '--policy-json', policyJson]
  if (policy.cwd) {
    guardArgs.push('--cwd', policy.cwd)
  }
  if (policy.checkAst) {
    guardArgs.push('--check-ast')
  }
  guardArgs.push('--', command, ...args)
  return { sandboxed: true, program: binaryPath, args: guardArgs, binaryPath, policyJson }
}

function parseGuardMcpOutput(
  serverId: string,
  raw: string,
  hasExpectedHash: boolean
): GuardMcpManifestVerifyResult | null {
  try {
    const parsed = JSON.parse(raw) as {
      status?: 'matched' | 'drifted'
      hash?: string
      expected?: string
      actual?: string
      changed_tools?: string[]
    }
    if (parsed.status === 'matched' && typeof parsed.hash === 'string') {
      return { ok: true, status: 'matched', serverId, hash: parsed.hash, source: 'knotport-guard' }
    }
    if (
      parsed.status === 'drifted' &&
      typeof parsed.expected === 'string' &&
      typeof parsed.actual === 'string'
    ) {
      return {
        ok: false,
        status: 'drifted',
        serverId,
        expected: parsed.expected,
        actual: parsed.actual,
        changedTools: Array.isArray(parsed.changed_tools) ? parsed.changed_tools : [],
        source: 'knotport-guard'
      }
    }
    if (!hasExpectedHash && typeof parsed.hash === 'string') {
      return { ok: true, status: 'computed', serverId, hash: parsed.hash, source: 'knotport-guard' }
    }
  } catch {
    // Fall through to pure-TS fallback.
  }
  return null
}

/** Computes or verifies a canonical SHA-256 MCP server tool manifest via `knotport-guard`. */
export async function verifyMcpManifestWithGuard(
  serverId: string,
  tools: readonly McpToolSchemaDescriptor[],
  options?: GuardBridgeOptions & {
    expectedHash?: string
    baselineTools?: readonly McpToolSchemaDescriptor[]
  }
): Promise<GuardMcpManifestVerifyResult> {
  const binaryPath = await resolveKnotportGuardBinaryAsync({ binaryPath: options?.binaryPath })
  const encodeManifest = (list: readonly McpToolSchemaDescriptor[]) =>
    JSON.stringify({
      server_id: serverId,
      tools: list.map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
        input_schema: tool.inputSchema ?? null
      }))
    })
  if (binaryPath) {
    const cliArgs = ['verify-mcp-pin', '--manifest-json', encodeManifest(tools)]
    if (options?.expectedHash) {
      cliArgs.push('--expected-hash', options.expectedHash)
    }
    if (options?.baselineTools) {
      cliArgs.push('--baseline-json', encodeManifest(options.baselineTools))
    }
    try {
      const { stdout } = await execFileAsync(binaryPath, cliArgs, {
        timeout: options?.timeoutMs ?? DEFAULT_GUARD_TIMEOUT_MS,
        maxBuffer: 1024 * 1024
      })
      const parsed = parseGuardMcpOutput(serverId, stdout, Boolean(options?.expectedHash))
      if (parsed) {
        return parsed
      }
    } catch (error) {
      const stdoutText = stdoutFromExecError(error)
      if (stdoutText.trim()) {
        const parsed = parseGuardMcpOutput(serverId, stdoutText, Boolean(options?.expectedHash))
        if (parsed) {
          return parsed
        }
      }
    }
  }
  const { sha256, toolHashes } = computeMcpServerSchemaHash(serverId, tools)
  if (!options?.expectedHash) {
    return { ok: true, status: 'computed', serverId, hash: sha256, source: 'ts-fallback' }
  }
  const expected = options.expectedHash.trim().toLowerCase()
  if (sha256 === expected) {
    return { ok: true, status: 'matched', serverId, hash: sha256, source: 'ts-fallback' }
  }
  const changedTools = options.baselineTools
    ? diffToolHashKeys(
        computeMcpServerSchemaHash(serverId, options.baselineTools).toolHashes,
        toolHashes
      )
    : Object.keys(toolHashes).sort()
  return {
    ok: false,
    status: 'drifted',
    serverId,
    expected,
    actual: sha256,
    changedTools,
    source: 'ts-fallback'
  }
}

function diffToolHashKeys(
  baseline: Record<string, string>,
  observed: Record<string, string>
): string[] {
  const changed = new Set<string>()
  for (const [name, hash] of Object.entries(observed)) {
    if (baseline[name] !== hash) {
      changed.add(name)
    }
  }
  for (const name of Object.keys(baseline)) {
    if (!(name in observed)) {
      changed.add(name)
    }
  }
  return [...changed].sort()
}

/** Verifies a Tailnet-Lock Ed25519 `knotport-owner-cmd/v1` signed owner command envelope. */
export function verifyOwnerCommandSignatureWithGuard(
  envelope: OwnerCommandEnvelope,
  pinnedKeys: Readonly<Record<string, string>>,
  options?: { nowUnixSecs?: number; maxSkewSecs?: number; verifier?: OwnerCommandVerifier }
): OwnerCommandVerifyResult {
  const verifier =
    options?.verifier ??
    new OwnerCommandVerifier({ initialPinnedKeys: pinnedKeys, maxSkewSecs: options?.maxSkewSecs })
  return verifier.verifyEnvelope(envelope, {
    nowUnixSecs: options?.nowUnixSecs,
    maxSkewSecs: options?.maxSkewSecs,
    pinnedKeysOverride: pinnedKeys
  })
}
