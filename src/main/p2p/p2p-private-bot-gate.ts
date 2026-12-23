// Pre-execution non-owner approval gate, Bot Item projection, and reply delivery helpers for P2P Private Mode.
import type { Bot } from '../../shared/bot-types'
import type { BotConversationModelPolicy } from '../../shared/bots/bot-model-chain'
import { BotIdSchema } from '../../shared/conversations/chat-view'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pBotAvatarDescriptor } from '../../shared/p2p/p2p-wire'
import type { BotTurnFailoverSwitch, ResolveBotTurnFailoverFn } from '../bots/bot-turn-failover'
import {
  awaitNonOwnerPreExecutionApproval,
  PRE_EXEC_TIMED_OUT_REASON,
  type PreExecutionGateResult
} from '../bots/shared-groups/non-owner-pre-execution-gate'
import type { NonOwnerTrustStore } from '../bots/shared-groups/non-owner-trust-store'
import type { SharedBotPendingApprovalRegistry } from '../bots/shared-groups/shared-bot-pending-approvals'
import {
  SharedGroupBotItemProjector,
  type SharedGroupBotItemsPort
} from '../bots/shared-groups/shared-group-bot-item-projector'
import type { ExecuteBotTurnInput } from '../bots/shared-groups/shared-group-bot-runner-types'
import type { ConversationMemoryScopeContext } from '../bots/shared-groups/shared-group-bot-turn-prompt'
import type { preparePrivateBotTurnContext } from './p2p-private-bot-context'
import type { P2pPrivateService } from './p2p-private-service'

export type P2pPrivateBotRunnerDeps = {
  service: P2pPrivateService
  listBots: () => readonly Bot[]
  getLocalAccountId?: () => string | null
  /** Whether the owner lets this bot edit files without asking. */
  editsWithoutAsking?: (bot: Bot) => boolean
  runsCommandsWithoutAsking?: (bot: Bot) => boolean
  getPeerDisplayName?: (peerEndpointId: P2pEndpointId) => string | null
  isPeerAllowedBot?: (peerEndpointId: P2pEndpointId, botId: string) => boolean
  resolveConversationScope?: (args: {
    peerAccountId: string
    peerDisplayName: string | null
  }) => Promise<ConversationMemoryScopeContext | null>
  executeTurn: (input: ExecuteBotTurnInput) => Promise<{ replyText: string }>
  resolveFailoverProvider?: ResolveBotTurnFailoverFn
  /** The owner's People DM with the peer: Private Mode is that same 1:1 chat, so the owner's
   *  model pick for it is keyed by that conversation, as Bot access is. */
  resolveDirectConversationId?: (peerEndpointId: P2pEndpointId) => string | null
  /** Read on this computer at each turn; nothing about the pick reaches the peer. */
  resolveModelPolicy?: (botId: string, conversationId: string) => BotConversationModelPolicy | null
  /** Owner-local notice of a failover; the peer only ever sees the bot working. */
  onProviderSwitched?: (info: BotTurnFailoverSwitch & { botId: string }) => void
  /** Owner-local notice that a member's request failed; the peer read only that no reply came. */
  onTurnFailed?: (info: { botId: string; error: unknown }) => Promise<boolean> | void
  stopSession?: (sessionId: string) => Promise<void>
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  botItems?: SharedGroupBotItemsPort
  now?: () => number
  stepThrottleMs?: number
  onError?: (error: unknown) => void
}

export function createPrivateBotStatusEmitter(args: {
  service: P2pPrivateService
  peerEndpointId: P2pEndpointId
  localEndpointId: P2pEndpointId
  bot: Bot
  avatar: P2pBotAvatarDescriptor
  runId: string
  startedAt: number
  triggerMessageId: string
  threadId?: string
  stepThrottleMs: number
  nowMs: () => number
  isDisposed: () => boolean
}): {
  emitStatus: (
    state: 'queued' | 'working' | 'completed' | 'failed',
    stepLabel: string | null
  ) => Promise<void>
  pushStepLabel: (label: string) => void
  markStepSent: (label: string) => void
} {
  let lastStepSentAt = 0
  let lastStepLabel: string | null = null
  const emitStatus = async (
    state: 'queued' | 'working' | 'completed' | 'failed',
    stepLabel: string | null
  ): Promise<void> => {
    if (args.isDisposed()) {
      return
    }
    await args.service.emitBotRunStatus({
      peerEndpointId: args.peerEndpointId,
      run: {
        runId: args.runId,
        botId: args.bot.id,
        botName: args.bot.name,
        ownerEndpointId: args.localEndpointId,
        avatar: args.avatar,
        state,
        stepLabel,
        ...(args.threadId ? { threadId: args.threadId } : {}),
        ...(args.triggerMessageId ? { triggerMessageId: args.triggerMessageId } : {}),
        startedAt: args.startedAt,
        updatedAt: new Date(args.nowMs()).toISOString()
      }
    })
  }
  const pushStepLabel = (label: string): void => {
    const currentMs = args.nowMs()
    if (
      (label === lastStepLabel || lastStepSentAt > 0) &&
      currentMs - lastStepSentAt < args.stepThrottleMs
    ) {
      return
    }
    lastStepSentAt = currentMs
    lastStepLabel = label
    void emitStatus('working', label)
  }
  const markStepSent = (label: string): void => {
    lastStepSentAt = args.nowMs()
    lastStepLabel = label
  }
  return { emitStatus, pushStepLabel, markStepSent }
}

