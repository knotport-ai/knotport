// Claimed lease execution pipeline for `SharedGroupBotRunner`.
import type { Bot } from '../../../shared/bot-types'
import { resolveDeliverableBotReply } from '../../../shared/bot-quiet-result'
import { publishClaimedBotReply } from './shared-group-bot-reply-publication'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import { buildThreadMessageMetadata } from '../../../shared/conversations/message-thread'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { gateClaimedBotTurn } from './non-owner-pre-execution-gate'
import { sanitizeExternalBotReply } from './outbound-reply-sanitizer'
import {
  createRunHeartbeatController,
  type RunHeartbeatController
} from './shared-group-bot-heartbeat'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import { readRunMemoryScope } from './shared-group-bot-memory-scope'
import {
  createRunItemState,
  hasTrackedRunWork,
  resumeInterruptedRunItem
} from './shared-group-bot-run-item'
import {
  buildSharedConversationTurnPrompt,
  type SharedTurnPromptInput
} from './shared-group-bot-turn-prompt'
import type {
  ActiveClaimedRunHandle,
  BotTurnCallbacks,
  RunEndedElsewhere,
  SharedGroupBotRunnerDeps,
  TurnItemState
} from './shared-group-bot-runner-types'
import { readRunChatHistory } from './shared-group-bot-chat-history'
import { conversationNameForOwner } from './conversation-participants'
import { createOwnerProfileGuard } from './owner-profile-guard'
import { createSharedTurnAuthority } from './shared-turn-authority'
import { readVerifiedRequest } from './verified-run-request'
import { executeBotTurnWithFailover } from '../bot-turn-failover'
import { isDiscussionRun, runClaimedDiscussion } from '../discussions/discussion-claimed-run'
import { sharedTurnModelPlan } from './non-owner-confinement-enforcement'
import {
  acceptRunDelegation,
  completeRunDelegation,
  settleDeclinedPreExecutionRun,
  settleQuietClaimedRun
} from './shared-group-bot-delegation-lifecycle'

export type { ActiveClaimedRunHandle, TurnItemState } from './shared-group-bot-runner-types'

