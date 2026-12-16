// Runtime provider health detection and automatic failover for Bots across direct chats,
// Home Chats, 1:1 DMs, unified groups, and Private Mode when a provider hits its usage limit.
import { isBotAgent, type Bot, type BotAgent } from '../../shared/bot-types'
import { providerLimitLedger } from '../providers/failover/provider-limit-ledger'
import { botAgentChoices } from '../../shared/bots/bot-agent-choices'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import {
  formatProviderFailoverNotice,
  isAutoSwitchProviderOnLimitEnabled,
  isProviderRateLimited,
  isUsageLimitError,
  selectHealthyFallbackProvider
} from '../../shared/bots/provider-failover'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { switchProviderFields } from '../native-chat/agent-session-wire/operations/structured-agent-session-idle-switch'
import { writeStructuredAgentSessionKnotportNote } from '../native-chat/agent-session-wire/structured-agent-session-knotport-note'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { hostBotAgentMenu } from '../runtime/rpc/methods/bots-agent-choices'
import { requestStructuredAgentSessionSwitch } from '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request'
import { requireStructuredHost } from './bot-structured-host'

const READY_AGENTS_CACHE_TTL_MS = 15_000

type ReadyAgentsCacheEntry = {
  agents: BotAgent[]
  fetchedAt: number
}

const readyAgentsCache = new WeakMap<KnotportRuntimeService, ReadyAgentsCacheEntry>()

export type BotProviderFailoverChoice = {
  agent: BotAgent
  remainingPercent: number | null
  reason: 'pre-flight' | 'reactive'
  notice: string
}

export type ResolveBotTurnFailoverFn = (args: {
  bot: Bot
  currentAgent: BotAgent
  triedProviders: ReadonlySet<BotAgent>
  reason: 'pre-flight' | 'reactive'
}) => Promise<{ agent: BotAgent; notice: string } | null>

/** The agents this host runs chats on now: installed, signed in, ready (cached briefly). */
export async function readReadyBotAgents(runtime: KnotportRuntimeService): Promise<BotAgent[]> {
  const cached = readyAgentsCache.get(runtime)
  const now = Date.now()
  if (cached && now - cached.fetchedAt < READY_AGENTS_CACHE_TTL_MS) {
    return cached.agents
  }
  const model = await hostBotAgentMenu(runtime)
  const agents = botAgentChoices(model, undefined, true)
  readyAgentsCache.set(runtime, { agents, fetchedAt: now })
  return agents
}

export function clearReadyBotAgentsCache(runtime?: KnotportRuntimeService): void {
  if (runtime) {
    readyAgentsCache.delete(runtime)
  }
}

/**
 * Resolves a healthy fallback provider for a Bot when `autoSwitchProviderOnLimit` is ON
 * and the current provider is rate-limited (or `forceSwitch` is set after a live limit error).
 */
