import { expect, it } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { nativeChatResendTargets, plainResendText } from './native-chat-resend-targets'

const id = agentJournalSubmissionKey('client')
const sent: AgentJournalSubmission = {
  clientMessageId: 'client',
  dispatchState: 'accepted',
  submittedAt: 1,
  resolvedAt: 2,
  reason: null,
  providerItemId: 'provider',
  fence: 1,
  payloadFingerprint: 'test'
}
function row(fields: Partial<AgentJournalMessageItem> = {}): AgentJournalRenderItem {
  return {
    itemId: id,
    revision: 1,
    sequence: 1,
    observedAt: 1,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'An ordinary prompt' }],
      typedBy: { by: 'host' },
      ...fields
    }
  }
}

it('matches only accepted original prompts and recognizes a restored provider key', () => {
  const restored = { ...row(), itemId: 'provider' }
  expect(nativeChatResendTargets([row()], [sent], undefined).get(id)?.original).toBe(
    'An ordinary prompt'
  )
  expect(nativeChatResendTargets([restored], [sent], undefined).has('provider')).toBe(true)
  for (const dispatchState of ['pending', 'unknown', 'rejected'] as const) {
    expect(nativeChatResendTargets([row()], [{ ...sent, dispatchState }], undefined).size).toBe(0)
  }
  expect(nativeChatResendTargets([row()], [], undefined).size).toBe(0)
  expect(nativeChatResendTargets([row()], [{ ...sent, origin: 'host' }], undefined).size).toBe(0)
  expect(
    nativeChatResendTargets([row()], [sent], undefined, { [id]: { state: 'posted' } }).size
  ).toBe(0)
})

it('ignores shortened, automated, agent, child, non-owner and rich inputs', () => {
  const inputs = [
    { ...row(), shortened: true as const },
    { ...row(), agentId: 'child' },
    row({ typedBy: undefined }),
    row({ typedBy: { by: 'agent' } }),
    row({ role: 'assistant' }),
    row({ typedBy: { by: 'device', deviceId: 'a', accountId: 'other', own: true } }),
    row({ typedBy: { by: 'device', deviceId: 'b', own: false } }),
    row({ origin: 'connector' }),
    row({ origin: 'automation-run' }),
    row({ origin: 'card-answer' }),
    row({ command: { name: 'compact' } }),
    row({ sentAs: 'goal' }),
    row({
      blocks: [
        { type: 'text', text: 'caption' },
        { type: 'image-ref', path: 'example.png' }
      ]
    })
  ]
  expect(nativeChatResendTargets(inputs, [sent], 'me').size).toBe(0)
  expect(
    nativeChatResendTargets(
      [row({ typedBy: { by: 'device', deviceId: 'a', accountId: 'me', own: true } })],
      [sent],
      'me'
    ).size
  ).toBe(1)
})

it('rejects whitespace, chat commands and serialized agent references', () => {
  for (const text of ['  ', ' /clear', '/fork', '@helper (Knotport agent worker)']) {
    expect(plainResendText(text)).toBe(false)
  }
})
