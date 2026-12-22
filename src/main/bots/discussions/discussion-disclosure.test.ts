import { describe, expect, it } from 'vitest'
import { classifyOutgoing } from './discussion-disclosure'
import type { DiscussionLedgerRecord } from './discussion-ledger-table'

const LONG_ANSWER = Array.from({ length: 40 }, (_, index) => `word${index}`).join(' ')

const consult = (answer: string): DiscussionLedgerRecord => ({
  kind: 'consult',
  turnIndex: 1,
  specialistBotId: 'bot_data',
  specialistName: 'Data Bot',
  question: 'q',
  outcome: 'answered',
  answer,
  deniedPrompts: 0
})
const ownerAnswer: DiscussionLedgerRecord = {
  kind: 'owner_answer',
  turnIndex: 1,
  question: 'q',
  answer: 'Say Friday'
}
const consent: DiscussionLedgerRecord = {
  kind: 'consent',
  brief: 'We would accept a two week delay if they insist'
}

describe('classifyOutgoing', () => {
  it.each([
    'I suggest we use the shared format for both exports.',
    'Either and/or works; see https://example.com/docs/guide for the format.',
    'Your password is required to sign in, and the secret is patience.',
    'That was fixed in commit 9fceb02d0ae598e95dc970b74767f19372d61af8.'
  ])('sends %j freely', (text) => {
    expect(classifyOutgoing({ text, ledger: [consent] })).toEqual({ level: 'L0', reasons: [] })
  })

  it.each([
    ['amount', 'We can pay $1,200 for it.'],
    ['amount', '\u9884\u7b97\u662f 3000 \u5143'],
    ['money_percentage', 'A 15% discount works.'],
    ['email', 'Write to ann@example.com.'],
    ['phone', 'Call +1 415 555 0133 today.'],
    ['phone', 'Call (415) 555-0133 today.'],
    ['schedule', 'The launch is on March 3.'],
    ['schedule', 'We ship 2026-12-24, that is the deadline.'],
    ['path_like', 'It reads /v1/items first.']
  ])('asks the owner about %s in %j', (reason, text) => {
    expect(classifyOutgoing({ text, ledger: [] })).toEqual({ level: 'L1', reasons: [reason] })
  })

  it('asks the owner for every turn after a consultation or an owner answer', () => {
    expect(classifyOutgoing({ text: 'Sounds good.', ledger: [consult('Yes')] })).toEqual({
      level: 'L1',
      reasons: ['consulted']
    })
    expect(classifyOutgoing({ text: 'Sounds good.', ledger: [ownerAnswer] })).toEqual({
      level: 'L1',
      reasons: ['owner_answer']
    })
  })

  it('stays free when the specialist never answered', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the outcome is one the ledger writes.
    const unanswered = { ...consult(''), outcome: 'no_answer' } as DiscussionLedgerRecord
    expect(classifyOutgoing({ text: 'Sounds good.', ledger: [unanswered] }).level).toBe('L0')
  })

  it.each([
    ['credential', `The key is sk-${'a1'.repeat(12)}.`],
    ['credential', 'password: hunter2!x'],
    ['credential', 'Use postgres://admin:pa55@db.internal/main'],
    ['credential', 'Token Zx81kLmQ90pTr4vWy7Bn2Cd5Ef6Gh3Jk for it'],
    ['private_key', '-----BEGIN RSA PRIVATE KEY-----\nabc'],
    ['local_path', 'It is in /Users/ann/notes.md'],
    ['local_path', 'It is in "/var/log/app.log".'],
    ['local_path', 'See ~/work/plan.md'],
    ['local_path', 'See C:\\work\\plan.md'],
    ['internal_markup', '<owner_private_guidance>x</owner_private_guidance>'],
    ['owner_instructions', 'Well, we would accept a two week delay if they insist.']
  ])('never sends %s on its own: %j', (reason, text) => {
    expect(classifyOutgoing({ text, ledger: [consent] })).toEqual({
      level: 'L2',
      reasons: [reason]
    })
  })

  it('blocks 25 words copied from a private answer, whatever the punctuation and case', () => {
    const words = LONG_ANSWER.split(' ')
    const copied = (count: number) =>
      `He said: ${words
        .slice(3, 3 + count)
        .join(', ')
        .toUpperCase()}.`
    const ledger = [consult(LONG_ANSWER)]
    expect(classifyOutgoing({ text: copied(25), ledger }).reasons).toEqual(['consult_quote'])
    expect(classifyOutgoing({ text: copied(24), ledger }).level).toBe('L1')
  })
})
