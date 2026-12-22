// Helpers for desktop shared-group Bot turn runtime: Bot Items port, OpenAI Dots confinement, and approval prompt extraction.
import { createHash } from 'node:crypto'
import { sanitizeChatDisplayTitle } from '../../../shared/agent-status/presentation/internal-turn-xml'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { botLaunchSeedOptions } from '../../../shared/bots/bot-launch'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { startBotSession } from '../bot-chat-session'
import { switchBotSessionProviderInPlace } from '../bot-provider-failover'
import { supportedStructuredSeedOptions } from '../../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { requireStructuredHost } from '../bot-structured-host'
import {
  assertConfinedBotAgentSupported,
  ensureConfinedSandboxCwd,
  isConfinedTurnPolicy
} from './non-owner-tool-policy'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'

export type OpenAiDotsSharedTurnLaunchOptions = {
  sessionId: string
  confined: boolean
  attachKnotportMcp: boolean
}

export { createRuntimeBotItemsPort } from './people-bot-items-port'

/** Derives an isolated structured session ID for confined non-owner / UCP turns so untrusted peers
 *  never share an owner-privileged Bot session or its CLI identity. A confined session is one
 *  agent's: a turn that fails over starts afresh on the next agent's own confined session, never
 *  carrying the first agent's raw session state along. */
export function resolveEffectiveSharedBotSessionId(
  baseSessionId: string,
  policy: ExecuteBotTurnInput['policy'],
  agent: string
): string {
  if (!isConfinedTurnPolicy(policy)) {
    return baseSessionId
  }
  const scopeKey = policy.ucpResourceId
    ? `ucp:${policy.ucpResourceId}:${policy.requesterAccountId}`
    : `peer:${policy.requesterAccountId}`
  // A discussion remembers itself and nothing else: none of the peer's other turns, and no other one.
  const discussionKey = policy.discussionId ? `:discussion:${policy.discussionId}` : ''
  const suffix = createHash('sha256')
    .update(`${scopeKey}:agent:${agent}${discussionKey}`)
    .digest('hex')
    .slice(0, 12)
  return `${baseSessionId}-confined-${suffix}`
}

/** Fail-closed session identity and Remote MCP attachment for an OpenAI Dot shared-group turn. */
export function resolveOpenAiDotsSharedTurnLaunchOptions(
  baseSessionId: string,
  bot: Pick<Bot, 'agent' | 'remoteBot'>,
  policy: ExecuteBotTurnInput['policy']
): OpenAiDotsSharedTurnLaunchOptions {
  const sessionId = resolveEffectiveSharedBotSessionId(baseSessionId, policy, bot.agent)
  const confined = isConfinedTurnPolicy(policy)
  const attachKnotportMcp =
    !confined && bot.agent === 'openai-dots' && bot.remoteBot?.attachKnotportMcp === true
  return { sessionId, confined, attachKnotportMcp }
}

/** Extracts user-facing question/context for group owner-approval bridging from a journal prompt item. */
export function approvalPromptDetails(item: AgentJournalRenderItem | undefined): {
  question: string
  context?: string
} {
  if (item?.body.kind === 'approval') {
    const question = item.body.title.trim() || `Approve tool: ${item.body.toolName}`
    const detail = item.body.detail?.trim()
    return detail ? { question, context: detail } : { question }
  }
  if (item?.body.kind === 'question') {
    const first = item.body.questions?.[0]?.question?.trim()
    return { question: first || 'Waiting for owner approval' }
  }
  return { question: 'Waiting for owner approval' }
}

