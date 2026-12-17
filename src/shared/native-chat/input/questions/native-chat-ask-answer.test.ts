import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../native-chat-types'
import { scanPendingAsks } from '../native-chat-ask'
import type { AgentJournalSubmission } from '../../../agent-session/journal/agent-session-journal-types'
import { STRUCTURED_AGENT_SESSION_SUBMISSION_MISSING } from '../../../agent-session/requests/structured-agent-session-send-evidence'
import {
  nativeChatAnswerGivenBack,
  nativeChatAnswerQueued,
  type NativeChatAnswerOperation,
  type NativeChatAnswerSource
} from './native-chat-ask-answer'

it('holds only the quoted question during a live queued handoff', () => {
  const ask = (title: string): NativeChatMessage => ({
    id: title,
    role: 'assistant',
    source: 'transcript',
    timestamp: null,
    blocks: [
      { type: 'tool-call', name: 'request_user_input_async', input: { questions: [{ title }] } }
    ]
  })
  const questions = [ask('Approve?\n---\nContext'), ask('Which files?')]
  const answer: NativeChatMessage = {
    id: 'send',
    role: 'user',
    source: 'transcript',
    timestamp: null,
    blocks: [{ type: 'text', text: '> Approve? --- Context\n\nYes' }],
    queuedMessageId: 'answer-1',
    deliveryState: 'unknown',
    awaitingSteerReceipt: true
  }
  for (const message of [
    { ...answer, deliveryState: 'pending' as const, awaitingSteerReceipt: undefined },
    answer
  ]) {
    const scan = scanPendingAsks([...questions, message])
    expect(scan.contributors.map((row) => row.sourceRowId)).toEqual(['Which files?'])
    expect(scan.answerPending).toBeUndefined()
  }
  for (const change of [{ awaitingSteerReceipt: undefined }, { queuedMessageId: undefined }]) {
    expect(scanPendingAsks([...questions, { ...answer, ...change }]).contributors).toHaveLength(2)
  }
})

const sent: NativeChatAnswerOperation = { clientMessageId: 'answer-1', inFlight: false }

const submission = (
  dispatchState: AgentJournalSubmission['dispatchState'],
  link: Partial<Pick<AgentJournalSubmission, 'clientMessageId' | 'queuedMessageId' | 'reason'>> = {}
): AgentJournalSubmission => ({
  clientMessageId: 'answer-1',
  fence: 1,
  payloadFingerprint: 'answer',
  dispatchState,
  providerItemId: null,
  reason: null,
  submittedAt: 1,
  resolvedAt: dispatchState === 'pending' ? null : 2,
  ...link
})

const source = (over: Partial<NativeChatAnswerSource> = {}): NativeChatAnswerSource => ({
  submissions: [],
  queuedCards: [],
  working: false,
  ...over
})

describe('nativeChatAnswerGivenBack', () => {
  it('holds an answer the agent may still get', () => {
    // Recorded, with the receipt past the view: nothing in view yet.
    expect(nativeChatAnswerGivenBack(sent, source())).toBe(false)
    // Accepted before its delivered row rendered, even after the turn ended.
    expect(nativeChatAnswerGivenBack(sent, source({ submissions: [submission('accepted')] }))).toBe(
      false
    )
    expect(nativeChatAnswerGivenBack(sent, source({ submissions: [submission('pending')] }))).toBe(
      false
    )
    // A send still out has no message to judge yet.
    expect(nativeChatAnswerGivenBack({ inFlight: true }, source())).toBe(false)
  })

  it('gives a rejected answer back, judged by its newest attempt', () => {
    expect(nativeChatAnswerGivenBack(sent, source({ submissions: [submission('rejected')] }))).toBe(
      true
    )
    const handedOff = submission('pending', {
      clientMessageId: 'handoff-1',
      queuedMessageId: 'answer-1'
    })
    expect(
      nativeChatAnswerGivenBack(sent, source({ submissions: [submission('rejected'), handedOff] }))
    ).toBe(false)
  })

  it('gives a queued answer back once its card is gone with no handoff', () => {
    const queued: NativeChatAnswerOperation = { ...sent, queued: true }
    const card: NonNullable<NativeChatAnswerSource['queuedCards']>[number] = {
      messageId: 'answer-1',
      hold: 'turn'
    }
    expect(nativeChatAnswerGivenBack(queued, source({ queuedCards: [card] }))).toBe(false)
    const handedOff = submission('accepted', {
      clientMessageId: 'handoff-1',
      queuedMessageId: 'answer-1'
    })
    expect(nativeChatAnswerGivenBack(queued, source({ submissions: [handedOff] }))).toBe(false)
    expect(nativeChatAnswerGivenBack(queued, source())).toBe(true)
  })

  it('gives an answer in doubt back once the turn is over', () => {
    const unconfirmed: NativeChatAnswerOperation = { ...sent, unconfirmed: true }
    const inDoubt: {
      operation: NativeChatAnswerOperation
      submissions: AgentJournalSubmission[]
    }[] = [
      { operation: sent, submissions: [submission('unknown')] },
      {
        operation: sent,
        submissions: [
          submission('unknown', { reason: STRUCTURED_AGENT_SESSION_SUBMISSION_MISSING })
        ]
      },
      { operation: unconfirmed, submissions: [] }
    ]
    for (const { operation, submissions } of inDoubt) {
      expect(nativeChatAnswerGivenBack(operation, source({ submissions, working: true }))).toBe(
        false
      )
      expect(nativeChatAnswerGivenBack(operation, source({ submissions }))).toBe(true)
    }
  })
})

describe('nativeChatAnswerQueued', () => {
  it("counts only the host's card, never the client's own sending card", () => {
    expect(nativeChatAnswerQueued('answer-1', [{ messageId: 'answer-1', hold: 'sending' }])).toBe(
      false
    )
    expect(nativeChatAnswerQueued('answer-1', [{ messageId: 'answer-1', hold: 'turn' }])).toBe(true)
    expect(nativeChatAnswerQueued(undefined, [{ messageId: 'answer-1', hold: 'turn' }])).toBe(false)
  })
})
