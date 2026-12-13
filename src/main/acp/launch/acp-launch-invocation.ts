// What a chat's or probe's launch runs, and what resolving it reads.
import {
  antigravityChatAuthEnvironment,
  launchAntigravityChatAuth
} from '../../antigravity/antigravity-chat-auth-environment'
import {
  overlayEnvironmentVariables,
  overlayLaunchEnvironment
} from '../../../shared/shell/launch/environment-overlay'
import {
  assertStructuredAgentResolutionCurrent,
  resolveAgainAfterRefreshOnMissingProgram,
  type StructuredAgentCommand,
  type StructuredAgentCommandSettings,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AntigravityChatAuthConfig } from '../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { keptRunningProviderRelayPid } from '../../provider-relay/app-provider-relays'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import { acpSpecUsesRelay } from '../shared-server/acp-shared-server-start'
import { acpLaunchSpecForAccount, resolveAcpLaunchCommand } from './acp-launch-command'
import type { AcpKeptLaunch, AcpLaunchSpec } from './acp-launch-contract'
import type { AcpStructuredLaunchPartDeps } from './acp-structured-launch-resolution'

export type AcpLaunchSettings = StructuredAgentCommandSettings &
  Partial<Pick<GlobalSettings, 'antigravityChatAuth'>>

export type AcpLaunchInvocationDeps = {
  operation?: StructuredAgentResolutionOperation
  /** Reread per acquisition. */
  resolveEnvironment: () => Promise<Record<string, string>>
  resolveLaunchEnv?: (agent: string) => Record<string, string>
  /** Reread per acquisition; absent uses the stock command. */
  resolveCommandSettings?: () => AcpLaunchSettings
  /** Optional environment refresh after a missing-program lookup. */
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  /** Resolves relative PATH entries against the launch directory. */
  resolveWorkingDirectory?: () => Promise<string> | string
  /** The chat launching: one whose agent the terminal host kept reattaches without its program. */
  chat?: string
} & Pick<
  AcpStructuredLaunchPartDeps,
  'resolveCommand' | 'homePath' | 'inheritedEnv' | 'dataDirectory'
>

/** What a launch runs, and the spec of the backend the account home pins. */
export type AcpLaunchInvocation = StructuredAgentCommand & {
  /** The managed release's version, when the launch runs one. */
  version?: string
  kept?: AcpKeptLaunch
  env: Record<string, string>
  envToDelete: string[]
  spec: AcpLaunchSpec
  antigravityChatAuth?: AntigravityChatAuthConfig
}

/** The working directory a launch's process spawns in; see `AcpLaunchSpec.processCwd`. */
export async function acpProcessCwd(launch: {
  spec: Pick<AcpLaunchSpec, 'processCwd'>
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}): Promise<string> {
  return (await launch.spec.processCwd?.({ cwd: launch.cwd, env: launch.env })) ?? launch.cwd
}

/** Resolves user launch overrides (filtered user args and fullAccess under `own`), gated off for read-only/tool-free runs. */
export async function resolveAcpLaunchUserOverrides(
  invocation: Pick<AcpLaunchInvocation, 'spec' | 'env' | 'kept'>,
  basis: Pick<StructuredAgentLaunchBasis, 'permissionMode' | 'readOnly' | 'toolFree' | 'record'>,
  resolveLaunchArgs?: () => Promise<string[]> | string[],
  cwd?: string
): Promise<{ userArgs: string[]; kept: AcpKeptLaunch | undefined; fullAccess: boolean }> {
  const { spec, env } = invocation
  const allowUserOverrides = !basis.readOnly && !basis.toolFree
  let { kept } = invocation
  let userArgs: string[] = []
  if (allowUserOverrides && kept !== 'only' && spec.userLaunchArgs) {
    try {
      const raw = resolveLaunchArgs ? await resolveLaunchArgs() : (basis.record.launchArgs ?? [])
      userArgs = spec.userLaunchArgs(raw, env, cwd)
    } catch (error) {
      if (!kept) {
        throw error
      }
      kept = 'only'
    }
  }
  const fullAccess =
    allowUserOverrides &&
    (basis.permissionMode === 'full-access' ||
      (basis.permissionMode === 'own' &&
        (await spec.ownPermissionGrantsFullAccess?.(env)) === true))
  return { userArgs, kept, fullAccess }
}

/** Resolve chats and probes consistently; optionally refresh once after a missing-program lookup. */
export function resolveAcpLaunchInvocation(
  spec: AcpLaunchSpec,
  accountHome: AgentSessionAccountHome,
  deps: AcpLaunchInvocationDeps
): Promise<AcpLaunchInvocation> {
  return resolveAgainAfterRefreshOnMissingProgram(
    () => readAcpLaunchInvocation(spec, accountHome, deps),
    deps.refreshEnvironmentAfterMiss,
    { env: ({ env }) => env, cwd: deps.resolveWorkingDirectory },
    deps.operation
  )
}

async function readAcpLaunchInvocation(
  agentSpec: AcpLaunchSpec,
  accountHome: AgentSessionAccountHome,
  deps: AcpLaunchInvocationDeps
): Promise<AcpLaunchInvocation> {
  const baseSpec = acpLaunchSpecForAccount(agentSpec, accountHome)
  assertStructuredAgentResolutionCurrent(deps.operation)
  const base = await deps.resolveEnvironment()
  assertStructuredAgentResolutionCurrent(deps.operation)
  const env: Record<string, string> = baseSpec.account.environment(
    accountHome,
    overlayEnvironmentVariables(base, deps.resolveLaunchEnv?.(baseSpec.agent), process.platform)
  )
  const commandSettings = deps.resolveCommandSettings?.()
  const auth = launchAntigravityChatAuth(baseSpec, commandSettings?.antigravityChatAuth)
  const spec = baseSpec.dialectForAuth
    ? { ...baseSpec, dialect: baseSpec.dialectForAuth(auth) }
    : baseSpec
  const scrubbed = spec.scrubEnvironment?.(env, deps.inheritedEnv ?? process.env, auth) ?? []
  const authEnv = auth ? await antigravityChatAuthEnvironment(auth, env) : undefined
  if (auth) {
    assertStructuredAgentResolutionCurrent(deps.operation)
  }
  const resolved = overlayLaunchEnvironment(
    { env, envToDelete: scrubbed },
    process.platform,
    authEnv,
    spec.env
  )
  const kept =
    deps.chat !== undefined &&
    acpSpecUsesRelay(spec) &&
    keptRunningProviderRelayPid(deps.chat) !== null
  let invocation: StructuredAgentCommand & { version?: string; kept?: AcpKeptLaunch }
  try {
    invocation = {
      ...resolveAcpLaunchCommand(spec, resolved.env, { ...deps, commandSettings }),
      ...(kept ? { kept: 'running' } : {})
    }
  } catch (error) {
    if (!kept) {
      throw error
    }
    invocation = { command: spec.command, prefixArgs: [], kept: 'only' }
  }
  return { ...invocation, ...resolved, spec, ...(auth ? { antigravityChatAuth: auth } : {}) }
}
