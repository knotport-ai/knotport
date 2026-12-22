// Main-process responder that delivers owner approval/question decisions to a Bot's local
// structured agent session host and clears the pending entry immediately on acceptance.
import { randomUUID } from 'node:crypto'
import type { AgentJournalApprovalItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  agentSessionPromptQuestions,
  type AgentSessionQuestionAnswer
} from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotNonOwnerDecision
} from '../../../shared/bots/shared-bot-pending-approvals'
import type { ConversationChat } from '../../external-conversations/external-conversation-chat'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  sharedBotPendingApprovals,
  type ScopedSharedBotPendingApproval,
  type SharedBotPendingApprovalRegistry
} from './shared-bot-approval-registry'

export const SHARED_BOT_FALLBACK_ALLOW_OPTION_ID = '__allow__'
export const SHARED_BOT_FALLBACK_DENY_OPTION_ID = '__deny__'

function resolveApprovalOptionId(
  body: AgentJournalApprovalItem,
  requestedOptionId: string | undefined
): string | null {
  if (!requestedOptionId) {
    return null
  }
  const exact = body.options.find((option) => option.id === requestedOptionId)
  if (exact) {
    return exact.id
  }
  if (requestedOptionId === SHARED_BOT_FALLBACK_ALLOW_OPTION_ID) {
    const allow =
      body.options.find((option) => option.intent === 'allow_once') ??
      body.options.find((option) => option.intent === 'allow_always')
    return allow?.id ?? null
  }
  if (requestedOptionId === SHARED_BOT_FALLBACK_DENY_OPTION_ID) {
    const deny =
      body.options.find((option) => option.intent === 'reject_once') ??
      body.options.find((option) => option.intent === 'reject_always')
    return deny?.id ?? null
  }
  return null
}

function resolveNonOwnerDecision(
  input: SharedBotApprovalRespondInput
): SharedBotNonOwnerDecision | null {
  if (input.decision) {
    return input.decision
  }
  if (input.optionId === 'approve' || input.optionId === SHARED_BOT_FALLBACK_ALLOW_OPTION_ID) {
    return 'approve'
  }
  if (input.optionId === 'approve_and_trust') {
    return 'approve_and_trust'
  }
  if (input.optionId === 'deny' || input.optionId === SHARED_BOT_FALLBACK_DENY_OPTION_ID) {
    return 'deny'
  }
  return null
}

