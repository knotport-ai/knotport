import { isDeepStrictEqual } from 'node:util'
import { realpath } from 'node:fs/promises'
import type { AgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { ordinaryOwnerBuild, registerOrdinaryOwnerInspection } from './ordinary-owner-execution'

export type ForegroundOwnerDiscoveryPurpose = 'models' | 'commands'

export type ForegroundOwnerDiscovery = Readonly<{
  sessionId: string
  provider: string
  purpose: ForegroundOwnerDiscoveryPurpose
  workspace: string
  accountHome: AgentSessionAccountHome
  signal: AbortSignal
  current: () => boolean
  assertCurrent: () => Promise<void>
  close: () => void
}>

const issued = new WeakSet<ForegroundOwnerDiscovery>()
const running = new WeakSet<ForegroundOwnerDiscovery>()

export async function captureForegroundOwnerDiscovery(input: {
  sessionId: string
  provider: string
  purpose: ForegroundOwnerDiscoveryPurpose
  accountHome: AgentSessionAccountHome
  resolveWorkspace: () => Promise<string>
  current: () => boolean
  signal: AbortSignal
  budgetMs: number
}): Promise<ForegroundOwnerDiscovery | undefined> {
  const stop = new AbortController()
  const signal = AbortSignal.any([input.signal, stop.signal, AbortSignal.timeout(input.budgetMs)])
  const current = () => {
    try {
      return !signal.aborted && ordinaryOwnerBuild() && input.current()
    } catch {
      return false
    }
  }
  if (!current()) {
    return undefined
  }
  const directory = () => input.resolveWorkspace().then((path) => realpath(path))
  const workspace = await directory().catch(() => null)
  if (!workspace || !current()) {
    return undefined
  }
  const assertCurrent = async () => {
    if (!current() || (await directory().catch(() => null)) !== workspace || !current()) {
      stop.abort()
      throw new Error('The foreground discovery authority changed')
    }
  }
  const scope: ForegroundOwnerDiscovery = Object.freeze({
    sessionId: input.sessionId,
    provider: input.provider,
    purpose: input.purpose,
    workspace,
    accountHome: input.accountHome,
    signal,
    current,
    assertCurrent,
    close: () => stop.abort()
  })
  issued.add(scope)
  return scope
}

export function claimForegroundOwnerDiscovery(
  scope: ForegroundOwnerDiscovery,
  purpose: ForegroundOwnerDiscoveryPurpose
): boolean {
  if (!issued.has(scope) || running.has(scope) || scope.purpose !== purpose || !scope.current()) {
    return false
  }
  running.add(scope)
  return true
}

/** Only the matching provider operation can prepare a dedicated native inspection. */
export async function foregroundDiscoverySandbox(
  scope: ForegroundOwnerDiscovery | undefined,
  purpose: ForegroundOwnerDiscoveryPurpose,
  provider: string,
  accountHome: AgentSessionAccountHome,
  actualCwd: string
) {
  if (!scope) {
    return undefined
  }
  if (
    !running.has(scope) ||
    scope.purpose !== purpose ||
    scope.provider !== provider ||
    !isDeepStrictEqual(scope.accountHome, accountHome)
  ) {
    throw new Error('Foreground discovery does not own this provider invocation')
  }
  await scope.assertCurrent()
  return {
    actsFor: 'owner' as const,
    ordinaryOwnerInspection: registerOrdinaryOwnerInspection(actualCwd, scope.current)
  }
}
