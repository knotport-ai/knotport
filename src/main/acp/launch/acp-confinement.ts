// Process-level and ACP permission confinement helpers for non-owner and UCP Bot sessions.
import type { ResolvedTurnToolPolicy } from '../../bots/shared-groups/non-owner-tool-policy'
import { isToolBlockedByPolicy } from '../../bots/shared-groups/non-owner-tool-policy'
import {
  BOT_TOOLS_TOKEN_ENV,
  MCP_TOKEN_ENV
} from '../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../shared/security/agent-capability-env'
import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from './acp-launch-contract'
import { denyAcpTextTaskPermission } from '../text-task/acp-text-task-policy'
import { AGY_SKIP_PERMISSIONS_FLAG } from '../../antigravity/antigravity-host-acp'

export const CONFINED_ANTIGRAVITY_ACP_ARGS = [
  'acp',
  '--sandbox',
  '--include-default-customizations=false',
  '--disable-telemetry'
] as const

export const CONFINED_ACP_HOST_TOOL_ENV_KEYS: readonly string[] = [
  BOT_TOOLS_TOKEN_ENV,
  MCP_TOKEN_ENV,
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV,
  'KNOTPORT_BOT_SESSION_IDENTITY_FILE'
]

/** Strips full-access and workspace-expansion flags from a confined ACP launch argument list. */
export function sanitizeConfinedAcpArgs(args: readonly string[]): string[] {
  const sanitized: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!
    if (token === AGY_SKIP_PERMISSIONS_FLAG || token === '-dangerously-skip-permissions') {
      continue
    }
    if (token === '--add-dir' || token === '-add-dir') {
      i += 1
      continue
    }
    if (/^--?add-dir=/.test(token)) {
      continue
    }
    sanitized.push(token)
  }
  return sanitized
}

/** Removes host tool / bot identity environment variables from a confined ACP launch. */
export function stripConfinedAcpHostToolEnv(
  env: Record<string, string>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const blocked = new Set(CONFINED_ACP_HOST_TOOL_ENV_KEYS)
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => !blocked.has(key)))
  return {
    env: kept,
    envToDelete: [...new Set([...envToDelete, ...CONFINED_ACP_HOST_TOOL_ENV_KEYS])]
  }
}

function hasSecurityWarningMeta(request: RequestPermissionRequest): boolean {
  return request.options.some((option) => {
    const meta = option._meta
    return meta !== null && meta !== undefined && 'agy.security.warning' in meta
  })
}

/** Hard permission gate for confined ACP turns: denies all requests unless explicitly allowlisted by UCP policy. */
export function resolveConfinedAcpPermission(
  request: RequestPermissionRequest,
  policy: ResolvedTurnToolPolicy
): RequestPermissionResponse {
  if (policy.allowedTools !== null && !hasSecurityWarningMeta(request)) {
    const toolName = request.toolCall.name?.trim() ?? ''
    if (toolName.length > 0 && !isToolBlockedByPolicy(toolName, policy)) {
      const allow = request.options.find((option) => option.kind === 'allow_once')
      if (allow) {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
    }
  }
  return denyAcpTextTaskPermission(request)
}

/** Finalizes spec, args, and environment for a confined or unconfined ACP launch. */
export function finalizeAcpLaunchConfinement(input: {
  confinedPolicy: ResolvedTurnToolPolicy | null
  /** Held to someone other than the owner: the process is its own, never one the owner's chats share. */
  nonOwner?: boolean
  spec: AcpLaunchSpec
  rawArgs: readonly string[]
  env: Record<string, string>
  envToDelete: readonly string[]
}): {
  spec: AcpLaunchSpec
  args: string[]
  env: Record<string, string>
  envToDelete: string[]
} {
  if (!input.confinedPolicy) {
    return {
      spec: input.nonOwner
        ? { ...input.spec, sharedServer: undefined, sharedToolProcess: undefined }
        : input.spec,
      args: [...input.rawArgs],
      env: input.env,
      envToDelete: [...input.envToDelete]
    }
  }
  const scrubbed = stripConfinedAcpHostToolEnv(input.env, input.envToDelete)
  return {
    spec: { ...input.spec, sharedServer: undefined, sharedToolProcess: undefined },
    args: sanitizeConfinedAcpArgs(input.rawArgs),
    env: scrubbed.env,
    envToDelete: scrubbed.envToDelete
  }
}