export async function runClaimedBotTurn(args: {
  active: ActiveClaimedRunHandle
  bot: Bot
  claimed: ClaimedAgentRunSnapshot
  /** The last message of the request, when it went on after the trigger. */
  throughSequence?: number
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  isActive: () => boolean
  ensureMemberSessionId: (conversationId: ConversationId, botId: BotId) => Promise<string>
  onCancel: (runId: string, end?: RunEndedElsewhere) => Promise<void>
  onStalled: () => void
  makeTurnCallbacks: (
    botId: BotId,
    sessionId: string,
    itemState: TurnItemState,
    heartbeat: RunHeartbeatController | null
  ) => BotTurnCallbacks
}): Promise<void> {
  const { active, bot, claimed, deps, projector } = args
  const { trustStore } = deps
  const policy = resolveTurnToolPolicy(claimed.frozen_identity, {
    ownerCwd: bot.folder,
    ...deps.policyOptions?.(bot),
    ...(trustStore
      ? { isTrustedRequester: (botId, accountId) => trustStore.isTrusted(botId, accountId) }
      : {})
  })
  active.policy = policy
  const authority = createSharedTurnAuthority({ claimed, policy, mayStillAsk: deps.mayStillAsk })
  const sessionId = await args.ensureMemberSessionId(claimed.conversation_id, claimed.bot_id)
  active.sessionId = sessionId
  const triggerContext = await deps.readConversationContext(
    claimed.conversation_id,
    claimed.trigger_message_id,
    claimed.bot_id,
    claimed.frozen_identity.trigger_message_sequence,
    args.throughSequence
  )
  active.triggerThread = triggerContext.triggerThread ?? null
  const nameForOwner = conversationNameForOwner(triggerContext)
  active.conversation = { kind: triggerContext.kind, title: nameForOwner }
  if (!args.isActive()) {
    return
  }

  const { context, triggerBurst } = readVerifiedRequest({ claimed, deps, policy, triggerContext })
  await resumeInterruptedRunItem({ active, claimed, policy, projector, sessionId })
  const itemState = createRunItemState({ active, claimed, context, policy, projector, sessionId })
  const ensureRunItem = itemState.ensureItemUid

  if (hasTrackedRunWork(claimed)) {
    await ensureRunItem()
  }

  let steering = claimed.frozen_identity.discussion?.steering_messages ?? []
  const heartbeat = createRunHeartbeatController({
    runId: claimed.run_id,
    leaseToken: claimed.lease_token,
    withAuth: deps.withAuth,
    heartbeatAgentRun: deps.api.heartbeatAgentRun,
    isActive: args.isActive,
    onCanceled: (failureCode) =>
      args.onCancel(claimed.run_id, failureCode === null ? undefined : { failureCode }),
    onLeaseLost: () => args.onCancel(claimed.run_id, { leaseLost: true }),
    onStalled: args.onStalled,
    onRunUpdated: (updated) => {
      authority.renewed(updated)
      steering = updated.frozen_identity.discussion?.steering_messages ?? steering
    },
    heartbeatIntervalMs: deps.heartbeatIntervalMs,
    stepThrottleMs: deps.stepThrottleMs,
    stallMs: deps.runStallMs,
    now: deps.now
  })
  active.heartbeat = heartbeat
  await heartbeat.start('Reading conversation')

  // Before the owner gate: a discussion asks its owner itself, once.
  if (isDiscussionRun(claimed)) {
    await runClaimedDiscussion({
      active,
      bot,
      claimed,
      steering: () => steering,
      deps,
      projector,
      sessionId,
      policy,
      context,
      heartbeat,
      isActive: args.isActive,
      ensureRunItem,
      callbacksFor: (state) =>
        args.makeTurnCallbacks(claimed.bot_id, sessionId, state ?? itemState, heartbeat)
    })
    return
  }

  const settling = { deps, projector, active, claimed, sessionId, policy, authority }
  if (!authority.isAllowed()) {
    await settleQuietClaimedRun(settling)
    return
  }

  const gate = await gateClaimedBotTurn({
    bot,
    claimed,
    context,
    deps,
    projector,
    sessionId,
    policy,
    heartbeat,
    signal: active.controller.signal,
    ensureRunItem,
    getItemUid: () => active.itemUid
  })
  if (gate.outcome === 'aborted' || !args.isActive()) {
    return
  }
  if (gate.outcome === 'declined') {
    await settleDeclinedPreExecutionRun({ ...settling, timedOut: gate.timedOut })
    return
  }
  // Its owner can take half an hour to answer, and the requester may be gone by then.
  if (!authority.isAllowed()) {
    await settleQuietClaimedRun(settling)
    return
  }
  const ownerApproved = gate.outcome === 'approved'
  const ownerGuidance = gate.outcome === 'approved' ? (gate.guidance ?? null) : null
  if (claimed.delegation_id) {
    await acceptRunDelegation(deps, claimed.delegation_id)
  }

  const memoryScope = await readRunMemoryScope({ bot, claimed, context, deps, policy })
  const turnContext = authority.context
  const history = await readRunChatHistory({ claimed, context, deps, policy, turnContext })
  // A run canceled meanwhile is cleaned up already, so nothing would let go of a guard made now.
  if (!args.isActive()) {
    return
  }

  const promptInput: SharedTurnPromptInput = {
    conversationKind: context.kind,
    conversationTitle: context.title,
    botName: bot.name,
    frozenIdentity: claimed.frozen_identity,
    policy,
    triggerText: context.triggerText,
    triggerBurst,
    delegatedRequest: context.delegatedRequest,
    participants: context.participants,
    ...history,
    memoryScope,
    peerBots: context.peerBots,
    coMentionedBots: context.coMentionedBots,
    ownerGuidance,
    ownerApproved
  }
  const readOwnerProfile = policy.isOwnerRequest && deps.resolveDirectOwnerProfile
  active.profileGuard = readOwnerProfile
    ? createOwnerProfileGuard({
        sessionId,
        read: () => readOwnerProfile(claimed, triggerContext),
        signal: active.controller.signal
      })
    : null
  const { result } = await executeBotTurnWithFailover({
    bot,
    plan: sharedTurnModelPlan(bot, policy, claimed.conversation_id, deps.resolveModelPolicy),
    signal: active.controller.signal,
    resolveFailoverProvider: deps.resolveFailoverProvider,
    turnPolicy: policy,
    onSwitched: ({ fromAgent, toAgent, notice, cause }) => {
      heartbeat.pushLabel('Working')
      deps.onProviderSwitched?.({
        botId: claimed.bot_id,
        fromAgent,
        toAgent,
        notice,
        cause,
        conversationId: claimed.conversation_id,
        conversationKind: context.kind,
        conversationTitle: context.title
      })
    },
    executeTurn: async (effectiveBot) => {
      const ownerProfile = (await active.profileGuard?.forTurn()) ?? null
      // Nothing runs for someone who lost their place here while another agent was tried.
      if (!args.isActive() || !authority.isAllowed()) {
        return { replyText: '' }
      }
      return deps.executeTurn({
        bot: effectiveBot,
        sessionId,
        conversationId: claimed.conversation_id,
        conversationKind: context.kind,
        conversationTitle: context.title,
        runId: claimed.run_id,
        triggerMessageId: claimed.trigger_message_id,
        threadId: context.triggerThread?.id,
        prompt: buildSharedConversationTurnPrompt({ ...promptInput, ownerProfile }),
        policy,
        joinedIn: Boolean(claimed.frozen_identity.joined_in),
        memoryScope,
        signal: active.controller.signal,
        callbacks: args.makeTurnCallbacks(claimed.bot_id, sessionId, itemState, heartbeat)
      })
    }
  })
  if (!args.isActive()) {
    return
  }

  if (!authority.isAllowed()) {
    await settleQuietClaimedRun(settling)
    return
  }
  const deliverableReply = resolveDeliverableBotReply(result.replyText)
  const cleanReply = deliverableReply
    ? !policy.isOwnerRequest
      ? sanitizeExternalBotReply(deliverableReply, { ownerGuidance }) || null
      : deliverableReply
    : null
  if (!cleanReply) {
    await settleQuietClaimedRun(settling)
    return
  }

  // Which provider answered, and why it changed, is the owner's alone: never uploaded with the reply.
  const baseMetadata: Record<string, unknown> = {
    answers_message_id: claimed.trigger_message_id,
    ...(claimed.delegation_id ? { delegation_id: claimed.delegation_id } : {})
  }
  const replyMetadata = context.triggerThread
    ? buildThreadMessageMetadata(context.triggerThread, baseMetadata)
    : baseMetadata
  const sent = await publishClaimedBotReply({
    deps,
    claimed,
    cleanReply,
    replyMetadata,
    signal: active.controller.signal,
    canPublish: authority.isAllowed,
    withholds: active.profileGuard?.withholds
  })
  if (!args.isActive()) {
    return
  }
  if (!sent) {
    await settleQuietClaimedRun(settling)
    return
  }
  if (projector && active.itemUid) {
    await projector.completeDone({
      itemUid: active.itemUid,
      botId: claimed.bot_id,
      sessionId,
      summary: cleanReply,
      policy
    })
  }
  if (claimed.delegation_id && !active.delegationSettled) {
    active.delegationSettled = true
    await completeRunDelegation(deps, claimed.delegation_id, cleanReply)
  }
}
