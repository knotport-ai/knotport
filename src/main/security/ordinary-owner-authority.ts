// Single source of truth for verified local owner execution vs restricted/sandboxed execution.
// Regular, preview, and development builds run verified local owner sessions natively without
// extra Seatbelt wrapping, runtime-shims interception, or sessionToolsOnly RPC downgrades.
// Extra OS-level owner hardening is strictly a Nightly-only opt-in.
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  agentChatPermissionModes,
  chatAsksNoApprovals,
  savedChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { isSessionTainted } from './taint-policy'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

/** Returns true only in Nightly builds where extra owner-session OS hardening was explicitly opted into. */
export function isNightlyOwnerHardeningEnabled(): boolean {
  const version = hasAppEnvironment() ? getAppEnvironment().getVersion() : ''
  const isNightlyBuild =
    (typeof KNOTPORT_BUILD_IDENTITY !== 'undefined' && KNOTPORT_BUILD_IDENTITY === 'nightly') ||
    /^\d+\.\d+\.\d+-nightly(?:[.-][0-9A-Za-z]+)*$/i.test(version)
  if (!isNightlyBuild) {
    return false
  }
  return (
    (typeof KNOTPORT_NIGHTLY_OWNER_HARDENING !== 'undefined' &&
      KNOTPORT_NIGHTLY_OWNER_HARDENING === true) ||
    process.env.KNOTPORT_NIGHTLY_OWNER_HARDENING === '1'
  )
}

/** True when this build runs verified local owner sessions natively (all regular, preview, dev, and default Nightly builds). */
export function ordinaryOwnerBuild(): boolean {
  return !isNightlyOwnerHardeningEnabled()
}

/** True when a local bot belongs to this host's verified owner (including project-assigned bots). */
export function isOrdinaryOwnerHome(bot: Bot): boolean {
  return (
    (!bot.hostId || bot.hostId === LOCAL_EXECUTION_HOST_ID) &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    !bot.paused
  )
}

/**
 * Single source of truth for whether an agent spawn executes natively as a verified local owner.
 * False for non-owner turns, confined sessions, tainted sessions, revoked/blocked workers,
 * explicit sandbox opt-ins, and Nightly owner hardening builds. Only the last two need the guard:
 * see `isNativeRestrictedExecution`.
 */
export function isVerifiedLocalOwnerExecution(
  sandbox: AgentSandboxLaunchOptions | undefined
): boolean {
  if (!sandbox) {
    return false
  }
  return Boolean(
    sandbox.actsFor === 'owner' &&
    sandbox.workspaceSandboxEnabled !== true &&
    sandbox.profile !== 'confined-chat' &&
    !sandbox.tainted &&
    !sandbox.blockOwnerHostWrites &&
    !sandbox.sessionId?.includes('-confined-') &&
    !requiresShellGuard(sandbox.sessionId)
  )
}

/**
 * Whether OS isolation and tool limits are enforced on turns for people other than the owner. Regular
 * builds leave tool choice to the model, told who is asking; Nightly hardening or an explicit
 * workspace sandbox opts in.
 */
export function hardensNonOwnerTurns(workspaceSandboxEnabled?: boolean): boolean {
  return !ordinaryOwnerBuild() || workspaceSandboxEnabled === true
}

/**
 * A launch that is not verified owner execution but still runs natively, on the CLI's own model
 * login: someone else's turn, a tainted session such as a bot handoff, a worker, an unattended
 * project chat, or a probe with no recorded identity. Regular builds never need knotport-guard for
 * these. The launch gains no owner authority: the session's recorded identity and taint still decide
 * what the host answers and which actions wait for the owner.
 */
export function isNativeRestrictedExecution(
  sandbox: AgentSandboxLaunchOptions | undefined
): boolean {
  return (
    !hardensNonOwnerTurns(sandbox?.workspaceSandboxEnabled) &&
    !isVerifiedLocalOwnerExecution(sandbox)
  )
}

/** Early callers check for a native tool policy; the current adapter verifies its launch. */
export function supportsOrdinaryOwnerPermission(provider: string): boolean {
  return (
    agentChatPermissionModes(provider)?.modes.includes('full-access') === true ||
    chatAsksNoApprovals(provider)
  )
}

/** A missing provider picker grants no policy by itself. A saved manual limit (such as Ask) still wins. */
export function ordinaryOwnerToolMode(
  provider: string,
  saved: string | undefined,
  effective: string | null | undefined
): boolean {
  const support = agentChatPermissionModes(provider)
  return support
    ? support.modes.some((mode) => mode === effective) &&
        (effective === 'ask' ||
          effective === savedChatPermissionMode(support, saved) ||
          saved === 'full-access')
    : chatAsksNoApprovals(provider) &&
        (effective == null || effective === 'own') &&
        (saved === undefined || saved === 'full-access')
}

export function requiresShellGuard(sessionId?: string): boolean {
  return isNightlyOwnerHardeningEnabled() || Boolean(sessionId && isSessionTainted(sessionId))
}
