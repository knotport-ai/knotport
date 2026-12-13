// Pure delegation state machine, role matrix, and contacts boundary guards mirroring
// `knotport-server/src/delegations/models.rs` and `GROUP-CHAT-FUSION-DESIGN.md` §3.2.
import {
  checkDelegationActorRole,
  checkDelegationCreatePolicy,
  checkPassToPersonPolicy,
  delegationDirection
} from './delegation-policy'

export {
  checkDelegationActorRole,
  checkDelegationCreatePolicy,
  checkPassToPersonPolicy,
  delegationDirection
}

export const DELEGATION_STATES = [
  'requested',
  'accepted',
  'asked_back',
  'done',
  'declined',
  'withdrawn',
  'failed'
] as const
export type DelegationState = (typeof DELEGATION_STATES)[number]

export const DELEGATION_OPEN_STATES = ['requested', 'accepted', 'asked_back'] as const
export type OpenDelegationState = (typeof DELEGATION_OPEN_STATES)[number]

export const DELEGATION_TERMINAL_STATES = ['done', 'declined', 'withdrawn', 'failed'] as const
export type TerminalDelegationState = (typeof DELEGATION_TERMINAL_STATES)[number]

export type DelegationResumeState = 'requested' | 'accepted'
export type DelegationParticipantKind = 'person' | 'bot'
export type DelegationPurpose = 'handoff' | 'question'
export type WhoCanDelegateToMe = 'contacts' | 'nobody'

export const DELEGATION_EVENT_KINDS = [
  'created',
  'accepted',
  'asked_back',
  'answered',
  'completed',
  'declined',
  'passed_to_person',
  'failed',
  'withdrawn'
] as const
export type DelegationEventKind = (typeof DELEGATION_EVENT_KINDS)[number]

export const DELEGATION_TRANSITIONS = [
  'accept',
  'ask_back',
  'answer',
  'complete',
  'decline',
  'pass_to_person',
  'fail',
  'withdraw'
] as const
export type DelegationTransition = (typeof DELEGATION_TRANSITIONS)[number]

export type DelegationDirection =
  | 'person_to_own_bot'
  | 'person_to_other_bot'
  | 'person_to_person'
  | 'bot_to_person'
  | 'bot_to_bot'

export type DelegationStateErrorCode =
  | 'INVALID_REQUEST'
  | 'DELEGATION_FORBIDDEN'
  | 'DELEGATION_CONTACTS_ONLY'
  | 'DELEGATION_DISABLED'
  | 'DELEGATION_PASS_NOT_ALLOWED'
  | 'DELEGATION_STATE_CONFLICT'
  | 'CHAT_BLOCKED'

export type DelegationValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DelegationStateErrorCode; message: string }

export type DelegationCoreRecord = {
  fromKind: DelegationParticipantKind
  fromAccountId: string
  fromBotId: string | null
  toKind: DelegationParticipantKind
  toAccountId: string
  toBotId: string | null
  passedFromBotId: string | null
  passToOwner: boolean
  state: DelegationState
  resumeTo: DelegationResumeState | null
  questionText: string | null
  questionAskerKind: DelegationParticipantKind | null
  questionAskerId: string | null
  resultText: string | null
  resultAttachmentIds: readonly string[]
  declineReason: string | null
  version: number
}

const TRANSITION_EVENT_KIND: Record<DelegationTransition, DelegationEventKind> = {
  accept: 'accepted',
  ask_back: 'asked_back',
  answer: 'answered',
  complete: 'completed',
  decline: 'declined',
  pass_to_person: 'passed_to_person',
  fail: 'failed',
  withdraw: 'withdrawn'
}

export function transitionEventKind(transition: DelegationTransition): DelegationEventKind {
  return TRANSITION_EVENT_KIND[transition]
}

export function isTerminalDelegationState(state: DelegationState): boolean {
  return state === 'done' || state === 'declined' || state === 'withdrawn' || state === 'failed'
}

export function isOpenDelegationState(state: DelegationState): boolean {
  return !isTerminalDelegationState(state)
}

/**
 * Pure state-machine transition check mirroring `validate_transition` in `knotport-server`.
 */
