// Runtime provider health detection and automatic failover for Bots across direct chats,
// Home Chats, 1:1 DMs, unified groups, and Private Mode when a provider hits its usage limit.
import { isBotAgent, type Bot, type BotAgent } from '../../shared/bot-types'
import { providerLimitLedger } from '../providers/failover/provider-limit-ledger'
import { botOnSetup, type BotAgentSetup } from '../../shared/bots/bot-agent-setup'
import { botLaunchSeedOptions } from '../../shared/bots/bot-launch'
import {
  hasBotFallbacks,
  nextBotChainSetup,
  planBotTurnModels,
  type BotTurnModelPlan
} from '../../shared/bots/bot-model-chain'
import {
  formatProviderFailoverNotice,
  isAutoSwitchProviderOnLimitEnabled,
  isProviderRateLimited,
  selectHealthyFallbackProvider,
  type ProviderFailoverCause
} from '../../shared/bots/provider-failover'
import { formatUsageLimitResetClock } from '../../shared/agent-session/failures/agent-session-usage-limit'
import {
  enforcesToolConfinement,
  supportsHardConfinedBotAgent
} from './shared-groups/non-owner-confinement-enforcement'
import type { ResolvedTurnToolPolicy } from './shared-groups/non-owner-tool-policy'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { switchProviderFields } from '../native-chat/agent-session-wire/operations/structured-agent-session-idle-switch'
import { writeStructuredAgentSessionKnotportNote } from '../native-chat/agent-session-wire/structured-agent-session-knotport-note'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { requestStructuredAgentSessionSwitch } from '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request'
import { requireStructuredHost } from './bot-structured-host'
import { readReadyBotAgents } from './bot-ready-agents'
export { readReadyBotAgents, clearReadyBotAgentsCache } from './bot-ready-agents'
// The turn executor lives beside this module; callers that reach it through here keep working.
export {
  executeBotTurnWithFailover,
  type BotTurnFailoverSwitch,
  type ResolveBotTurnFailoverFn
} from './bot-turn-failover'

export type BotProviderFailoverChoice = {
  agent: BotAgent
  /** The model and options the chain picked for `agent`; absent on an automatic pick. */
  launch?: BotAgentSetup['launch']
  remainingPercent: number | null
  reason: 'pre-flight' | 'reactive'
  /** Why the current agent is left: what the caller saw fail, else what this host saw it refuse. */
  cause: ProviderFailoverCause
  notice: string
}

/**
 * Resolves a healthy fallback provider for a Bot when `autoSwitchProviderOnLimit` is ON
 * and the current provider is rate-limited (or `forceSwitch` is set after a live limit error).
 * A plan's chain is walked in order first, each setup keeping its own model and options; only a
 * plan without configured fallbacks (or no plan) then picks any ready agent, most headroom first.
 * A turn whose tools are cut off (`enforcesToolConfinement`) only moves to an agent that can do so.
 */
export async function resolveBotFailoverProvider(
  runtime: KnotportRuntimeService,
  args: {
    currentAgent: BotAgent
    excludeAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
    forceSwitch?: boolean
    now?: number
    turnPolicy?: ResolvedTurnToolPolicy | null
    cause?: ProviderFailoverCause
    /** The ordered chain to walk; absent, an automatic pick as before. */
    plan?: Pick<BotTurnModelPlan, 'primary' | 'fallbacks' | 'automatic'>
  }
): Promise<BotProviderFailoverChoice | null> {
  const settings = runtime.requireStore().getSettings()
  if (!isAutoSwitchProviderOnLimitEnabled(settings)) {
    return null
  }
  const rateLimits = await runtime
    .getUsageRateLimits?.()
    ?.getState()
    .catch(() => null)
  const now = args.now ?? Date.now()
  // A limit a chat already hit here counts even before the usage reading shows it.
  const seen = providerLimitLedger.get(args.currentAgent)
  if (!args.forceSwitch && !seen && !isProviderRateLimited(args.currentAgent, rateLimits, now)) {
    return null
  }
  const confined = enforcesToolConfinement(args.turnPolicy)
  const readyAgents = (await readReadyBotAgents(runtime).catch(() => [])).filter(
    (agent) => !confined || supportsHardConfinedBotAgent(agent)
  )
  const authenticatedAgents = readyAgents.filter((agent) => agent === 'openai-dots')
  const unavailable = providerLimitLedger.unavailableAgents()
  const step = args.plan
    ? nextBotChainSetup({
        plan: args.plan,
        currentAgent: args.currentAgent,
        tried: [...(args.excludeAgents ?? [])],
        health: { readyAgents, rateLimits, unavailable, authenticatedAgents, now },
        ...(confined ? { eligible: supportsHardConfinedBotAgent } : {})
      })
    : null
  const fallback: Omit<BotProviderFailoverChoice, 'cause' | 'notice'> | null = step?.setup
    ? {
        agent: step.setup.agent,
        ...(step.setup.launch ? { launch: step.setup.launch } : {}),
        remainingPercent: step.remainingPercent,
        reason: args.forceSwitch ? 'reactive' : 'pre-flight'
      }
    : !args.plan || args.plan.automatic
      ? selectHealthyFallbackProvider({
          currentAgent: args.currentAgent,
          readyAgents,
          rateLimits,
          excludeAgents: [...(args.excludeAgents ?? []), ...unavailable].filter(isBotAgent),
          forceSwitch: args.forceSwitch || seen !== undefined,
          authenticatedAgents,
          now
        })
      : null
  if (!fallback) {
    return null
  }
  const cause: ProviderFailoverCause = args.cause ?? seen?.reason ?? 'quota'
  const resetsAt = cause === 'quota' ? seen?.resetsAt : undefined
  return {
    ...fallback,
    cause,
    notice: formatProviderFailoverNotice(
      args.currentAgent,
      fallback.agent,
      cause,
      resetsAt !== undefined
        ? formatUsageLimitResetClock(resetsAt, now, undefined, { short: true })
        : undefined
    )
  }
}

