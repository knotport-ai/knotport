// Helpers for desktop shared-group Bot turn runtime: Bot Items port, OpenAI Dots confinement, and approval prompt extraction.
import { createHash } from 'node:crypto'
import { sanitizeChatDisplayTitle } from '../../../shared/agent-status/presentation/internal-turn-xml'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { startBotSession } from '../bot-chat-session'
import { reconcileResumedBotSessionPermissionMode } from '../bot-session-permission-mode'
import { switchBotSessionProviderInPlace } from '../bot-provider-failover'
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
 *  never share an owner-privileged Bot session or its CLI identity. */
export function resolveEffectiveSharedBotSessionId(
  baseSessionId: string,
  policy: ExecuteBotTurnInput['policy']
): string {
  if (!isConfinedTurnPolicy(policy)) {
    return baseSessionId
  }
  const scopeKey = policy.ucpResourceId
    ? `ucp:${policy.ucpResourceId}:${policy.requesterAccountId}`
    : `peer:${policy.requesterAccountId}`
  const suffix = createHash('sha256').update(scopeKey).digest('hex').slice(0, 12)
  return `${baseSessionId}-confined-${suffix}`
}

/** Fail-closed session identity and Remote MCP attachment for an OpenAI Dot shared-group turn. */
export function resolveOpenAiDotsSharedTurnLaunchOptions(
  baseSessionId: string,
  bot: Pick<Bot, 'agent' | 'remoteBot'>,
  policy: ExecuteBotTurnInput['policy']
): OpenAiDotsSharedTurnLaunchOptions {
  const sessionId = resolveEffectiveSharedBotSessionId(baseSessionId, policy)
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
    ensureConfinedSandboxCwd(confinedPolicy)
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
    await startBotSession(runtime, input.bot, {
      sessionId: effectiveSessionId,
      background: true,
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
  if (fullHost && existingRecord && existingRecord.provider !== input.bot.agent) {
    await switchBotSessionProviderInPlace(runtime, fullHost, {
      botId: input.bot.id,
      sessionId: effectiveSessionId,
      fromAgent: existingRecord.provider,
      targetAgent: input.bot.agent,
      whenBusy: 'stop'
    })
  }
  if (fullHost && existingRecord) {
    await reconcileResumedBotSessionPermissionMode({
      runtime,
      host: fullHost,
      bot: input.bot,
      sessionId: effectiveSessionId,
      confined: Boolean(confinedPolicy || dotLaunch.confined)
    }).catch(() => undefined)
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
