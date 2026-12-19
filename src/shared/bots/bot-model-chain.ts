// The ordered setups a bot turn may run on. The bot's primary (`agent` with `launch`) comes first,
// then the owner's fallbacks, each with its own model and options. A conversation its owner gave a
// model policy on their own computer runs on the pinned setup, or only on the allowed ones. A bot
// with neither keeps automatic failover: any ready agent, most headroom first.
import * as z from 'zod'
import type { RateLimitState } from '../agent-usage/rate-limits/rate-limit-types'
import { isBotAgent, type Bot, type BotAgent } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { BotAgentSetup } from './bot-agent-setup'
import { BOT_MAX_FALLBACKS, BotFallbackSchema } from './bot-record-schemas'
import {
  isProviderAuthenticated,
  isProviderRateLimited,
  providerRemainingHeadroomPercent
} from './provider-health'

/** Most setups a conversation's allowed list holds: a primary and its fallbacks. */
export const BOT_MAX_ALLOWED_SETUPS = BOT_MAX_FALLBACKS + 1

function setupOf(agent: BotAgent, launch: BotAgentSetup['launch']): BotAgentSetup {
  return launch ? { agent, launch } : { agent }
}

/** Fallbacks as a chain keeps them: each agent once, never the primary, at most BOT_MAX_FALLBACKS. */
export function normalizeBotFallbacks(
  primary: string,
  fallbacks: readonly BotAgentSetup[] | undefined
): BotAgentSetup[] {
  const seen = new Set<string>([primary])
  const kept: BotAgentSetup[] = []
  for (const entry of fallbacks ?? []) {
    if (kept.length === BOT_MAX_FALLBACKS) {
      break
    }
    if (!isBotAgent(entry.agent) || seen.has(entry.agent)) {
      continue
    }
    seen.add(entry.agent)
    kept.push(setupOf(entry.agent, entry.launch))
  }
  return kept
}

/** The bot's own fallbacks, in order; empty for a bot that never set any. */
export function botFallbacks(bot: Pick<Bot, 'agent' | 'fallbacks'>): BotAgentSetup[] {
  return normalizeBotFallbacks(bot.agent, bot.fallbacks)
}

/** Whether the owner set an ordered chain, so failover walks it instead of picking any agent. */
export function hasBotFallbacks(bot: Pick<Bot, 'agent' | 'fallbacks'>): boolean {
  return botFallbacks(bot).length > 0
}

/** Every agent appears once in an allowed list, as in a chain. */
function uniqueAgents(setups: readonly BotAgentSetup[]): boolean {
  return new Set(setups.map((setup) => setup.agent)).size === setups.length
}

/**
 * How one bot answers in one conversation, kept only on its owner's computer.
 * `inherit` follows the bot's primary and fallbacks; `pin` runs on one setup, moving on to the
 * bot's own chain only with `allowFallback`; `allow` runs only on the listed setups, in order.
 */
export const BotConversationModelPolicySchema = lazyZodSchema(() =>
  z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('inherit') }).strict(),
    z
      .object({
        mode: z.literal('pin'),
        setup: BotFallbackSchema,
        /** Absent is false: a pinned conversation waits for its setup rather than move on. */
        allowFallback: z.boolean().optional()
      })
      .strict(),
    z
      .object({
        mode: z.literal('allow'),
        setups: z
          .array(BotFallbackSchema)
          .min(1)
          .max(BOT_MAX_ALLOWED_SETUPS)
          .refine(uniqueAgents, 'Each agent can be allowed once')
      })
      .strict()
  ])
)

export type BotConversationModelPolicy = z.infer<typeof BotConversationModelPolicySchema>

export const INHERIT_BOT_MODEL_POLICY: BotConversationModelPolicy = { mode: 'inherit' }

/** Where a turn starts and where it may move, in order. */
export type BotTurnModelPlan = {
  primary: BotAgentSetup
  /** Tried in order once the primary cannot answer. */
  fallbacks: readonly BotAgentSetup[]
  /** After the chain, any ready agent, as a bot without fallbacks has always failed over. */
  automatic: boolean
  /** Whose choice this is: the bot's own, or its conversation's pin or allowed list. */
  source: 'bot' | 'pin' | 'allow'
}

export type BotTurnModelPlanResult =
  | { ok: true; plan: BotTurnModelPlan }
  /** The conversation's policy leaves no setup the turn may run on (a confined turn's rule). */
  | { ok: false; reason: 'confined' }

/**
 * The plan for a bot's turn in a conversation. `eligible`, a confined turn's rule, keeps only the
 * agents that enforce its confinement: a policy that leaves none refuses the turn, and the bot's
 * own chain starts on its first eligible setup. Without fallbacks the bot's plan stays as it was,
 * so its turn refuses or fails over exactly as before.
 */
