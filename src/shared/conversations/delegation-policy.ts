// Pure role-matrix and contacts-boundary guards for chat delegations (`GROUP-CHAT-FUSION-DESIGN.md` §3.2).
import type {
  DelegationCoreRecord,
  DelegationDirection,
  DelegationParticipantKind,
  DelegationTransition,
  DelegationValidationResult,
  WhoCanDelegateToMe
} from './delegation-state'

export function delegationDirection(input: {
  fromKind: DelegationParticipantKind
  fromAccountId: string
  fromBotId?: string | null
  toKind: DelegationParticipantKind
  toAccountId: string
  toBotId?: string | null
}): DelegationDirection | null {
  if (input.fromKind === 'bot' && input.toKind === 'bot') {
    if (input.fromBotId && input.toBotId && input.fromBotId === input.toBotId) {
      return null
    }
    return 'bot_to_bot'
  }
  if (input.fromKind === 'bot') {
    return 'bot_to_person'
  }
  if (input.toKind === 'person') {
    return 'person_to_person'
  }
  return input.fromAccountId === input.toAccountId ? 'person_to_own_bot' : 'person_to_other_bot'
}

export function checkDelegationActorRole(
  record: Pick<DelegationCoreRecord, 'fromAccountId' | 'toAccountId'>,
  actorAccountId: string,
  transition: DelegationTransition
): DelegationValidationResult<void> {
  const requiresSender = transition === 'answer' || transition === 'withdraw'
  const allowedAccountId = requiresSender ? record.fromAccountId : record.toAccountId
  if (actorAccountId !== allowedAccountId) {
    return {
      ok: false,
      code: 'DELEGATION_FORBIDDEN',
      message: requiresSender
        ? 'Only the original sender may perform this delegation action.'
        : 'Only the delegation target may perform this delegation action.'
    }
  }
  return { ok: true, value: undefined }
}

export function checkDelegationCreatePolicy(input: {
  fromKind: DelegationParticipantKind
  fromAccountId: string
  fromBotId?: string | null
  toKind: DelegationParticipantKind
  toAccountId: string
  toBotId?: string | null
  isAcceptedContact: boolean
  isBlocked: boolean
  targetWhoCanDelegateToMe: WhoCanDelegateToMe
}): DelegationValidationResult<DelegationDirection> {
  const direction = delegationDirection(input)
  if (!direction) {
    return {
      ok: false,
      code: 'INVALID_REQUEST',
      message: 'A bot cannot delegate to itself.'
    }
  }
  if (input.toKind === 'person' && input.fromAccountId !== input.toAccountId) {
    if (input.isBlocked) {
      return {
        ok: false,
        code: 'CHAT_BLOCKED',
        message: 'Delegation is not allowed with a blocked account.'
      }
    }
    if (!input.isAcceptedContact) {
      return {
        ok: false,
        code: 'DELEGATION_CONTACTS_ONLY',
        message: 'Only accepted contacts can delegate to this person.'
      }
    }
    if (input.targetWhoCanDelegateToMe !== 'contacts') {
      return {
        ok: false,
        code: 'DELEGATION_DISABLED',
        message: 'This person does not accept delegations.'
      }
    }
  }
  return { ok: true, value: direction }
}

export function checkPassToPersonPolicy(input: {
  fromAccountId: string
  toAccountId: string
  passToOwner: boolean
  letAgentPassToMe: boolean
  isAcceptedContact: boolean
  isBlocked: boolean
  targetWhoCanDelegateToMe: WhoCanDelegateToMe
}): DelegationValidationResult<void> {
  if (input.fromAccountId !== input.toAccountId) {
    if (input.isBlocked) {
      return {
        ok: false,
        code: 'CHAT_BLOCKED',
        message: 'Delegation cannot be passed to a blocked account.'
      }
    }
    if (!input.isAcceptedContact) {
      return {
        ok: false,
        code: 'DELEGATION_CONTACTS_ONLY',
        message: 'Only accepted contacts can have a bot pass a delegation to its owner.'
      }
    }
    if (input.targetWhoCanDelegateToMe !== 'contacts') {
      return {
        ok: false,
        code: 'DELEGATION_DISABLED',
        message: 'The bot owner does not accept delegations.'
      }
    }
  }
  if (!input.passToOwner || !input.letAgentPassToMe) {
    return {
      ok: false,
      code: 'DELEGATION_PASS_NOT_ALLOWED',
      message: 'Passing this delegation to the bot owner is not allowed.'
    }
  }
  return { ok: true, value: undefined }
}