/**
 * Switches a structured agent session in place to `targetAgent` with clean default options
 * (stripping incompatible provider-specific model/effort overrides) and records a subtle status notice.
 */
export async function switchBotSessionProviderInPlace(
  runtime: KnotportRuntimeService,
  host: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel' | 'conversation'>,
  args: {
    botId: string
    sessionId: string
    fromAgent: string
    targetAgent: BotAgent
    notice?: string
    /** `idle`: refused unless the chat is idle now, so nothing is staged behind a settling turn. */
    whenBusy?: 'after-turn' | 'stop' | 'idle'
    /** A worker's own caller; a bot's chats switch as the bot. */
    callerKey?: string
    /** Kept across the switch, where the target supports it (a worker keeps its granted mode). */
    permissionMode?: string
    /** The model and options the target runs on (a fallback's own); absent, its defaults. */
    options?: Readonly<Record<string, string>>
    /** Applies `options` even when the session already runs on the target agent: a pick of another
     *  model or effort for the same agent. */
    reapplyOptions?: boolean
    /** Told why an idle-only attempt was refused, so its caller can say so. */
    onRefused?: (message: string) => void
  }
): Promise<boolean> {
  const record = host.deps.store.getRecord(args.sessionId)
  if (!record) {
    return false
  }
  if (record.provider === args.targetAgent && !(args.reapplyOptions && args.options)) {
    return true
  }
  if (record.provider !== args.fromAgent) {
    return false
  }
  const whenBusy = args.whenBusy ?? 'after-turn'
  const fields = {
    agent: args.targetAgent,
    idleOnly: true as const,
    ...(whenBusy === 'idle' ? {} : { whenBusy }),
    ...(args.options && Object.keys(args.options).length > 0 ? { options: args.options } : {}),
    ...(args.permissionMode ? { permissionMode: args.permissionMode } : {})
  }
  const switched = await requestStructuredAgentSessionSwitch(
    runtime,
    host,
    { callerKey: args.callerKey ?? `bot:${args.botId}` },
    {
      ...fields,
      envelope: {
        sessionId: args.sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: record.lease.runtimeFence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.switchProvider',
          sessionId: args.sessionId,
          fields: switchProviderFields(fields)
        })
      }
    }
  )
  // A failover attempt is retried by its caller while the chat settles.
  if (!switched.ok && args.onRefused) {
    args.onRefused?.(switched.refusal.message)
    return false
  }
  if (!switched.ok) {
    console.warn(`[bots] auto-failover session switch refused: ${switched.refusal.message}`, {
      botId: args.botId,
      sessionId: args.sessionId,
      fromAgent: args.fromAgent,
      targetAgent: args.targetAgent
    })
    return false
  }
  // A failover switch staged behind work says so itself; its notice waits for the commit.
  if (
    args.notice &&
    switched.value.applied !== 'unchanged' &&
    switched.value.applied !== 'pending'
  ) {
    providerLimitLedger.switched(args.fromAgent)
    const noteId = `auto-provider-failover:${Date.now()}:${args.targetAgent}`
    await writeStructuredAgentSessionKnotportNote(host, args.sessionId, noteId, {
      kind: 'status',
      text: args.notice,
      tone: 'notice',
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
    }).catch(() => undefined)
  }
  return true
}