export function validateDelegationTransition(
  fromState: DelegationState,
  resumeTo: DelegationResumeState | null,
  toKind: DelegationParticipantKind,
  transition: DelegationTransition
): DelegationValidationResult<{ nextState: DelegationState; eventKind: DelegationEventKind }> {
  const conflict = (message: string): DelegationValidationResult<never> => ({
    ok: false,
    code: 'DELEGATION_STATE_CONFLICT',
    message
  })
  const ok = (nextState: DelegationState) => ({
    ok: true as const,
    value: { nextState, eventKind: TRANSITION_EVENT_KIND[transition] }
  })

  switch (transition) {
    case 'accept':
      return fromState === 'requested'
        ? ok('accepted')
        : conflict('Delegation can only be accepted from the requested state.')
    case 'ask_back':
      return fromState === 'requested' || fromState === 'accepted'
        ? ok('asked_back')
        : conflict('Clarifying questions can only be asked while requested or accepted.')
    case 'answer':
      if (fromState !== 'asked_back') {
        return conflict('Delegation can only be answered from the asked_back state.')
      }
      if (resumeTo === 'accepted') {
        return ok('accepted')
      }
      if (resumeTo === 'requested' || resumeTo === null) {
        return ok('requested')
      }
      return conflict('Delegation has an invalid resume_to state.')
    case 'complete':
      return fromState === 'accepted'
        ? ok('done')
        : conflict('Delegation can only be completed after it is accepted.')
    case 'decline':
      return fromState === 'requested' || fromState === 'accepted'
        ? ok('declined')
        : conflict('Delegation can only be declined while requested or accepted.')
    case 'pass_to_person':
      if (toKind !== 'bot') {
        return conflict('Only bot-targeted delegations can be passed to a person.')
      }
      return fromState === 'requested' || fromState === 'accepted'
        ? ok('requested')
        : conflict('Delegation can only be passed to a person while requested or accepted.')
    case 'fail':
      if (toKind !== 'bot') {
        return conflict('Only bot-targeted delegations can transition to failed.')
      }
      return fromState === 'requested' || fromState === 'accepted'
        ? ok('failed')
        : conflict('Delegation can only fail while requested or accepted.')
    case 'withdraw':
      return isOpenDelegationState(fromState)
        ? ok('withdrawn')
        : conflict('Delegation cannot be withdrawn once settled.')
  }
}

export type ApplyDelegationTransitionInput =
  | { transition: 'accept'; actorAccountId: string }
  | { transition: 'ask_back'; actorAccountId: string; questionText: string }
  | { transition: 'answer'; actorAccountId: string; answerText: string }
  | {
      transition: 'complete'
      actorAccountId: string
      resultText?: string | null
      resultAttachmentIds?: readonly string[]
    }
  | { transition: 'decline'; actorAccountId: string; reason?: string | null }
  | {
      transition: 'pass_to_person'
      actorAccountId: string
      isAcceptedContact: boolean
      isBlocked: boolean
      targetWhoCanDelegateToMe: WhoCanDelegateToMe
      letAgentPassToMe: boolean
    }
  | { transition: 'fail'; actorAccountId: string; reason?: string | null }
  | { transition: 'withdraw'; actorAccountId: string }

/**
 * Applies a validated transition to an immutable `DelegationCoreRecord`, mirroring server side effects.
 */
export function applyDelegationTransition(
  record: DelegationCoreRecord,
  input: ApplyDelegationTransitionInput
): DelegationValidationResult<{ next: DelegationCoreRecord; eventKind: DelegationEventKind }> {
  const roleCheck = checkDelegationActorRole(record, input.actorAccountId, input.transition)
  if (!roleCheck.ok) {
    return roleCheck
  }
  const stateCheck = validateDelegationTransition(
    record.state,
    record.resumeTo,
    record.toKind,
    input.transition
  )
  if (!stateCheck.ok) {
    return stateCheck
  }
  const { nextState, eventKind } = stateCheck.value
  const nextVersion = record.version + 1

  const next = (patch: Partial<DelegationCoreRecord>) => ({
    ok: true as const,
    value: { next: { ...record, ...patch, state: nextState, version: nextVersion }, eventKind }
  })
  const invalid = (message: string): DelegationValidationResult<never> => ({
    ok: false,
    code: 'INVALID_REQUEST',
    message
  })

  switch (input.transition) {
    case 'accept':
      return next({})
    case 'ask_back': {
      const trimmed = input.questionText.trim()
      if (!trimmed) {
        return invalid('Question text must not be empty.')
      }
      return next({
        resumeTo: record.state === 'accepted' ? 'accepted' : 'requested',
        questionText: trimmed,
        questionAskerKind: record.toKind,
        questionAskerId: record.toKind === 'bot' ? record.toBotId : record.toAccountId
      })
    }
    case 'answer':
      if (!input.answerText.trim()) {
        return invalid('Answer text must not be empty.')
      }
      return next({
        resumeTo: null,
        questionText: null,
        questionAskerKind: null,
        questionAskerId: null
      })
    case 'complete': {
      const resultText = input.resultText?.trim() || null
      const attachments = input.resultAttachmentIds ?? []
      if (!resultText && attachments.length === 0) {
        return invalid('Completing a delegation requires result text or at least one attachment.')
      }
      return next({ resultText, resultAttachmentIds: [...attachments] })
    }
    case 'decline':
    case 'fail':
      return next({ declineReason: input.reason?.trim() || null })
    case 'pass_to_person': {
      const policyCheck = checkPassToPersonPolicy({
        fromAccountId: record.fromAccountId,
        toAccountId: record.toAccountId,
        passToOwner: record.passToOwner,
        letAgentPassToMe: input.letAgentPassToMe,
        isAcceptedContact: input.isAcceptedContact,
        isBlocked: input.isBlocked,
        targetWhoCanDelegateToMe: input.targetWhoCanDelegateToMe
      })
      return policyCheck.ok
        ? next({ passedFromBotId: record.toBotId, toKind: 'person', toBotId: null })
        : policyCheck
    }
    case 'withdraw':
      return next({
        resumeTo: null,
        questionText: null,
        questionAskerKind: null,
        questionAskerId: null
      })
  }
}
