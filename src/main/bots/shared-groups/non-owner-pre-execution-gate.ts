// Pre-execution owner approval gate for non-owner Bot requests and handoffs.
// Pauses untrusted external requests in `Needs you` BEFORE execution starts, racing
// inline `SharedBotApprovalCard` responses against direct replies on the `Needs you` Bot Item.
import type { Bot } from '../../../shared/bot-types'
import type {
  SharedBotNonOwnerDecision,
  SharedBotPendingApproval
} from '../../../shared/bots/shared-bot-pending-approvals'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { delegatedRequestText } from './delegated-request'
import { isUcpTriggerKind, type ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { NonOwnerTrustStore } from './non-owner-trust-store'
import { raceOwnerApproval } from './owner-approval-race'
import {
  sharedBotPendingApprovals,
  type NonOwnerPreExecutionResponse,
  type ScopedSharedBotPendingApproval,
  type SharedBotPendingApprovalRegistry
} from './shared-bot-pending-approvals'
import type { RunHeartbeatController } from './shared-group-bot-heartbeat'
import {
  NEEDS_OWNER_QUESTION_MAX,
  truncateLine,
  type BotItemOwnerResponseEvent,
  type SharedGroupBotItemProjector,
  type SharedGroupBotItemsPort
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

/** Joining covers every turn of a discussion, so it is never worded as running one request. */
export const DISCUSSION_JOIN_LABEL = 'Join'
const DISCUSSION_QUICK_REPLY_OPTIONS = [DISCUSSION_JOIN_LABEL, PRE_EXEC_DECLINE_LABEL] as const

export const PRE_EXEC_POLITE_DECLINE_REPLY = "I can't help with this request right now."

/** As the server words it when its own approval deadline passes. */
export const PRE_EXEC_TIMED_OUT_REASON = "The bot's owner did not approve in time."

/** A minute inside the server's 30-minute approval deadline, so the run settles here, not as a failure. */
export const PRE_EXEC_APPROVAL_TIMEOUT_MS = 29 * 60_000

export type PreExecutionGateResult =
  | { outcome: 'bypassed' }
  | { outcome: 'aborted' }
  | { outcome: 'declined'; timedOut?: true }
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
  /** Replaces the usual question when the approval is for more than one reply. */
  question?: string
  /** Joining a whole discussion, which has no request to run and grants no standing trust. */
  discussion?: SharedBotPendingApproval['discussion']
  trustStore?: NonOwnerTrustStore
  approvalRegistry?: SharedBotPendingApprovalRegistry
  signal: AbortSignal
  now?: () => number
  /** Puts the question on the owner's Item, and again after a reply that decided nothing. */
  onPausedForApproval?: (args: {
    question: string
    options: readonly string[]
    context: string
  }) => Promise<PreExecutionPausedHookResult | void>
  watchItemOwnerResponse?: SharedGroupBotItemsPort['watchOwnerResponse']
  /** How long the owner has to answer, from the first ask. */
  timeoutMs?: number
}

const REQUEST_PREVIEW_MAX = 600

const UNDECIDED_DISCUSSION_NOTE = `Your reply did not join or decline this discussion. Choose ${DISCUSSION_JOIN_LABEL} or ${PRE_EXEC_DECLINE_LABEL}.`

const UNDECIDED_REPLY_NOTE = `Your reply did not approve or decline this request, so nothing has run. Choose ${PRE_EXEC_APPROVE_LABEL}, ${PRE_EXEC_ALWAYS_TRUST_LABEL}, or ${PRE_EXEC_DECLINE_LABEL}. To add private instructions, reply "${PRE_EXEC_APPROVE_LABEL}" and write them on the next line.`

const DECISION_BY_ANSWER: ReadonlyMap<string, SharedBotNonOwnerDecision> = new Map([
  ['approve & run', 'approve'],
  ['approve and run', 'approve'],
  ['join', 'approve'],
  ['always trust', 'approve_and_trust'],
  ['decline', 'deny'],
  ['deny', 'deny'],
  ['cancel', 'deny']
])

function decisionIn(line: string): SharedBotNonOwnerDecision | undefined {
  return DECISION_BY_ANSWER.get(line.replace(/\s+/g, ' ').trim().toLowerCase())
}

/** Drops the asked question only: any other "… → Approve & run" is the owner quoting something. */
function stripQuestionPrefix(text: string, question: string | undefined): string {
  if (!question) {
    return text
  }
  const prefix = `${truncateLine(question, NEEDS_OWNER_QUESTION_MAX)} →`
  return text.startsWith(prefix) ? text.slice(prefix.length).trim() : text
}

/**
 * Reads the owner's reply on a `Needs you` Item. Only an exact choice decides: it stands alone, or on the
 * first line with private guidance below it. Anything else is null, and the request keeps waiting.
 */
export function parseBotItemOwnerReply(
  event: BotItemOwnerResponseEvent,
  question?: string
): NonOwnerPreExecutionResponse | null {
  if (event.canceled) {
    return { decision: 'deny' }
  }
  const [choice = '', ...rest] = stripQuestionPrefix(event.text?.trim() ?? '', question).split('\n')
  const decision = decisionIn(choice)
  if (!decision) {
    return null
  }
  const guidance = rest.join('\n').trim()
  if (!guidance) {
    return { decision }
  }
  // Permanent trust takes no note, and a second choice below the first leaves the answer unclear.
  if (decision === 'approve_and_trust' || rest.some((line) => decisionIn(line))) {
    return null
  }
  return { decision, guidance }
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
  const question = args.question ?? buildPreExecutionQuestion(requesterName, fromBotName)
  const options = args.discussion ? DISCUSSION_QUICK_REPLY_OPTIONS : PRE_EXEC_QUICK_REPLY_OPTIONS
  const requestText = args.requestText.trim()
  // The mark tells the owner that there is more than the card shows.
  const requestPreview =
    requestText.length > REQUEST_PREVIEW_MAX
      ? `${requestText.slice(0, REQUEST_PREVIEW_MAX - 1)}…`
      : requestText || '(Empty request)'

  const pausedMeta =
    (await args.onPausedForApproval?.({
      question,
      options,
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
    ...(args.discussion ? { discussion: args.discussion } : {}),
    requestText: requestPreview,
    ...(itemUid ? { itemUid } : {}),
    ...(typeof itemNumber === 'number' ? { itemNumber } : {}),
    createdAt: args.now?.() ?? Date.now()
  } satisfies ScopedSharedBotPendingApproval

  const settlement = await raceOwnerApproval({
    registry,
    entry: approvalEntry,
    signal: args.signal,
    itemUid,
    questionEventId: pausedMeta?.questionEventId ?? null,
    watchItemOwnerResponse: args.watchItemOwnerResponse,
    parseItemReply: (event) => parseBotItemOwnerReply(event, question),
    // Any reply takes the Item out of `Needs you`, so one that decided nothing asks again.
    onUndecidedItemReply: async () => {
      await args.onPausedForApproval?.({
        question,
        options,
        context: `${args.discussion ? UNDECIDED_DISCUSSION_NOTE : UNDECIDED_REPLY_NOTE}\n\n${requestPreview}`
      })
    },
    timeoutMs: args.timeoutMs ?? PRE_EXEC_APPROVAL_TIMEOUT_MS
  })

  if (settlement.kind === 'aborted' || args.signal.aborted) {
    return { outcome: 'aborted' }
  }
  if (settlement.kind === 'timed_out') {
    return { outcome: 'declined', timedOut: true }
  }

  const { decision, guidance } = settlement.response
  if (decision === 'deny') {
    return { outcome: 'declined' }
  }
  const cleanGuidance = guidance?.trim() || undefined
  if (decision === 'approve_and_trust' && !args.discussion) {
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
  question?: string
  discussion?: SharedBotPendingApproval['discussion']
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
    requestText: delegatedRequestText(context.triggerText, context.delegatedRequest),
    question: args.question,
    ...(args.discussion ? { discussion: args.discussion } : {}),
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