export async function resolveBotFailoverProvider(
  runtime: KnotportRuntimeService,
  args: {
    currentAgent: BotAgent
    excludeAgents?: ReadonlySet<BotAgent> | readonly BotAgent[]
    forceSwitch?: boolean
    now?: number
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
  const readyAgents = await readReadyBotAgents(runtime).catch(() => [])
  const fallback = selectHealthyFallbackProvider({
    currentAgent: args.currentAgent,
    readyAgents,
    rateLimits,
    excludeAgents: [
      ...(args.excludeAgents ?? []),
      ...providerLimitLedger.unavailableAgents()
    ].filter(isBotAgent),
    forceSwitch: args.forceSwitch || seen !== undefined,
    authenticatedAgents: readyAgents.filter((agent) => agent === 'openai-dots'),
    now
  })
  if (!fallback) {
    return null
  }
  return {
    ...fallback,
    notice: formatProviderFailoverNotice(args.currentAgent, fallback.agent, seen?.reason ?? 'quota')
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
    /** Told why an idle-only attempt was refused, so its caller can say so. */
    onRefused?: (message: string) => void
  }
): Promise<boolean> {
  const record = host.deps.store.getRecord(args.sessionId)
  if (!record || record.provider === args.targetAgent) {
    return record?.provider === args.targetAgent
  }
  if (record.provider !== args.fromAgent) {
    return false
  }
  const whenBusy = args.whenBusy ?? 'after-turn'
  const fields = {
    agent: args.targetAgent,
    idleOnly: true as const,
    ...(whenBusy === 'idle' ? {} : { whenBusy }),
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
 * Persists the Bot's failover to `targetAgent` (clearing incompatible model overrides)
 * and switches the active session and owner Home Chat if they are on the exhausted provider.
 */
export async function applyBotProviderFailover(
  runtime: KnotportRuntimeService,
  args: {
    bot: Bot
    fromAgent: BotAgent
    targetAgent: BotAgent
    notice: string
    sessionId?: string
    host?: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel' | 'conversation'>
    whenBusy?: 'after-turn' | 'stop'
  }
): Promise<{ bot: Bot; agent: BotAgent; notice: string }> {
  let updatedBot = args.bot
  if (args.bot.agent !== args.targetAgent || args.bot.launch !== undefined) {
    updatedBot = await runtime.bots
      .update(args.bot.id, { agent: args.targetAgent, launch: null })
      .catch(() => botOnSetup(args.bot, { agent: args.targetAgent }))
  }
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
        whenBusy: args.whenBusy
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
  const choice = await resolveBotFailoverProvider(runtime, {
    currentAgent: args.currentAgent,
    excludeAgents: args.excludeAgents,
    forceSwitch: args.forceSwitch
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
    notice: choice.notice,
    sessionId: args.sessionId,
    host: args.host,
    whenBusy: args.whenBusy
  })
}

/**
 * Reusable pre-flight + reactive failover executor for Bot turns (DM, Group, Private Mode).
 * Guards against infinite loops with `triedProviders` and strips incompatible model overrides on switch.
 */
export async function executeBotTurnWithFailover<TResult>(args: {
  bot: Bot
  executeTurn: (bot: Bot) => Promise<TResult>
  resolveFailoverProvider?: ResolveBotTurnFailoverFn
  signal?: AbortSignal
  onSwitched?: (info: { fromAgent: BotAgent; toAgent: BotAgent; notice: string }) => void
}): Promise<{ result: TResult; bot: Bot; switchNotice: string | null }> {
  const triedProviders = new Set<BotAgent>()
  let activeBot = args.bot
  let switchNotice: string | null = null

  if (args.resolveFailoverProvider && !args.signal?.aborted) {
    const preflight = await args
      .resolveFailoverProvider({
        bot: activeBot,
        currentAgent: activeBot.agent,
        triedProviders,
        reason: 'pre-flight'
      })
      .catch(() => null)
    if (preflight && preflight.agent !== activeBot.agent && !triedProviders.has(preflight.agent)) {
      const fromAgent = activeBot.agent
      triedProviders.add(fromAgent)
      activeBot = botOnSetup(activeBot, { agent: preflight.agent })
      switchNotice = preflight.notice
      args.onSwitched?.({ fromAgent, toAgent: preflight.agent, notice: preflight.notice })
    }
  }

  while (true) {
    args.signal?.throwIfAborted()
    triedProviders.add(activeBot.agent)
    try {
      const result = await args.executeTurn(activeBot)
      return { result, bot: activeBot, switchNotice }
    } catch (error) {
      if (!args.resolveFailoverProvider || args.signal?.aborted || !isUsageLimitError(error)) {
        throw error
      }
      const fallback = await args
        .resolveFailoverProvider({
          bot: activeBot,
          currentAgent: activeBot.agent,
          triedProviders,
          reason: 'reactive'
        })
        .catch(() => null)
      if (!fallback || triedProviders.has(fallback.agent)) {
        throw error
      }
      const fromAgent = activeBot.agent
      activeBot = botOnSetup(activeBot, { agent: fallback.agent })
      switchNotice = fallback.notice
      args.onSwitched?.({ fromAgent, toAgent: fallback.agent, notice: fallback.notice })
    }
  }
}
