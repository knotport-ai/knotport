// Pre-execution owner approval gate for non-owner Bot requests and handoffs.
// Pauses untrusted external requests in `Needs you` BEFORE execution starts, racing
// inline `SharedBotApprovalCard` responses against direct replies on the `Needs you` Bot Item.
import type { Bot } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { isUcpTriggerKind, type ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { NonOwnerTrustStore } from './non-owner-trust-store'
import {
  sharedBotPendingApprovals,
  type NonOwnerPreExecutionResponse,
  type ScopedSharedBotPendingApproval,
  type SharedBotPendingApprovalRegistry
} from './shared-bot-pending-approvals'
import type { RunHeartbeatController } from './shared-group-bot-heartbeat'
import type {
  BotItemOwnerResponseEvent,
  SharedGroupBotItemProjector,
  SharedGroupBotItemsPort
} from './shared-group-bot-item-projector'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'

export const PRE_EXEC_APPROVE_LABEL = 'Approve & run'
export const PRE_EXEC_ALWAYS_TRUST_LABEL = 'Always trust'
export const PRE_EXEC_DECLINE_LABEL = 'Decline'

export const PRE_EXEC_QUICK_REPLY_OPTIONS = [
  PRE_EXEC_APPROVE_LABEL,
  PRE_EXEC_ALWAYS_TRUST_LABEL,
  PRE_EXEC_DECLINE_LABEL
] as const

export const PRE_EXEC_POLITE_DECLINE_REPLY = "I can't help with this request right now."

export type PreExecutionGateResult =
  | { outcome: 'bypassed' }
  | { outcome: 'aborted' }
  | { outcome: 'declined' }
  | { outcome: 'approved'; ownerApproved: true; trusted: boolean; guidance?: string }

export type PreExecutionPausedHookResult = {
  itemUid?: string | null
  itemNumber?: number | null
  questionEventId?: number | null
}

export type AwaitNonOwnerPreExecutionApprovalArgs = {
  botId: string
  botName: string
  sessionId: string
  /** Owner-local UI conversation scope key (conversationId for DM/Group, peerEndpointId for P2P). */
  conversationId: string
  runId: string
  policy: ResolvedTurnToolPolicy
  triggerKind: string
  requesterAccountId: string
  requesterDisplayName?: string | null
  fromBotName?: string | null
  requestText: string
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  signal: AbortSignal
  now?: () => number
  onPausedForApproval?: (args: {
    question: string
    options: readonly string[]
    context: string
  }) => Promise<PreExecutionPausedHookResult | void>
  watchItemOwnerResponse?: SharedGroupBotItemsPort['watchOwnerResponse']
}

function stripQuestionPrefix(text: string): string {
  const arrowIndex = text.lastIndexOf(' → ')
  if (arrowIndex !== -1) {
    return text.slice(arrowIndex + 3).trim()
  }
  return text.trim()
}

/** Interprets an owner's quick-reply pick, custom free-text guidance, or cancel on a `Needs you` Item. */
export function parseBotItemOwnerReply(
  event: BotItemOwnerResponseEvent
): NonOwnerPreExecutionResponse | null {
  if (event.canceled) {
    return { decision: 'deny' }
  }
  const raw = event.text?.trim() ?? ''
  if (!raw) {
    return null
  }
  const normalized = stripQuestionPrefix(raw).toLowerCase()
  if (normalized === 'decline') {
    return { decision: 'deny' }
  }
  if (normalized === 'always trust' || normalized.startsWith('always trust ')) {
    return { decision: 'approve_and_trust' }
  }
  if (normalized === 'approve & run' || normalized === 'approve and run') {
    return { decision: 'approve' }
  }
  return { decision: 'approve', guidance: raw }
}

export function buildPreExecutionQuestion(
  requesterDisplayName: string,
  fromBotName?: string | null
): string {
  const cleanFromBot = fromBotName?.trim()
  if (cleanFromBot) {
    return `Approve handoff from ${requesterDisplayName}'s ${cleanFromBot}?`
  }
  return `Approve request from ${requesterDisplayName}?`
}

export async function awaitNonOwnerPreExecutionApproval(
  args: AwaitNonOwnerPreExecutionApprovalArgs
): Promise<PreExecutionGateResult> {
  if (args.policy.isOwnerRequest || isUcpTriggerKind(args.triggerKind)) {
    return { outcome: 'bypassed' }
  }
  if (args.trustStore?.isTrusted(args.botId, args.requesterAccountId)) {
    return { outcome: 'bypassed' }
  }
  if (args.signal.aborted) {
    return { outcome: 'aborted' }
  }

  const requesterName = args.requesterDisplayName?.trim() || args.requesterAccountId
  const fromBotName = args.fromBotName?.trim() || undefined
  const question = buildPreExecutionQuestion(requesterName, fromBotName)
  const requestPreview = args.requestText.trim().slice(0, 600) || '(Empty request)'

  const pausedMeta =
    (await args.onPausedForApproval?.({
      question,
      options: PRE_EXEC_QUICK_REPLY_OPTIONS,
      context: requestPreview
    })) ?? undefined

  if (args.signal.aborted) {
    return { outcome: 'aborted' }
  }

  const registry = args.approvalRegistry ?? sharedBotPendingApprovals
  const promptId = `pre-exec:${args.runId}`
  const itemUid = pausedMeta?.itemUid ?? undefined
  const itemNumber = pausedMeta?.itemNumber ?? undefined
  const approvalEntry = {
    sessionId: args.sessionId,
    promptId,
    botId: args.botId,
    botName: args.botName,
    conversationId: args.conversationId,
    ownerAccountId: args.policy.ownerAccountId,
    runId: args.runId,
    kind: 'non_owner_request',
    title: question,
    detail: requestPreview,
    requesterAccountId: args.requesterAccountId,
    requesterDisplayName: requesterName,
    ...(fromBotName ? { fromBotName } : {}),
    requestText: requestPreview,
    ...(itemUid ? { itemUid } : {}),
    ...(typeof itemNumber === 'number' ? { itemNumber } : {}),
    createdAt: args.now?.() ?? Date.now()
  } satisfies ScopedSharedBotPendingApproval

  type GateSettlement =
    | { kind: 'aborted' }
    | { kind: 'response'; response: NonOwnerPreExecutionResponse }

  const settlement = await new Promise<GateSettlement>((resolve) => {
    let settled = false
    let cleanupRegistry: (() => void) | null = null
    let cleanupItemWatch: (() => void) | null = null

    const finish = (outcome: GateSettlement): void => {
      if (settled) {
        return
      }
      settled = true
      cleanupRegistry?.()
      cleanupItemWatch?.()
      args.signal.removeEventListener('abort', onAbort)
      resolve(outcome)
    }

    const onAbort = (): void => {
      finish({ kind: 'aborted' })
    }

    args.signal.addEventListener('abort', onAbort, { once: true })

    cleanupRegistry = registry.registerLocalApproval(approvalEntry, (response) => {
      finish({ kind: 'response', response })
    })

    if (itemUid && args.watchItemOwnerResponse) {
      cleanupItemWatch = args.watchItemOwnerResponse({
        itemUid,
        afterEventId: pausedMeta?.questionEventId ?? null,
        onResponse: (event) => {
          const parsed = parseBotItemOwnerReply(event)
          if (parsed) {
            finish({ kind: 'response', response: parsed })
          }
        }
      })
    }
  })

  if (settlement.kind === 'aborted' || args.signal.aborted) {
    return { outcome: 'aborted' }
  }

  const { decision, guidance } = settlement.response
  if (decision === 'deny') {
    return { outcome: 'declined' }
  }
  const cleanGuidance = guidance?.trim() || undefined
  if (decision === 'approve_and_trust') {
    await args.trustStore?.trust(args.botId, args.requesterAccountId)
    return {
      outcome: 'approved',
      ownerApproved: true,
      trusted: true,
      ...(cleanGuidance ? { guidance: cleanGuidance } : {})
    }
  }
  return {
    outcome: 'approved',
    ownerApproved: true,
    trusted: false,
    ...(cleanGuidance ? { guidance: cleanGuidance } : {})
  }
}

/** Runs the pre-execution gate for a claimed `SharedGroupBotRunner` turn and updates item/heartbeat. */
export async function gateClaimedBotTurn(args: {
  bot: Bot
  claimed: ClaimedAgentRunSnapshot
  context: SharedConversationContextSnapshot
  deps: SharedGroupBotRunnerDeps
  projector: SharedGroupBotItemProjector | null
  sessionId: string
  policy: ResolvedTurnToolPolicy
  heartbeat: RunHeartbeatController
  signal: AbortSignal
  ensureRunItem: () => Promise<string | null>
  getItemUid: () => string | null
}): Promise<PreExecutionGateResult> {
  const { bot, claimed, context, deps, projector, sessionId, policy, heartbeat } = args
  const fromBotId = claimed.frozen_identity.from_bot_id ?? null
  const fromBotName = fromBotId
    ? (deps.resolveBotName?.(claimed.conversation_id, fromBotId) ??
      context.peerBots?.find((peer) => peer.botId === fromBotId)?.name ??
      null)
    : null

  const gate = await awaitNonOwnerPreExecutionApproval({
    botId: claimed.bot_id,
    botName: bot.name,
    sessionId,
    conversationId: claimed.conversation_id,
    runId: claimed.run_id,
    policy,
    triggerKind: claimed.frozen_identity.trigger_kind,
    requesterAccountId: claimed.frozen_identity.requester_account_id,
    requesterDisplayName: claimed.frozen_identity.requester_display_name,
    fromBotName,
    requestText: context.triggerText,
    trustStore: deps.trustStore,
    approvalRegistry: deps.approvalRegistry,
    signal: args.signal,
    now: deps.now,
    watchItemOwnerResponse: deps.botItems?.watchOwnerResponse,
    onPausedForApproval: async ({ question, options, context: reqContext }) => {
      const itemUid = await args.ensureRunItem()
      let questionEventId: number | null = null
      let itemNumber: number | null = null
      if (projector && itemUid) {
        questionEventId = await projector.markNeedsOwner({
          itemUid,
          botId: claimed.bot_id,
          sessionId,
          question,
          context: reqContext,
          options,
          intent: 'decision'
        })
        itemNumber = (await deps.botItems?.getItemNumber?.(itemUid).catch(() => null)) ?? null
      }
      heartbeat.pushLabel('Waiting for owner approval')
      return { itemUid, itemNumber, questionEventId }
    }
  })
  if (gate.outcome === 'approved') {
    const itemUid = args.getItemUid()
    if (projector && itemUid) {
      await projector.markWorking({ itemUid, botId: claimed.bot_id, sessionId })
    }
    heartbeat.pushLabel('Working')
  }
  return gate
}
