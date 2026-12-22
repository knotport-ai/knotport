// Pre-flight and reactive provider failover for one Bot turn (a DM, a group, Private Mode). The
// turn moves to another agent on a spent quota, on throttling and on an outage (each after the same
// agent's bounded retries), on an account that must sign in again, and on an agent that could not
// start; never on a Stop, a policy refusal, or a failure after the turn's tools may have acted. With
// a plan, it starts on the plan's primary and moves along its chain with each setup's own model.
import type { Bot, BotAgent } from '../../shared/bot-types'
import { botOnSetup, type BotAgentSetup } from '../../shared/bots/bot-agent-setup'
import type { BotTurnModelPlan } from '../../shared/bots/bot-model-chain'
import type {
  BotTurnFailureVerdict,
  ProviderFailoverCause
} from '../../shared/bots/provider-failover'
import {
  classifyBotTurnFailure,
  TRANSIENT_RETRIES_BEFORE_SWITCH,
  TRANSIENT_RETRY_DELAY_MS
} from '../providers/failover/bot-turn-failure-classification'
import {
  throttleBackoffMs,
  THROTTLE_RETRIES_BEFORE_SWITCH
} from '../providers/failover/provider-limit-classification'
import {
  providerLimitLedger,
  type ProviderLimitLedger
} from '../providers/failover/provider-limit-ledger'
import {
  enforcesToolConfinement,
  supportsHardConfinedBotAgent
} from './shared-groups/non-owner-confinement-enforcement'
import type { ResolvedTurnToolPolicy } from './shared-groups/non-owner-tool-policy'

export type ResolveBotTurnFailoverFn = (args: {
  bot: Bot
  currentAgent: BotAgent
  triedProviders: ReadonlySet<BotAgent>
  reason: 'pre-flight' | 'reactive'
  /** The turn's frozen policy: one whose tools are cut off only moves to an agent that can do so. */
  turnPolicy?: ResolvedTurnToolPolicy | null
  /** Why the current agent failed, on a reactive switch. */
  cause?: ProviderFailoverCause
  /** The turn's chain: its fallbacks are walked in order before any automatic pick. */
  plan?: BotTurnModelPlan
}) => Promise<{
  agent: BotAgent
  /** The model and options the next agent runs on; absent, its defaults. */
  launch?: BotAgentSetup['launch']
  notice: string
  cause?: ProviderFailoverCause
} | null>

export type BotTurnFailoverSwitch = {
  fromAgent: BotAgent
  toAgent: BotAgent
  notice: string
  cause: ProviderFailoverCause
}

/** Waits before a same-agent retry; an abort ends the wait early, and the loop then reads the signal. */
function waitBeforeRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function setupOfChoice(choice: {
  agent: BotAgent
  launch?: BotAgentSetup['launch']
}): BotAgentSetup {
  return choice.launch ? { agent: choice.agent, launch: choice.launch } : { agent: choice.agent }
}

/** Remembers a failed agent so new work keeps off it: a quota until its reset, the rest a cooldown. */
function recordTurnFailure(
  ledger: Pick<ProviderLimitLedger, 'record'>,
  agent: BotAgent,
  verdict: BotTurnFailureVerdict
): void {
  switch (verdict.kind) {
    case 'quota':
      ledger.record(agent, 'quota', verdict.resetsAt)
      return
    case 'throttle':
      ledger.record(agent, 'throttle')
      return
    case 'transient':
      ledger.record(agent, 'transient')
      return
    case 'auth':
    case 'start-failed':
      ledger.record(agent, 'start-failed')
  }
}

/**
 * Reusable pre-flight + reactive failover executor for Bot turns (DM, Group, Private Mode).
 * A turn moves to another agent on a spent quota, on throttling and on an outage (each after the
 * same agent's bounded retries), on an account that must sign in again, and on an agent that could
 * not start; never on a Stop, a policy refusal, or a failure after the turn's tools may have acted.
 * Guards against infinite loops with `triedProviders` and strips incompatible model overrides on switch.
 */
