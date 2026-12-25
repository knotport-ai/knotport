import { createHash } from 'node:crypto'
import { canAccessSharedBotApproval } from '../../bots/shared-groups/shared-bot-approval-access'
import {
  sharedBotPendingApprovals,
  type ScopedSharedBotPendingApproval
} from '../../bots/shared-groups/shared-bot-approval-registry'
import {
  respondToSharedBotPendingApproval,
  SHARED_BOT_FALLBACK_ALLOW_OPTION_ID,
  SHARED_BOT_FALLBACK_DENY_OPTION_ID
} from '../../bots/shared-groups/shared-bot-pending-approval-responder'
import {
  PRE_EXEC_APPROVE_LABEL,
  PRE_EXEC_ALWAYS_TRUST_LABEL,
  PRE_EXEC_DECLINE_LABEL
} from '../../bots/shared-groups/non-owner-pre-execution-gate'
import { KEEP_PRIVATE_LABEL, SHARE_LABEL } from '../../bots/discussions/discussion-owner-decision'
import { getActiveChatService, getActivePeopleService } from '../../people/chat/chat-service-slot'
import type { GatewayCommandEffect, GatewayDecision } from './gateway-command-authority'
import type { EffectContext } from './gateway-command-dispatch'
import { compactGatewayText } from './gateway-compact-text'
import type { GatewayFact } from './gateway-shadow-facts'
import { compactGatewayChoices, compactGatewayQuestions } from './gateway-structured-prompts'

const requestChoices = [
  { id: 'approve', label: PRE_EXEC_APPROVE_LABEL },
  { id: 'approve_and_trust', label: PRE_EXEC_ALWAYS_TRUST_LABEL },
  { id: 'deny', label: PRE_EXEC_DECLINE_LABEL }
]
const approvalChoices = [
  { id: SHARED_BOT_FALLBACK_ALLOW_OPTION_ID, label: 'Allow' },
  { id: SHARED_BOT_FALLBACK_DENY_OPTION_ID, label: 'Deny' }
]

const SUMMARY_MAX = 240

function summaryOf({ botName, title, requestText, detail, kind }: ScopedSharedBotPendingApproval) {
  const parts = [botName, title, kind === 'discussion_disclosure' ? requestText : null, detail]
  return parts.filter(Boolean).join(' — ')
}

/** A text the owner can't read in full here can't be shared from here, only kept private. */
function disclosureChoices(entry: ScopedSharedBotPendingApproval) {
  const readable = compactGatewayText(summaryOf(entry), Number.MAX_SAFE_INTEGER)
  const mayShare = entry.disclosure?.blocked === false && readable.length <= SUMMARY_MAX
  return [
    ...(mayShare ? [{ id: 'approve', label: SHARE_LABEL }] : []),
    { id: 'deny', label: KEEP_PRIVATE_LABEL }
  ]
}

function choicesOf(entry: ScopedSharedBotPendingApproval) {
  if (entry.options?.length) {
    return entry.options
  }
  switch (entry.kind) {
    case 'non_owner_request':
      return requestChoices
    case 'discussion_disclosure':
      return disclosureChoices(entry)
    case 'approval':
      return approvalChoices
    case 'question':
      return []
  }
}

function sharedApprovalAccess() {
  const snapshot = getActiveChatService()?.snapshot()
  const account = getActivePeopleService()?.currentAccount() ?? null
  return {
    account,
    allows: (entry: ScopedSharedBotPendingApproval) =>
      !!snapshot && canAccessSharedBotApproval(snapshot, account, entry, () => false)
  }
}

function sourceRevision(entry: ScopedSharedBotPendingApproval): string {
  return createHash('sha256').update(JSON.stringify(entry)).digest('hex')
}

export function readGatewaySharedBotApprovals(audience: string | null): GatewayFact[] {
  const entries = sharedBotPendingApprovals.list()
  if (!audience || entries.length === 0) {
    return []
  }
  const access = sharedApprovalAccess()
  if (access.account !== audience) {
    return []
  }
  return entries.filter(access.allows).map((entry) => {
    const { sessionId, promptId, conversationId, botName, kind } = entry
    const choices = choicesOf(entry)
    const hasQuestions = Boolean(entry.questions?.length)
    return {
      kind: 'attention',
      attention: {
        kind: 'decision',
        id: `shared-bot-approval:${sessionId}:${promptId}`,
        decisionType: kind === 'question' ? 'question' : 'approval',
        status: 'open',
        conversationId,
        botName: compactGatewayText(botName, 160),
        summary: compactGatewayText(summaryOf(entry), SUMMARY_MAX),
        occurredAt: entry.createdAt,
        sourceRevision: sourceRevision(entry),
        ...(hasQuestions
          ? { questions: compactGatewayQuestions(entry.questions!) }
          : choices.length > 0
            ? { choices: compactGatewayChoices(choices) }
            : {}),
        target: { kind: 'sharedBotApproval', sessionId, promptId, conversationId }
      }
    }
  })
}

type SharedApprovalTarget = Extract<
  NonNullable<GatewayDecision['target']>,
  { kind: 'sharedBotApproval' }
>
type DecisionCommand = Extract<Parameters<GatewayCommandEffect>[0], { type: 'answerDecision' }>

export async function answerGatewaySharedBotApproval(
  target: SharedApprovalTarget,
  command: DecisionCommand,
  context: EffectContext
): ReturnType<GatewayCommandEffect> {
  const { sessionId, promptId } = target
  const entry = sharedBotPendingApprovals.get(sessionId, promptId)
  if (
    !entry ||
    (target.conversationId !== undefined && entry.conversationId !== target.conversationId) ||
    sourceRevision(entry) !== context.decision?.sourceRevision
  ) {
    return { status: 'conflict' }
  }
  const mayRespond = (pending: ScopedSharedBotPendingApproval) =>
    !context.admit() &&
    (context.channel === 'desktop' || pending.ownerAccountId === context.actor.accountId) &&
    sharedApprovalAccess().allows(pending)
  if (!mayRespond(entry)) {
    return { status: context.admit() ?? 'refused' }
  }
  const { answer } = command
  if (entry.kind !== 'question' && answer.kind !== 'choice') {
    return { status: 'refused' }
  }
  if (
    entry.kind === 'question' &&
    (answer.kind === 'text' || answer.kind === 'choice') &&
    (entry.questions?.length ?? 0) > 1
  ) {
    return { status: 'refused' }
  }
  const isDisclosure = entry.kind === 'discussion_disclosure'
  if (
    isDisclosure &&
    !(answer.kind === 'choice' && disclosureChoices(entry).some(({ id }) => id === answer.choiceId))
  ) {
    return { status: 'refused' }
  }
  const result = await respondToSharedBotPendingApproval(
    {
      sessionId,
      promptId,
      ...(answer.kind === 'choice'
        ? // A reason typed beside a disclosure is for the owner's bot; it must never be sent as the turn.
          { optionId: answer.choiceId, ...(isDisclosure ? {} : { feedback: answer.reason }) }
        : answer.kind === 'text'
          ? { textAnswer: answer.text }
          : {
              answers: answer.answers.map(({ questionId, values, other }) => ({
                questionId,
                optionIds: values,
                ...(other !== undefined ? { other } : {})
              }))
            })
    },
    { canAccess: mayRespond }
  )
  if (result.ok) {
    // The registry removes the card for both renderers and the Gateway shadow in the same change.
    return { status: 'applied', resourceId: command.attentionId }
  }
  return {
    status:
      context.admit() ??
      (sharedBotPendingApprovals.get(sessionId, promptId) === entry ? 'refused' : 'conflict')
  }
}
