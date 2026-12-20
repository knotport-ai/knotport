// Offline own-Bot turn execution for unified groups and 1:1 People DMs when disconnected.
import type { Bot } from '../../../shared/bot-types'
import { resolveDeliverableBotReply } from '../../../shared/bot-quiet-result'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import {
  ServerMessageIdSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import { buildThreadMessageMetadata } from '../../../shared/conversations/message-thread'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import type { TurnItemState } from './shared-group-bot-claimed-run'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import {
  buildSharedConversationTurnPrompt,
  deterministicOfflineReplyMessageId
} from './shared-group-bot-turn-prompt'
import type {
  BotTurnCallbacks,
  OfflineOwnBotTurnInput,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import { deterministicLocalOwnerRunId } from './shared-group-bot-local-dedup'
import { executeBotTurnWithFailover } from '../bot-turn-failover'
import { sharedTurnModelPlan } from './non-owner-confinement-enforcement'

export async function executeOfflineOwnBotTurn(args: {
  input: OfflineOwnBotTurnInput
  bot: Bot
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  ensureMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
  makeTurnCallbacks: (botId: BotId, sessionId: string, itemState: TurnItemState) => BotTurnCallbacks
}): Promise<{ clientMessageId: ClientMessageId; replyText: string; itemUid: string | null }> {
  const { input, bot, deps, projector } = args
  const triggerMessageId = ServerMessageIdSchema.parse(input.triggerClientMessageId)
  const localRunId = deterministicLocalOwnerRunId(
    input.conversationId,
    input.triggerClientMessageId,
    input.botId
  )
  const frozenIdentity: AgentRunFrozenIdentity = {
    conversation_id: input.conversationId,
    trigger_message_id: triggerMessageId,
    trigger_message_sequence: 0,
    bot_id: input.botId,
    owner_account_id: input.ownerAccountId,
    requester_account_id: input.ownerAccountId,
    requester_display_name: '',
    is_owner_request: true,
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false
  }
  deps.localRunLifecycle?.onStart({
    runId: localRunId,
    conversationId: input.conversationId,
    botId: input.botId,
    ownerAccountId: input.ownerAccountId,
    triggerMessageId,
    threadId: input.triggerThread?.id ?? null
  })
  const policy = resolveTurnToolPolicy(frozenIdentity, {
    ownerCwd: bot.folder,
    ...deps.policyOptions?.(bot)
  })
  const sessionId = await args.ensureMemberSessionId(input.conversationId, input.botId)
  let itemUid: string | null = null
  let pendingItemCreate: Promise<string | null> | null = null
  const ensureRunItem = (): Promise<string | null> => {
    if (itemUid) {
      return Promise.resolve(itemUid)
    }
    if (!projector) {
      return Promise.resolve(null)
    }
    if (!pendingItemCreate) {
      pendingItemCreate = projector
        .startRunItem({
          botId: input.botId,
          sessionId,
          conversationId: input.conversationId,
          conversationKind: input.conversationKind,
          conversationTitle: input.conversationTitle,
          triggerText: input.triggerText,
          policy
        })
        .then((uid) => {
          itemUid = uid
          return uid
        })
        .finally(() => {
          pendingItemCreate = null
        })
    }
    return pendingItemCreate
  }
  const itemState: TurnItemState = {
    getItemUid: () => itemUid,
    ensureItemUid: ensureRunItem
  }
  const memoryScope = deps.resolveConversationScope
    ? await deps
        .resolveConversationScope({
          conversationId: input.conversationId,
          conversationKind: input.conversationKind,
          scopeId: input.scopeId,
          title: input.conversationTitle
        })
        .catch(() => null)
    : null
  const prompt = buildSharedConversationTurnPrompt({
    conversationKind: input.conversationKind,
    conversationTitle: input.conversationTitle,
    botName: bot.name,
    frozenIdentity,
    policy,
    triggerText: input.triggerText,
    recentMessages: input.recentMessages,
    memoryScope,
    peerBots: input.peerBots
  })
  let outcome: 'completed' | 'quiet' | 'failed' = 'failed'
  try {
    const baseCallbacks = args.makeTurnCallbacks(input.botId, sessionId, itemState)
    const turnCallbacks: BotTurnCallbacks = {
      ...baseCallbacks,
      onStepEvent: (event) => {
        baseCallbacks.onStepEvent(event)
        deps.localRunLifecycle?.onStep(localRunId, event)
      }
    }
    const { result } = await executeBotTurnWithFailover({
      bot,
      plan: sharedTurnModelPlan(bot, policy, input.conversationId, deps.resolveModelPolicy),
      resolveFailoverProvider: deps.resolveFailoverProvider,
      turnPolicy: policy,
      onSwitched: ({ fromAgent, toAgent, notice, cause }) => {
        deps.onProviderSwitched?.({
          botId: input.botId,
          fromAgent,
          toAgent,
          notice,
          cause,
          conversationId: input.conversationId,
          conversationKind: input.conversationKind,
          conversationTitle: input.conversationTitle
        })
      },
      executeTurn: (effectiveBot) =>
        deps.executeTurn({
          bot: effectiveBot,
          sessionId,
          conversationId: input.conversationId,
          conversationKind: input.conversationKind,
          conversationTitle: input.conversationTitle,
          runId: localRunId,
          triggerMessageId: input.triggerClientMessageId,
          threadId: input.triggerThread?.id,
          prompt,
          policy,
          joinedIn: false,
          memoryScope,
          signal: new AbortController().signal,
          callbacks: turnCallbacks
        })
    })
    const replyText = resolveDeliverableBotReply(result.replyText)
    const clientMessageId = deterministicOfflineReplyMessageId(
      input.conversationId,
      input.triggerClientMessageId,
      input.botId
    )
    if (!replyText) {
      outcome = 'quiet'
      if (projector && itemUid) {
        await projector.cancelItem({
          itemUid,
          botId: input.botId,
          sessionId,
          reason: 'Quiet turn (no reply needed)',
          policy
        })
      }
      return { clientMessageId, replyText: '', itemUid }
    }
    if (projector && itemUid) {
      await projector.completeDone({
        itemUid,
        botId: input.botId,
        sessionId,
        summary: replyText,
        policy
      })
    }
    // Which provider answered, and why it changed, stays with the owner: never sent with the reply.
    const baseMetadata: Record<string, unknown> = {
      offline_own_bot_reply: true,
      answers_client_message_id: input.triggerClientMessageId
    }
    await deps.enqueueOfflineBotReply?.({
      conversationId: input.conversationId,
      clientMessageId,
      senderBotId: input.botId,
      body: replyText,
      metadata: input.triggerThread
        ? buildThreadMessageMetadata(input.triggerThread, baseMetadata)
        : baseMetadata
    })
    outcome = 'completed'
    return { clientMessageId, replyText, itemUid }
  } catch (error) {
    outcome = 'failed'
    if (projector && itemUid) {
      await projector
        .cancelItem({
          itemUid,
          botId: input.botId,
          sessionId,
          reason: error instanceof Error ? error.message : 'Run failed',
          policy
        })
        .catch(() => undefined)
    }
    throw error
  } finally {
    deps.localRunLifecycle?.onEnd({
      runId: localRunId,
      conversationId: input.conversationId,
      botId: input.botId,
      ownerAccountId: input.ownerAccountId,
      triggerMessageId,
      outcome
    })
  }
}