export async function executeBotTurnWithFailover<TResult>(args: {
  bot: Bot
  executeTurn: (bot: Bot) => Promise<TResult>
  resolveFailoverProvider?: ResolveBotTurnFailoverFn
  /** The turn's frozen policy: one whose tools are cut off never lands on an agent that can't do so. */
  turnPolicy?: ResolvedTurnToolPolicy | null
  /** Where the turn starts and the chain it may move along; absent, the bot's own agent and launch
   *  with automatic failover. */
  plan?: BotTurnModelPlan
  signal?: AbortSignal
  onSwitched?: (info: BotTurnFailoverSwitch) => void
  /** The wait before a same-agent retry; tests pass their own. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Where the failures seen are remembered: the process ledger unless a test brings its own. */
  ledger?: Pick<ProviderLimitLedger, 'record' | 'succeeded'>
  now?: () => number
}): Promise<{ result: TResult; bot: Bot; switchNotice: string | null }> {
  const triedProviders = new Set<BotAgent>()
  const wait = args.wait ?? waitBeforeRetry
  const ledger = args.ledger ?? providerLimitLedger
  const now = args.now ?? Date.now
  const confined = enforcesToolConfinement(args.turnPolicy)
  // A turn whose tools are cut off only ever runs on an agent that can do so, whatever is offered.
  const takes = (agent: BotAgent): boolean =>
    !triedProviders.has(agent) && (!confined || supportsHardConfinedBotAgent(agent))
  const { plan } = args
  let activeBot = plan ? botOnSetup(args.bot, plan.primary) : args.bot
  let switchNotice: string | null = null
  // The next agent runs on its own model and options, never on the last agent's.
  const switchTo = (setup: BotAgentSetup, notice: string, cause: ProviderFailoverCause): void => {
    const fromAgent = activeBot.agent
    triedProviders.add(fromAgent)
    activeBot = botOnSetup(activeBot, setup)
    switchNotice = notice
    args.onSwitched?.({ fromAgent, toAgent: setup.agent, notice, cause })
  }

  if (args.resolveFailoverProvider && !args.signal?.aborted) {
    const preflight = await args
      .resolveFailoverProvider({
        bot: activeBot,
        currentAgent: activeBot.agent,
        triedProviders,
        reason: 'pre-flight',
        turnPolicy: args.turnPolicy,
        ...(plan ? { plan } : {})
      })
      .catch(() => null)
    if (preflight && preflight.agent !== activeBot.agent && takes(preflight.agent)) {
      switchTo(setupOfChoice(preflight), preflight.notice, preflight.cause ?? 'quota')
    }
  }

  let throttleRetries = 0
  let transientRetries = 0
  while (true) {
    args.signal?.throwIfAborted()
    triedProviders.add(activeBot.agent)
    try {
      const result = await args.executeTurn(activeBot)
      ledger.succeeded(activeBot.agent)
      return { result, bot: activeBot, switchNotice }
    } catch (error) {
      if (!args.resolveFailoverProvider || args.signal?.aborted) {
        throw error
      }
      const verdict = classifyBotTurnFailure(error, now())
      if (!verdict) {
        throw error
      }
      const agent = activeBot.agent
      // Throttling and an outage get the same agent again first, as a Home chat does.
      if (verdict.kind === 'throttle' && throttleRetries < THROTTLE_RETRIES_BEFORE_SWITCH) {
        throttleRetries += 1
        ledger.record(agent, 'throttle')
        await wait(throttleBackoffMs(throttleRetries), args.signal)
        continue
      }
      if (verdict.kind === 'transient' && transientRetries < TRANSIENT_RETRIES_BEFORE_SWITCH) {
        transientRetries += 1
        await wait(TRANSIENT_RETRY_DELAY_MS, args.signal)
        continue
      }
      recordTurnFailure(ledger, agent, verdict)
      const fallback = await args
        .resolveFailoverProvider({
          bot: activeBot,
          currentAgent: agent,
          triedProviders,
          reason: 'reactive',
          turnPolicy: args.turnPolicy,
          cause: verdict.kind,
          ...(plan ? { plan } : {})
        })
        .catch(() => null)
      if (!fallback || !takes(fallback.agent)) {
        throw error
      }
      throttleRetries = 0
      transientRetries = 0
      switchTo(setupOfChoice(fallback), fallback.notice, fallback.cause ?? verdict.kind)
    }
  }
}
