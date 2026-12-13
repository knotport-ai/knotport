import { describe, expect, it } from 'vitest'
import {
  applyDelegationTransition,
  checkDelegationActorRole,
  checkDelegationCreatePolicy,
  checkPassToPersonPolicy,
  DELEGATION_TERMINAL_STATES,
  DELEGATION_TRANSITIONS,
  delegationDirection,
  isOpenDelegationState,
  isTerminalDelegationState,
  validateDelegationTransition,
  type DelegationCoreRecord
} from './delegation-state'

function makeRecord(overrides: Partial<DelegationCoreRecord> = {}): DelegationCoreRecord {
  return {
    fromKind: 'person',
    fromAccountId: 'acct-lin',
    fromBotId: null,
    toKind: 'bot',
    toAccountId: 'acct-shu',
    toBotId: 'bot-remember',
    passedFromBotId: null,
    passToOwner: true,
    state: 'requested',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: null,
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    ...overrides
  }
}

describe('delegation-state', () => {
  it('classifies all 5 valid directions including bot-to-bot and rejects self-handoff', () => {
    expect(
      delegationDirection({
        fromKind: 'person',
        fromAccountId: 'acct-shu',
        toKind: 'bot',
        toAccountId: 'acct-shu'
      })
    ).toBe('person_to_own_bot')
    expect(
      delegationDirection({
        fromKind: 'person',
        fromAccountId: 'acct-lin',
        toKind: 'bot',
        toAccountId: 'acct-shu'
      })
    ).toBe('person_to_other_bot')
    expect(
      delegationDirection({
        fromKind: 'person',
        fromAccountId: 'acct-shu',
        toKind: 'person',
        toAccountId: 'acct-lin'
      })
    ).toBe('person_to_person')
    expect(
      delegationDirection({
        fromKind: 'bot',
        fromAccountId: 'acct-lin',
        toKind: 'person',
        toAccountId: 'acct-shu'
      })
    ).toBe('bot_to_person')
    expect(
      delegationDirection({
        fromKind: 'bot',
        fromAccountId: 'acct-lin',
        fromBotId: 'bot-a',
        toKind: 'bot',
        toAccountId: 'acct-shu',
        toBotId: 'bot-b'
      })
    ).toBe('bot_to_bot')
    expect(
      delegationDirection({
        fromKind: 'bot',
        fromAccountId: 'acct-lin',
        fromBotId: 'bot-a',
        toKind: 'bot',
        toAccountId: 'acct-lin',
        toBotId: 'bot-a'
      })
    ).toBeNull()
  })

  it('validates legal state transitions matching the design table', () => {
    expect(validateDelegationTransition('requested', null, 'person', 'accept')).toEqual({
      ok: true,
      value: { nextState: 'accepted', eventKind: 'accepted' }
    })
    expect(validateDelegationTransition('requested', null, 'person', 'ask_back')).toEqual({
      ok: true,
      value: { nextState: 'asked_back', eventKind: 'asked_back' }
    })
    expect(validateDelegationTransition('accepted', null, 'bot', 'ask_back')).toEqual({
      ok: true,
      value: { nextState: 'asked_back', eventKind: 'asked_back' }
    })
    expect(validateDelegationTransition('asked_back', 'requested', 'person', 'answer')).toEqual({
      ok: true,
      value: { nextState: 'requested', eventKind: 'answered' }
    })
    expect(validateDelegationTransition('asked_back', 'accepted', 'bot', 'answer')).toEqual({
      ok: true,
      value: { nextState: 'accepted', eventKind: 'answered' }
    })
    expect(validateDelegationTransition('accepted', null, 'person', 'complete')).toEqual({
      ok: true,
      value: { nextState: 'done', eventKind: 'completed' }
    })
    expect(validateDelegationTransition('requested', null, 'bot', 'pass_to_person')).toEqual({
      ok: true,
      value: { nextState: 'requested', eventKind: 'passed_to_person' }
    })
    expect(validateDelegationTransition('accepted', null, 'bot', 'fail')).toEqual({
      ok: true,
      value: { nextState: 'failed', eventKind: 'failed' }
    })
    for (const open of ['requested', 'accepted', 'asked_back'] as const) {
      expect(isOpenDelegationState(open)).toBe(true)
      expect(validateDelegationTransition(open, null, 'person', 'withdraw')).toEqual({
        ok: true,
        value: { nextState: 'withdrawn', eventKind: 'withdrawn' }
      })
    }
  })

  it('rejects illegal transitions and freezes all terminal states', () => {
    expect(validateDelegationTransition('requested', null, 'person', 'complete').ok).toBe(false)
    expect(validateDelegationTransition('requested', null, 'person', 'pass_to_person').ok).toBe(
      false
    )
    expect(validateDelegationTransition('requested', null, 'person', 'fail').ok).toBe(false)

    for (const terminal of DELEGATION_TERMINAL_STATES) {
      expect(isTerminalDelegationState(terminal)).toBe(true)
      for (const transition of DELEGATION_TRANSITIONS) {
        const res = validateDelegationTransition(terminal, null, 'bot', transition)
        expect(res.ok).toBe(false)
        if (!res.ok) {
          expect(res.code).toBe('DELEGATION_STATE_CONFLICT')
        }
      }
    }
  })

  it('enforces sender vs target role matrix', () => {
    const rec = makeRecord({ fromAccountId: 'acct-lin', toAccountId: 'acct-shu' })
    expect(checkDelegationActorRole(rec, 'acct-shu', 'accept').ok).toBe(true)
    expect(checkDelegationActorRole(rec, 'acct-lin', 'accept')).toMatchObject({
      ok: false,
      code: 'DELEGATION_FORBIDDEN'
    })
    expect(checkDelegationActorRole(rec, 'acct-lin', 'withdraw').ok).toBe(true)
    expect(checkDelegationActorRole(rec, 'acct-shu', 'withdraw')).toMatchObject({
      ok: false,
      code: 'DELEGATION_FORBIDDEN'
    })
    expect(checkDelegationActorRole(rec, 'acct-lin', 'answer').ok).toBe(true)
    expect(checkDelegationActorRole(rec, 'acct-mei', 'complete')).toMatchObject({
      ok: false,
      code: 'DELEGATION_FORBIDDEN'
    })
  })

  it('enforces contacts boundary on creation and pass-to-person', () => {
    // Non-contact can delegate to an invited Bot
    expect(
      checkDelegationCreatePolicy({
        fromKind: 'person',
        fromAccountId: 'acct-mei',
        toKind: 'bot',
        toAccountId: 'acct-shu',
        isAcceptedContact: false,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toEqual({ ok: true, value: 'person_to_other_bot' })

    // Distinct bots can hand off via bot_to_bot; self-handoff is rejected
    expect(
      checkDelegationCreatePolicy({
        fromKind: 'bot',
        fromAccountId: 'acct-lin',
        fromBotId: 'bot-lin',
        toKind: 'bot',
        toAccountId: 'acct-shu',
        toBotId: 'bot-shu',
        isAcceptedContact: false,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'nobody'
      })
    ).toEqual({ ok: true, value: 'bot_to_bot' })

    expect(
      checkDelegationCreatePolicy({
        fromKind: 'bot',
        fromAccountId: 'acct-lin',
        fromBotId: 'bot-lin',
        toKind: 'bot',
        toAccountId: 'acct-lin',
        toBotId: 'bot-lin',
        isAcceptedContact: true,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toMatchObject({ ok: false, code: 'INVALID_REQUEST' })

    // Non-contact cannot delegate directly to a person
    expect(
      checkDelegationCreatePolicy({
        fromKind: 'person',
        fromAccountId: 'acct-mei',
        toKind: 'person',
        toAccountId: 'acct-shu',
        isAcceptedContact: false,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toMatchObject({ ok: false, code: 'DELEGATION_CONTACTS_ONLY' })

    // Target person disabled delegations
    expect(
      checkDelegationCreatePolicy({
        fromKind: 'person',
        fromAccountId: 'acct-lin',
        toKind: 'person',
        toAccountId: 'acct-shu',
        isAcceptedContact: true,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'nobody'
      })
    ).toMatchObject({ ok: false, code: 'DELEGATION_DISABLED' })

    // Pass-to-person rejects non-contact, passToOwner=false, and letAgentPassToMe=false
    expect(
      checkPassToPersonPolicy({
        fromAccountId: 'acct-mei',
        toAccountId: 'acct-shu',
        passToOwner: true,
        letAgentPassToMe: true,
        isAcceptedContact: false,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toMatchObject({ ok: false, code: 'DELEGATION_CONTACTS_ONLY' })

    expect(
      checkPassToPersonPolicy({
        fromAccountId: 'acct-lin',
        toAccountId: 'acct-shu',
        passToOwner: false,
        letAgentPassToMe: true,
        isAcceptedContact: true,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toMatchObject({ ok: false, code: 'DELEGATION_PASS_NOT_ALLOWED' })

    expect(
      checkPassToPersonPolicy({
        fromAccountId: 'acct-lin',
        toAccountId: 'acct-shu',
        passToOwner: true,
        letAgentPassToMe: false,
        isAcceptedContact: true,
        isBlocked: false,
        targetWhoCanDelegateToMe: 'contacts'
      })
    ).toMatchObject({ ok: false, code: 'DELEGATION_PASS_NOT_ALLOWED' })
  })

  it('preserves resumeTo across ask_back -> answer and rewrites target on pass_to_person', () => {
    const start = makeRecord({ state: 'requested', version: 1 })
    const accepted = applyDelegationTransition(start, {
      transition: 'accept',
      actorAccountId: 'acct-shu'
    })
    expect(accepted.ok).toBe(true)
    if (!accepted.ok) {
      return
    }
    expect(accepted.value.next.state).toBe('accepted')
    expect(accepted.value.next.version).toBe(2)

    const asked = applyDelegationTransition(accepted.value.next, {
      transition: 'ask_back',
      actorAccountId: 'acct-shu',
      questionText: 'EN only or ZH too?'
    })
    expect(asked.ok).toBe(true)
    if (!asked.ok) {
      return
    }
    expect(asked.value.next.state).toBe('asked_back')
    expect(asked.value.next.resumeTo).toBe('accepted')
    expect(asked.value.next.questionText).toBe('EN only or ZH too?')

    const answered = applyDelegationTransition(asked.value.next, {
      transition: 'answer',
      actorAccountId: 'acct-lin',
      answerText: 'Both please.'
    })
    expect(answered.ok).toBe(true)
    if (!answered.ok) {
      return
    }
    expect(answered.value.next.state).toBe('accepted')
    expect(answered.value.next.resumeTo).toBeNull()
    expect(answered.value.next.questionText).toBeNull()

    const passed = applyDelegationTransition(answered.value.next, {
      transition: 'pass_to_person',
      actorAccountId: 'acct-shu',
      isAcceptedContact: true,
      isBlocked: false,
      targetWhoCanDelegateToMe: 'contacts',
      letAgentPassToMe: true
    })
    expect(passed.ok).toBe(true)
    if (!passed.ok) {
      return
    }
    expect(passed.value.next.state).toBe('requested')
    expect(passed.value.next.toKind).toBe('person')
    expect(passed.value.next.toBotId).toBeNull()
    expect(passed.value.next.passedFromBotId).toBe('bot-remember')
  })
})