export function planBotTurnModels(
  bot: Pick<Bot, 'agent' | 'launch' | 'fallbacks'>,
  policy: BotConversationModelPolicy | null | undefined,
  eligible?: (agent: BotAgent) => boolean
): BotTurnModelPlanResult {
  const own = setupOf(bot.agent, bot.launch)
  const fallbacks = botFallbacks(bot)
  const plan = ((): BotTurnModelPlan => {
    if (policy?.mode === 'pin') {
      const pinned = setupOf(policy.setup.agent, policy.setup.launch)
      const moves = policy.allowFallback === true
      return {
        primary: pinned,
        fallbacks: moves ? normalizeBotFallbacks(pinned.agent, [own, ...fallbacks]) : [],
        automatic: moves && fallbacks.length === 0,
        source: 'pin'
      }
    }
    const [first, ...rest] = policy?.mode === 'allow' ? policy.setups : []
    if (first) {
      const primary = setupOf(first.agent, first.launch)
      return {
        primary,
        fallbacks: normalizeBotFallbacks(primary.agent, rest),
        automatic: false,
        source: 'allow'
      }
    }
    return { primary: own, fallbacks, automatic: fallbacks.length === 0, source: 'bot' }
  })()
  if (!eligible || (plan.source === 'bot' && plan.automatic)) {
    return { ok: true, plan }
  }
  const [primary, ...rest] = [plan.primary, ...plan.fallbacks].filter((setup) =>
    eligible(setup.agent)
  )
  if (!primary) {
    return plan.source === 'bot' ? { ok: true, plan } : { ok: false, reason: 'confined' }
  }
  return { ok: true, plan: { ...plan, primary, fallbacks: rest } }
}

/** What a chain's next candidate is read by on this host now. */
export type BotChainHealth = {
  /** Installed, signed in and able to run chats here. */
  readyAgents: readonly BotAgent[]
  rateLimits: RateLimitState | null | undefined
  /** Refused lately on this host: a spent quota, throttling, an outage, a failed start or sign-in. */
  unavailable: ReadonlySet<string>
  /** Agents with no usage reading that count as signed in (OpenAI Dots). */
  authenticatedAgents?: readonly BotAgent[]
  now: number
}

export type BotChainSkipReason =
  | 'tried'
  | 'not-eligible'
  | 'not-ready'
  | 'unavailable'
  | 'rate-limited'
  | 'signed-out'
  | 'no-headroom'

export type BotChainStep = {
  /** The next setup to run on, with its own model and options; null when the chain is spent. */
  setup: BotAgentSetup | null
  remainingPercent: number | null
  /** The setups passed over on the way, and why. */
  skipped: { agent: BotAgent; reason: BotChainSkipReason }[]
}

/**
 * The first setup of the plan's chain, in order, that can take the turn from `currentAgent`: not
 * the current agent, not tried, eligible, ready here, not refused lately, not limited, signed out
 * or out of headroom by its usage reading. Each agent is tried once, so the walk always ends.
 */
export function nextBotChainSetup(input: {
  plan: Pick<BotTurnModelPlan, 'primary' | 'fallbacks'>
  currentAgent: string
  tried: Iterable<string>
  health: BotChainHealth
  eligible?: (agent: BotAgent) => boolean
}): BotChainStep {
  const { health } = input
  const tried = new Set(input.tried)
  const ready = new Set<string>(health.readyAgents)
  const skipped: BotChainStep['skipped'] = []
  for (const setup of [input.plan.primary, ...input.plan.fallbacks]) {
    const { agent } = setup
    if (agent === input.currentAgent) {
      continue
    }
    const reason = ((): BotChainSkipReason | null => {
      if (tried.has(agent)) {
        return 'tried'
      }
      if (input.eligible && !input.eligible(agent)) {
        return 'not-eligible'
      }
      if (!ready.has(agent)) {
        return 'not-ready'
      }
      if (health.unavailable.has(agent)) {
        return 'unavailable'
      }
      if (isProviderRateLimited(agent, health.rateLimits, health.now)) {
        return 'rate-limited'
      }
      if (!isProviderAuthenticated(agent, health.rateLimits, health.authenticatedAgents)) {
        return 'signed-out'
      }
      const headroom = providerRemainingHeadroomPercent(agent, health.rateLimits, health.now)
      return headroom !== null && headroom <= 0 ? 'no-headroom' : null
    })()
    if (reason) {
      skipped.push({ agent, reason })
      continue
    }
    return {
      setup,
      remainingPercent: providerRemainingHeadroomPercent(agent, health.rateLimits, health.now),
      skipped
    }
  }
  return { setup: null, remainingPercent: null, skipped }
}