export async function respondToSharedBotPendingApproval(
  input: SharedBotApprovalRespondInput & { answers?: AgentSessionQuestionAnswer[] },
  deps?: {
    getHost?: () => Pick<ConversationChat, 'currentWork' | 'respondToPrompt' | 'deps'> | null
    registry?: SharedBotPendingApprovalRegistry
    canAccess?: (entry: ScopedSharedBotPendingApproval) => boolean
    now?: () => number
  }
): Promise<SharedBotApprovalRespondResult> {
  const registry = deps?.registry ?? sharedBotPendingApprovals
  const existingEntry = registry.get(input.sessionId, input.promptId)
  const canAccess = deps?.canAccess
  const authorized = () =>
    !canAccess ||
    (existingEntry !== undefined &&
      registry.get(input.sessionId, input.promptId) === existingEntry &&
      canAccess(existingEntry))
  if (!authorized()) {
    return { ok: false, error: 'This approval request is no longer pending.' }
  }
  if (
    registry.hasLocalResolver(input.sessionId, input.promptId) ||
    existingEntry?.kind === 'non_owner_request' ||
    input.decision !== undefined
  ) {
    // A host's own question takes its answer as text, as the Bot's do.
    const decision =
      resolveNonOwnerDecision(input) ??
      (existingEntry?.kind === 'question' && input.textAnswer?.trim() ? 'approve' : null)
    if (!decision) {
      return { ok: false, error: 'A valid approval decision is required.' }
    }
    const guidance = (input.guidance ?? input.feedback ?? input.textAnswer)?.trim() || undefined
    const resolved = registry.resolveLocalApproval(input.sessionId, input.promptId, {
      decision,
      ...(guidance ? { guidance } : {})
    })
    if (resolved) {
      return { ok: true }
    }
    registry.remove(input.sessionId, input.promptId)
    return { ok: false, error: 'This approval request is no longer pending.' }
  }
  const host = (deps?.getHost ?? getStructuredAgentSessionHost)()
  if (!host) {
    return { ok: false, error: 'Structured agent session host unavailable.' }
  }
  const work = await host.currentWork(input.sessionId)
  if (!authorized()) {
    return { ok: false, error: 'This approval request is no longer pending.' }
  }
  const item = work?.actionablePrompts().find((entry) => entry.itemId === input.promptId)
  if (!item) {
    registry.remove(input.sessionId, input.promptId)
    return { ok: false, error: 'This approval request is no longer pending.' }
  }
  const conversation = host.deps.store.getConversation(input.sessionId)
  if (!conversation) {
    registry.remove(input.sessionId, input.promptId)
    return { ok: false, error: 'Bot session is no longer active.' }
  }

  let kind: 'approval' | 'question'
  let fields: Record<string, unknown>

  if (item.body.kind === 'approval') {
    const optionId = resolveApprovalOptionId(item.body, input.optionId)
    if (!optionId) {
      return { ok: false, error: 'Selected approval option is not available.' }
    }
    kind = 'approval'
    const feedback = input.feedback?.trim()
    fields = {
      itemId: item.itemId,
      expectedRevision: item.revision,
      optionId,
      ...(feedback ? { feedback } : {})
    }
  } else if (item.body.kind === 'question') {
    kind = 'question'
    const questions = agentSessionPromptQuestions(item.body)
    const first = questions[0]
    if (input.answers !== undefined) {
      fields = { itemId: item.itemId, expectedRevision: item.revision, answers: input.answers }
    } else if (input.textAnswer !== undefined) {
      if (questions.length !== 1 || !first) {
        return { ok: false, error: 'Question cannot accept a text reply.' }
      }
      fields = {
        itemId: item.itemId,
        expectedRevision: item.revision,
        answers: [{ questionId: first.id, optionIds: [], other: input.textAnswer }]
      }
    } else if (input.optionId !== undefined) {
      if (questions.length > 1 && !input.optionId.startsWith('question-group:')) {
        return { ok: false, error: 'All questions must be answered.' }
      }
      const matchedQuestionOption =
        questions.length === 1 &&
        first &&
        first.options.some((option) => option.id === input.optionId)
      fields = matchedQuestionOption
        ? {
            itemId: item.itemId,
            expectedRevision: item.revision,
            answers: [{ questionId: first.id, optionIds: [input.optionId] }]
          }
        : {
            itemId: item.itemId,
            expectedRevision: item.revision,
            optionId: input.optionId
          }
    } else {
      return { ok: false, error: 'An answer is required.' }
    }
  } else {
    registry.remove(input.sessionId, input.promptId)
    return { ok: false, error: 'This prompt cannot be answered here.' }
  }

  const now = deps?.now?.() ?? Date.now()
  const envelope = {
    sessionId: input.sessionId,
    clientOperationId: createStructuredAgentSessionOperationId(randomUUID, now),
    expectedRuntimeFence: conversation.currentFence,
    payloadFingerprint: computeAgentSessionPayloadFingerprint({
      method: `agentSession.respondTo:${kind}`,
      sessionId: input.sessionId,
      fields
    })
  }

  try {
    const result = await host.respondToPrompt(
      { callerKey: `trusted-local:shared-bot-owner:${input.sessionId}` },
      {
        envelope,
        kind,
        itemId: item.itemId,
        expectedRevision: item.revision,
        ...(canAccess
          ? {
              beforeCommit: () => {
                if (!authorized()) {
                  throw new Error('This approval request is no longer pending.')
                }
              }
            }
          : {}),
        ...(typeof fields.optionId === 'string' ? { optionId: fields.optionId } : {}),
        ...(Array.isArray(fields.answers) ? { answers: fields.answers } : {}),
        ...(typeof fields.feedback === 'string' ? { feedback: fields.feedback } : {})
      }
    )
    if (result.ok) {
      registry.remove(input.sessionId, input.promptId)
      return { ok: true }
    }
    const { code, message } = result.refusal
    if (code === 'agent_session_already_resolved' || code === 'agent_session_item_revision_stale') {
      registry.remove(input.sessionId, input.promptId)
    }
    return { ok: false, error: message || 'Could not deliver approval response.' }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not deliver approval response.'
    }
  }
}
