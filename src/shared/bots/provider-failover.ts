import { tuiAgentDisplayName } from '../agent-launch/catalog/tui-agent-display-names'
import { getProviderDisplayName } from '../agent-usage/display/usage-provider-windows'
import type { RateLimitState } from '../agent-usage/rate-limits/rate-limit-types'
import { BOT_AGENTS, isBotAgent, type BotAgent } from '../bot-types'
import {
  isProviderAuthenticated,
  isProviderRateLimited,
  providerRemainingHeadroomPercent,
  rateLimitsForBotAgent
} from './provider-health'

export {
  isAutoSwitchProviderOnLimitEnabled,
  type AutoSwitchProviderOnLimitSettings
} from '../settings/auto-switch-provider-on-limit'
export {
  isProviderAuthenticated,
  isProviderRateLimited,
  providerRemainingHeadroomPercent,
  rateLimitsForBotAgent
}

const USAGE_LIMIT_ERROR_PATTERN = /usageLimitReached|usage.?limit|rate.?limit|quota/i

export type SelectHealthyFallbackProviderInput = {
  currentAgent: BotAgent
  readyAgents: readonly BotAgent[]
  rateLimits: RateLimitState | null | undefined
  /** Providers already tried for this turn/attempt (never selected again). */
  excludeAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
  /** When true (reactive live failure), skip the pre-flight check on `currentAgent` and always pick a healthy alternative. */
  forceSwitch?: boolean
  /** Optional explicit set of authenticated agents (for non-rate-limit auth sources or tests). */
  authenticatedAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
  now?: number
}

export type HealthyFallbackProviderResult = {
  agent: BotAgent
  remainingPercent: number | null
  reason: 'pre-flight' | 'reactive'
}

/**
 * Selects the healthiest installed, supported, and signed-in fallback provider when `currentAgent`
 * has reached its usage limit (or when `forceSwitch` is set after a live usage-limit failure).
 */
export function selectHealthyFallbackProvider(
  input: SelectHealthyFallbackProviderInput
): HealthyFallbackProviderResult | null {
  const now = input.now ?? Date.now()
  if (!input.forceSwitch && !isProviderRateLimited(input.currentAgent, input.rateLimits, now)) {
    return null
  }
  const excluded = new Set<BotAgent>([input.currentAgent])
  if (input.excludeAgents) {
    for (const agent of input.excludeAgents) {
      excluded.add(agent)
    }
  }
  const seen = new Set<BotAgent>()
  const candidates: { agent: BotAgent; remainingPercent: number | null; priority: number }[] = []
  for (const agent of input.readyAgents) {
    if (!isBotAgent(agent) || excluded.has(agent) || seen.has(agent)) {
      continue
    }
    seen.add(agent)
    if (isProviderRateLimited(agent, input.rateLimits, now)) {
      continue
    }
    if (!isProviderAuthenticated(agent, input.rateLimits, input.authenticatedAgents)) {
      continue
    }
    const remainingPercent = providerRemainingHeadroomPercent(agent, input.rateLimits, now)
    if (remainingPercent !== null && remainingPercent <= 0) {
      continue
    }
    const priority = BOT_AGENTS.indexOf(agent)
    candidates.push({
      agent,
      remainingPercent,
      priority: priority !== -1 ? priority : Number.MAX_SAFE_INTEGER
    })
  }
  if (candidates.length === 0) {
    return null
  }
  candidates.sort((a, b) => {
    const aKnown = a.remainingPercent !== null
    const bKnown = b.remainingPercent !== null
    if (aKnown !== bKnown) {
      return aKnown ? -1 : 1
    }
    if (aKnown && bKnown && a.remainingPercent !== b.remainingPercent) {
      return b.remainingPercent! - a.remainingPercent!
    }
    return a.priority - b.priority
  })
  const best = candidates[0]!
  return {
    agent: best.agent,
    remainingPercent: best.remainingPercent,
    reason: input.forceSwitch ? 'reactive' : 'pre-flight'
  }
}