/** Ensures the structured Bot session exists and matches the current turn's provider, name, and policy. */
export async function ensureSharedBotTurnSession(args: {
  runtime: KnotportRuntimeService
  chat: Pick<ConversationChat, 'deps'>
  input: ExecuteBotTurnInput
  effectiveSessionId: string
  dotLaunch: OpenAiDotsSharedTurnLaunchOptions
}): Promise<void> {
  const { runtime, chat, input, effectiveSessionId, dotLaunch } = args
  const confinedPolicy = isConfinedTurnPolicy(input.policy) ? input.policy : null
  if (confinedPolicy) {
    assertConfinedBotAgentSupported(input.bot.agent, confinedPolicy)
    await ensureConfinedSandboxCwd(confinedPolicy)
    runtime.setSessionConfinementPolicy?.(effectiveSessionId, confinedPolicy)
  }
  const openAiDotsLaunch = {
    confined: dotLaunch.confined,
    attachKnotportMcp: dotLaunch.attachKnotportMcp
  }
  const actsForRecord = { actsFor: [...input.policy.actsFor] }
  const userConversationName =
    sanitizeChatDisplayTitle(input.conversationTitle) ??
    (input.conversationKind === 'direct' ? 'Direct message' : 'Group chat')

  if (!chat.deps.store.getConversation(effectiveSessionId)) {
    // The turn's runner already decided failover for this turn alone: the start never re-decides
    // it, so a group or DM turn never writes another agent into the bot itself.
    await startBotSession(runtime, input.bot, {
      sessionId: effectiveSessionId,
      background: true,
      scoped: true,
      actsFor: actsForRecord,
      confined: dotLaunch.confined,
      ...(confinedPolicy ? { turnPolicy: confinedPolicy } : {}),
      openAiDotsLaunch,
      userConversationName
    })
    return
  }

  const fullHost = await requireStructuredHost(runtime).catch(() => null)
  const existingRecord = fullHost?.deps.store.getRecord(effectiveSessionId)
  // The turn's setup brings its own model and options (a fallback's, or a conversation's pick).
  const picked = botLaunchSeedOptions(input.bot.launch)
  // Only what the agent offers, as a new session starts with, so a dropped option never re-applies.
  const supported = picked ? supportedStructuredSeedOptions(input.bot.agent, picked) : {}
  const launchOptions = Object.keys(supported).length > 0 ? supported : undefined
  if (fullHost && existingRecord && existingRecord.provider !== input.bot.agent) {
    if (confinedPolicy) {
      // A confined session belongs to one agent; its raw state never moves to another in place.
      throw new Error(
        `Confined Bot session "${effectiveSessionId}" runs on "${existingRecord.provider}", not "${input.bot.agent}"; a confined turn never switches a session's provider in place.`
      )
    }
    await switchBotSessionProviderInPlace(runtime, fullHost, {
      botId: input.bot.id,
      sessionId: effectiveSessionId,
      fromAgent: existingRecord.provider,
      targetAgent: input.bot.agent,
      whenBusy: 'stop',
      ...(launchOptions ? { options: launchOptions } : {})
    })
  } else if (
    fullHost &&
    existingRecord &&
    launchOptions &&
    Object.entries(launchOptions).some(([key, value]) => existingRecord.options?.[key] !== value)
  ) {
    // Same agent, another model or effort picked since the session started: it runs on the pick.
    await switchBotSessionProviderInPlace(runtime, fullHost, {
      botId: input.bot.id,
      sessionId: effectiveSessionId,
      fromAgent: input.bot.agent,
      targetAgent: input.bot.agent,
      whenBusy: 'stop',
      options: launchOptions,
      reapplyOptions: true
    })
  }
  if (fullHost && existingRecord && !sanitizeChatDisplayTitle(existingRecord.conversationName)) {
    await fullHost
      .setUserConversationName(effectiveSessionId, userConversationName, 'rename')
      .catch(() => undefined)
  }
  // Keep recorded actsFor and OpenAI Dots confinement aligned with the turn's frozen policy.
  runtime.getOrchestrationDb().recordBotConversationActsFor(effectiveSessionId, actsForRecord)
  runtime.setOpenAiDotsSessionLaunchOptions?.(effectiveSessionId, openAiDotsLaunch)
}