/**
 * Moves the Bot's chats off an exhausted provider. A bot without fallbacks saves `targetAgent` as
 * its agent (clearing incompatible model overrides), as it always has. A bot with an ordered chain
 * keeps it as its owner set it: only its chats move, each onto the target's own model and options.
 * Switches the active session and owner Home Chat if they are on the exhausted provider.
 */
export async function applyBotProviderFailover(
  runtime: KnotportRuntimeService,
  args: {
    bot: Bot
    fromAgent: BotAgent
    targetAgent: BotAgent
    /** The target's own model and options, from the bot's chain. */
    targetLaunch?: BotAgentSetup['launch']
    notice: string
    sessionId?: string
    host?: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel' | 'conversation'>
    whenBusy?: 'after-turn' | 'stop'
    /** Saves the target as the bot's agent even when it has a chain (a stranded cloud agent). */
    replacePrimary?: boolean
  }
): Promise<{ bot: Bot; agent: BotAgent; notice: string }> {
  let updatedBot = args.bot
  if (hasBotFallbacks(args.bot) && !args.replacePrimary) {
    updatedBot = botOnSetup(
      args.bot,
      args.targetLaunch
        ? { agent: args.targetAgent, launch: args.targetLaunch }
        : { agent: args.targetAgent }
    )
  } else if (args.bot.agent !== args.targetAgent || args.bot.launch !== undefined) {
    updatedBot = await runtime.bots
      .update(args.bot.id, { agent: args.targetAgent, launch: null })
      .catch(() => botOnSetup(args.bot, { agent: args.targetAgent }))
  }
  const options = botLaunchSeedOptions(updatedBot.launch)
  const host = args.host ?? (await requireStructuredHost(runtime).catch(() => null))
  if (host) {
    const sessionsToSwitch = new Set<string>()
    if (args.sessionId) {
      sessionsToSwitch.add(args.sessionId)
    }
    if (updatedBot.chatSessionId) {
      const homeRecord = host.deps.store.getRecord(updatedBot.chatSessionId)
      if (homeRecord && homeRecord.provider === args.fromAgent) {
        sessionsToSwitch.add(updatedBot.chatSessionId)
      }
    }
    for (const sid of sessionsToSwitch) {
      await switchBotSessionProviderInPlace(runtime, host, {
        botId: updatedBot.id,
        sessionId: sid,
        fromAgent: args.fromAgent,
        targetAgent: args.targetAgent,
        notice: args.notice,
        whenBusy: args.whenBusy,
        ...(options ? { options } : {})
      })
    }
  }
  return { bot: updatedBot, agent: args.targetAgent, notice: args.notice }
}

/** Resolves and applies automatic provider failover for a Bot; returns null if disabled or no healthy fallback exists. */
export async function resolveAndApplyBotProviderFailover(
  runtime: KnotportRuntimeService,
  args: {
    bot: Bot
    currentAgent: BotAgent
    excludeAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
    forceSwitch?: boolean
    sessionId?: string
    host?: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel' | 'conversation'>
    whenBusy?: 'after-turn' | 'stop'
  }
): Promise<{ bot: Bot; agent: BotAgent; notice: string } | null> {
  // A bot with an ordered chain walks it; one without keeps the automatic pick.
  const planned = hasBotFallbacks(args.bot) ? planBotTurnModels(args.bot, null) : null
  const choice = await resolveBotFailoverProvider(runtime, {
    currentAgent: args.currentAgent,
    excludeAgents: args.excludeAgents,
    forceSwitch: args.forceSwitch,
    ...(planned?.ok ? { plan: planned.plan } : {})
  })
  if (!choice) {
    return null
  }
  if (
    args.sessionId &&
    args.host &&
    args.host.deps.store.getRecord(args.sessionId)?.provider !== args.currentAgent
  ) {
    return null
  }
  return applyBotProviderFailover(runtime, {
    bot: args.bot,
    fromAgent: args.currentAgent,
    targetAgent: choice.agent,
    ...(choice.launch ? { targetLaunch: choice.launch } : {}),
    notice: choice.notice,
    sessionId: args.sessionId,
    host: args.host,
    whenBusy: args.whenBusy
  })
}