/** Only implicit selections go through here. A menu row proves installation, not sign-in. */
export function availableDefaultAgent(
  preferred: BotAgent | undefined,
  readyAgents: readonly BotAgent[],
  rateLimits: RateLimitState | null | undefined,
  enabled: boolean,
  authenticatedAgents?: readonly BotAgent[]
): BotAgent | undefined {
  if (!preferred || !enabled) {
    return preferred
  }
  return (
    selectHealthyFallbackProvider({
      currentAgent: preferred,
      readyAgents,
      rateLimits,
      authenticatedAgents
    })?.agent ?? preferred
  )
}

export function isUsageLimitError(error: unknown): boolean {
  if (!error) {
    return false
  }
  if (typeof error === 'object' && 'kind' in error && error.kind === 'usageLimitReached') {
    return true
  }
  const message = error instanceof Error ? error.message : String(error)
  return USAGE_LIMIT_ERROR_PATTERN.test(message)
}

export function botProviderDisplayName(agent: string): string {
  return tuiAgentDisplayName(agent) ?? getProviderDisplayName(agent)
}

// "Switched to Codex (Antigravity reached its usage limit)", optionally with ", resets <when>"; or
// a switch after throttling that would not stop, after the agent could not start, after its account
// must sign in again, or after the provider stayed unavailable.
const PROVIDER_FAILOVER_NOTICE_PATTERN =
  /^Switched to (.+?) \((.+?) (reached its usage limit(?:, resets [^()]+)?|kept rate limiting requests|could not start|needs to be signed in again|was unavailable)\)$/

/** Why a chat or turn left its agent: the one reading every failover path shares. */
export type ProviderFailoverCause = 'quota' | 'throttle' | 'start-failed' | 'auth' | 'transient'

/** How a failed Bot turn reads to failover, by cause; null is a failure that never fails over. */
export type BotTurnFailureVerdict =
  | { kind: 'quota'; resetsAt?: number }
  | { kind: 'throttle' }
  | { kind: 'transient' }
  | { kind: 'auth' }
  | { kind: 'start-failed' }

/** Failure kinds (AgentSessionFailureKind) that say the agent's account must sign in again. */
export const BOT_AUTH_FAILURE_KINDS: ReadonlySet<string> = new Set(['notSignedIn'])

/** Failure kinds that say the agent could not start at all where the chat runs. */
export const BOT_START_FAILURE_KINDS: ReadonlySet<string> = new Set([
  'providerStartFailed',
  'startFailed',
  'restartFailed',
  'cliMissing',
  'agentCommandNotRunnable',
  'runtimeNotInstalled',
  'launchPreparationFailed'
])

/** Failure kinds that say the provider was unavailable for now, so one more try may well run. */
export const BOT_TRANSIENT_FAILURE_KINDS: ReadonlySet<string> = new Set([
  'providerUnavailable',
  'providerResponseFailed',
  'providerExited',
  'hostFault'
])

/** What the agent did, by cause, as the notices say it: "Claude <words>". */
export const FAILOVER_CAUSE_WORDS: Record<ProviderFailoverCause, string> = {
  quota: 'reached its usage limit',
  throttle: 'kept rate limiting requests',
  'start-failed': 'could not start',
  auth: 'needs to be signed in again',
  transient: 'was unavailable'
}

export function formatProviderFailoverNotice(
  fromAgent: string,
  toAgent: string,
  cause: ProviderFailoverCause = 'quota',
  resetsWhen?: string
): string {
  const why = `${FAILOVER_CAUSE_WORDS[cause]}${cause === 'quota' && resetsWhen ? `, resets ${resetsWhen}` : ''}`
  return `Switched to ${botProviderDisplayName(toAgent)} (${botProviderDisplayName(fromAgent)} ${why})`
}

export function parseProviderFailoverNotice(
  text: string
): { fromLabel: string; toLabel: string; reason: string } | null {
  const match = PROVIDER_FAILOVER_NOTICE_PATTERN.exec(text.trim())
  if (!match) {
    return null
  }
  const toLabel = match[1]!.trim()
  const fromLabel = match[2]!.trim()
  if (!toLabel || !fromLabel) {
    return null
  }
  return { fromLabel, toLabel, reason: `${fromLabel} ${match[3]}` }
}
