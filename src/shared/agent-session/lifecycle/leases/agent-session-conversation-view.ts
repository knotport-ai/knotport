import type { AgentSessionLease, AgentSessionRecord } from '../agent-session-record'
import {
  sanitizeChatDisplayTitle,
  stripInternalTurnXml
} from '../../../agent-status/presentation/internal-turn-xml'

export type AgentSessionConversationView = Readonly<ReturnType<typeof agentSessionConversationView>>
export type AgentSessionOwnerObservation = AgentSessionConversationView['ownerObservation']

type ConversationFacts = Omit<AgentSessionRecord, 'lease'> & {
  lease: Omit<AgentSessionLease, 'minimumNextFence'> & { minimumNextFence?: unknown }
}

export const AGENT_SESSION_FOUNDING_FENCE = 1

export function agentSessionNeverStarted({
  lease,
  providerHandleChain
}: ConversationFacts): boolean {
  return (
    lease.claimStatus === 'released' &&
    lease.runtimeFence === AGENT_SESSION_FOUNDING_FENCE &&
    lease.minimumNextFence === undefined &&
    lease.ownerProcess === null &&
    lease.reservedSpawnToken === null &&
    lease.handoffStage === null &&
    providerHandleChain.length === 0
  )
}

/** Strips leading internal turn XML from persisted conversation titles and last-turn previews. */
export function sanitizeAgentSessionRecordDisplayText<
  R extends Pick<AgentSessionRecord, 'conversationName' | 'conversationNameSource' | 'lastTurn'>
>(record: R): R {
  const cleanName =
    record.conversationName !== undefined
      ? sanitizeChatDisplayTitle(record.conversationName)
      : undefined
  const nameChanged = cleanName !== undefined && cleanName !== record.conversationName
  const cleanPrompt =
    record.lastTurn && record.lastTurn.prompt
      ? stripInternalTurnXml(record.lastTurn.prompt)
      : undefined
  const promptChanged =
    cleanPrompt !== undefined && record.lastTurn && cleanPrompt !== record.lastTurn.prompt
  if (!nameChanged && !promptChanged) {
    return record
  }
  const next: R = { ...record }
  if (nameChanged) {
    if (cleanName === null) {
      delete next.conversationName
      delete next.conversationNameSource
    } else {
      next.conversationName = cleanName
    }
  }
  if (promptChanged && record.lastTurn) {
    next.lastTurn = { ...record.lastTurn, prompt: cleanPrompt }
  }
  return next
}

export function agentSessionConversationView(record: ConversationFacts) {
  const {
    lease,
    acquiredAccount: _acquiredAccount,
    codexEffortChoices: _effortChoices,
    codexEffortRecovery: _effortRecovery,
    codexEffortAccountSequence: _effortAccountSequence,
    ...conversation
  } = record
  const sanitizedConversation = sanitizeAgentSessionRecordDisplayText(conversation)
  const {
    claimStatus,
    handoffStage,
    handoffOperationId,
    ownerProcess,
    reservedSpawnToken,
    provenHandleLinkId,
    leaseDeadlineAt,
    lastRenewedAt,
    deathEvidence,
    unreconciled
  } = lease
  return {
    ...sanitizedConversation,
    currentFence: lease.runtimeFence,
    neverStarted: agentSessionNeverStarted(record),
    ownerObservation: {
      claimStatus,
      handoffStage,
      handoffOperationId,
      ownerProcess,
      reservedSpawnToken,
      provenHandleLinkId,
      leaseDeadlineAt,
      lastRenewedAt,
      deathEvidence,
      unreconciled
    }
  } as const
}
