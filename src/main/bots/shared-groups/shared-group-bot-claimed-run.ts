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
import { createRunItemState, hasTrackedRunWork } from './shared-group-bot-run-item'
import {
  buildSharedConversationTurnPrompt,
  type DirectOwnerIntroduction,
  type SharedTurnPromptInput
} from './shared-group-bot-turn-prompt'
import type {
  ActiveClaimedRunHandle,
  BotTurnCallbacks,
  SharedGroupBotRunnerDeps,
  TurnItemState
} from './shared-group-bot-runner-types'
import { requestBurst } from './trigger-burst-run'
import { executeBotTurnWithFailover } from '../bot-turn-failover'
import { isDiscussionRun, runClaimedDiscussion } from '../discussions/discussion-claimed-run'
import { sharedTurnModelPlan } from './non-owner-confinement-enforcement'
import {
  desktopOwnerCommandVerifier,
  OwnerCommandVerificationError
} from '../../security/owner-command-verifier'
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
  onCancel: (runId: string) => Promise<void>
  makeTurnCallbacks: (
    botId: BotId,
    sessionId: string,
    itemState: TurnItemState,
    heartbeat: RunHeartbeatController | null
  ) => BotTurnCallbacks
}): Promise<void> {
  const { active, bot, claimed, deps, projector } = args
  const policy = resolveTurnToolPolicy(claimed.frozen_identity, {
    ownerCwd: bot.folder,
    ...deps.policyOptions?.(bot)
  })
  active.policy = policy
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
  active.conversation = { kind: triggerContext.kind, title: triggerContext.title }
  if (!args.isActive()) {
    return
  }

  // Independently verify Tailnet-Lock Ed25519 owner command signature locally on desktop
  // whenever present (or always for owner runs when strict mode is enabled).
  const verifier = deps.ownerCommandVerifier ?? desktopOwnerCommandVerifier
  const requireSignedOwnerRuns =
    typeof deps.requireSignedOwnerRuns === 'function'
      ? deps.requireSignedOwnerRuns()
      : deps.requireSignedOwnerRuns
  const verification = verifier.verifyClaimedAgentRun(claimed, triggerContext.triggerText, {
    ...(requireSignedOwnerRuns !== undefined ? { requireSignedOwnerRuns } : {}),
    ...(deps.now ? { nowUnixSecs: Math.floor(deps.now() / 1000) } : {})
  })
  if (!verification.ok) {
    console.warn('[security:owner-command-sig] Rejected claimed agent run', {
      runId: claimed.run_id,
      botId: claimed.bot_id,
      conversationId: claimed.conversation_id,
      code: verification.code,
      reason: verification.message
    })
    throw new OwnerCommandVerificationError(verification.code, verification.message)
  }
  const triggerBurst = requestBurst(claimed, triggerContext, {
    mustBeSigned: Boolean(requireSignedOwnerRuns) && policy.isOwnerRequest
  })
  const context = triggerBurst
    ? { ...triggerContext, triggerText: triggerBurst.text }
    : triggerContext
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
    onCanceled: () => args.onCancel(claimed.run_id),
    ...(isDiscussionRun(claimed) ? { onLeaseLost: () => args.onCancel(claimed.run_id) } : {}),
    onRunUpdated: (updated) => {
      steering = updated.frozen_identity.discussion?.steering_messages ?? steering
    },
    heartbeatIntervalMs: deps.heartbeatIntervalMs,
    stepThrottleMs: deps.stepThrottleMs,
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
    await settleDeclinedPreExecutionRun({ deps, projector, active, claimed, sessionId, policy })
    return
  }
  const ownerApproved = gate.outcome === 'approved'
  const ownerGuidance = gate.outcome === 'approved' ? (gate.guidance ?? null) : null
  if (claimed.delegation_id) {
    await acceptRunDelegation(deps, claimed.delegation_id)
  }

  const memoryScope =
    !policy.confined && deps.resolveConversationScope
      ? await deps
          .resolveConversationScope({
            conversationId: claimed.conversation_id,
            conversationKind: context.kind,
            scopeId: context.scopeId,
            title: context.title,
            projectId: bot.projectId ?? undefined
          })
          .catch(() => null)
      : null

  const promptInput: SharedTurnPromptInput = {
    conversationKind: context.kind,
    conversationTitle: context.title,
    botName: bot.name,
    frozenIdentity: claimed.frozen_identity,
    policy,
    triggerText: context.triggerText,
    triggerBurst,
    recentMessages: context.recentMessages,
    memoryScope,
    peerBots: context.peerBots,
    coMentionedBots: context.coMentionedBots,
    ownerGuidance,
    ownerApproved
  }
  const readOwnerIntroduction = (): DirectOwnerIntroduction | null =>
    args.isActive() && policy.isOwnerRequest
      ? (deps.resolveDirectOwnerIntroduction?.(claimed, triggerContext) ?? null)
      : null
  let ownerIntroduction: DirectOwnerIntroduction | null = null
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
    executeTurn: (effectiveBot) => {
      ownerIntroduction = readOwnerIntroduction()
      return deps.executeTurn({
        bot: effectiveBot,
        sessionId,
        conversationId: claimed.conversation_id,
        conversationKind: context.kind,
        conversationTitle: context.title,
        runId: claimed.run_id,
        triggerMessageId: claimed.trigger_message_id,
        threadId: context.triggerThread?.id,
        prompt: buildSharedConversationTurnPrompt({ ...promptInput, ownerIntroduction }),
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

  const deliverableReply = resolveDeliverableBotReply(result.replyText)
  const cleanReply = deliverableReply
    ? !policy.isOwnerRequest
      ? sanitizeExternalBotReply(deliverableReply, { ownerGuidance }) || null
      : deliverableReply
    : null
  if (!cleanReply) {
    await settleQuietClaimedRun({ deps, projector, active, claimed, sessionId, policy })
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
    canPublish: () => {
      if (!ownerIntroduction?.shared) {
        return true
      }
      // The reply may hold the profile: it goes out only while that same profile is still shared.
      const current = readOwnerIntroduction()
      return Boolean(
        current?.shared && (!ownerIntroduction.about || current.about === ownerIntroduction.about)
      )
    }
  })
  if (!args.isActive()) {
    return
  }
  if (!sent) {
    await settleQuietClaimedRun({ deps, projector, active, claimed, sessionId, policy })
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
