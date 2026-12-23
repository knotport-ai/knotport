import { expect, it } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { buildConversationTranscriptSlots } from './conversation-transcript-slots'

const ME = AccountIdSchema.parse('acct_me')
const PEER = AccountIdSchema.parse('acct_peer')

function message(index: number, sender: typeof ME, at: string, body = 'Hi'): MessageView {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: grouping reads only these fields of a message.
  return {
    clientId: ClientMessageIdSchema.parse(
      `0193a601-2200-7000-9001-${String(index).padStart(12, '0')}`
    ),
    conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455'),
    senderId: sender,
    senderKind: 'human',
    kind: 'text',
    body,
    state: 'sent',
    createdAt: at
  } as unknown as MessageView
}

function groups(messages: MessageView[]): string[] {
  return buildConversationTranscriptSlots({
    messages,
    accountId: ME,
    isSystemMessage: (entry) => entry.body === 'system',
    trackedAnchorKeys: new Set(),
    hasBottomRuns: false
  }).slots.flatMap((slot) =>
    slot.kind === 'message'
      ? [`${slot.showHeader ? 'start' : 'follow'}${slot.continuesGroup ? '+' : ''}`]
      : []
  )
}

it('stacks one author, and breaks on another author, a pause or a new day', () => {
  expect(
    groups([
      message(1, ME, '2026-12-08T10:00:00Z'),
      message(2, ME, '2026-12-08T10:01:00Z'),
      message(3, ME, '2026-12-08T10:02:00Z'),
      message(4, PEER, '2026-12-08T10:02:10Z'),
      message(5, PEER, '2026-12-08T10:09:00Z'),
      message(6, PEER, '2026-12-10T10:09:10Z')
    ])
  ).toEqual(['start+', 'follow+', 'follow', 'start', 'start', 'start'])
})

it('ends a stack at a system notice', () => {
  expect(
    groups([
      message(1, ME, '2026-12-08T10:00:00Z'),
      message(2, ME, '2026-12-08T10:00:10Z', 'system'),
      message(3, ME, '2026-12-08T10:00:20Z')
    ])
  ).toEqual(['start', 'follow', 'start'])
})