export async function gatePrivateBotNonOwnerTurn(args: {
  bot: Bot
  peerEndpointId: P2pEndpointId
  peerDisplayName: string | null
  runId: string
  triggerBody: string
  turnCtx: ReturnType<typeof preparePrivateBotTurnContext>
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  botItems?: SharedGroupBotItemsPort
  signal: AbortSignal
  now?: () => number
  onStatus: (label: string) => Promise<void>
}): Promise<{ gate: PreExecutionGateResult; itemUid: string | null }> {
  const projector = args.botItems ? new SharedGroupBotItemProjector(args.botItems) : null
  const botId = BotIdSchema.parse(args.bot.id)
  let itemUid: string | null = null

  const gate = await awaitNonOwnerPreExecutionApproval({
    botId: args.bot.id,
    botName: args.bot.name,
    sessionId: args.turnCtx.sessionId,
    conversationId: args.peerEndpointId,
    runId: args.runId,
    policy: args.turnCtx.policy,
    triggerKind: 'mention',
    requesterAccountId: args.turnCtx.requesterAccountId,
    requesterDisplayName: args.turnCtx.requesterDisplayName,
    requestText: args.triggerBody,
    trustStore: args.trustStore,
    approvalRegistry: args.approvalRegistry,
    signal: args.signal,
    now: args.now,
    watchItemOwnerResponse: args.botItems?.watchOwnerResponse,
    onPausedForApproval: async ({ question, options, context }) => {
      let questionEventId: number | null = null
      let itemNumber: number | null = null
      if (projector) {
        itemUid ??= await projector.startRunItem({
          botId,
          sessionId: args.turnCtx.sessionId,
          conversationId: args.turnCtx.conversationId,
          conversationKind: 'direct',
          conversationTitle: args.peerDisplayName ?? 'Private chat',
          triggerText: args.triggerBody,
          policy: args.turnCtx.policy
        })
        questionEventId = await projector.markNeedsOwner({
          itemUid,
          botId,
          sessionId: args.turnCtx.sessionId,
          question,
          context,
          options,
          intent: 'decision'
        })
        itemNumber = (await args.botItems?.getItemNumber?.(itemUid).catch(() => null)) ?? null
      }
      await args.onStatus('Waiting for owner approval')
      return { itemUid, itemNumber, questionEventId }
    }
  })

  if (projector && itemUid) {
    if (gate.outcome === 'declined') {
      await projector
        .cancelItem({
          itemUid,
          botId,
          sessionId: args.turnCtx.sessionId,
          reason: gate.timedOut ? PRE_EXEC_TIMED_OUT_REASON : 'Declined by owner',
          policy: args.turnCtx.policy
        })
        .catch(() => undefined)
    } else if (gate.outcome === 'approved') {
      await projector
        .markWorking({ itemUid, botId, sessionId: args.turnCtx.sessionId })
        .catch(() => undefined)
    }
  }
  return { gate, itemUid }
}

export async function deliverPrivateBotReply(args: {
  service: P2pPrivateService
  peerEndpointId: P2pEndpointId
  localEndpointId: P2pEndpointId
  bot: Bot
  avatar: P2pBotAvatarDescriptor
  runId: string
  triggerMessageId: string
  threadId?: string
  body: string
  isError?: boolean
  botItems?: SharedGroupBotItemsPort
  itemUid?: string | null
  turnCtx?: ReturnType<typeof preparePrivateBotTurnContext>
}): Promise<void> {
  await args.service.sendPrivateBotReply({
    peerEndpointId: args.peerEndpointId,
    body: args.body,
    replyToMessageId: args.triggerMessageId,
    ...(args.threadId ? { threadId: args.threadId } : {}),
    botMeta: {
      botId: args.bot.id,
      botName: args.bot.name,
      ownerEndpointId: args.localEndpointId,
      avatar: args.avatar,
      runId: args.runId,
      answersMessageId: args.triggerMessageId,
      ...(args.isError ? { isError: true } : {})
    }
  })
  if (!args.isError && args.itemUid && args.botItems && args.turnCtx) {
    await new SharedGroupBotItemProjector(args.botItems)
      .completeDone({
        itemUid: args.itemUid,
        botId: BotIdSchema.parse(args.bot.id),
        sessionId: args.turnCtx.sessionId,
        summary: args.body,
        policy: args.turnCtx.policy
      })
      .catch(() => undefined)
  }
}
