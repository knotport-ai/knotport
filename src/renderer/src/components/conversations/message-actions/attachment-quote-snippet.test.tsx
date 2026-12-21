// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import { useUnifiedGroupMessageFlow } from '@/components/bots/use-unified-group-message-flow'
import { useContactChatMessageFlow } from '@/components/people/use-contact-chat-message-flow'
import { setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { useAppStore } from '@/store'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { resetConversationMessageStateForTest } from './conversation-message-state-store'
import {
  buildQuotedMessageMetadata,
  extractMessageQuote,
  type MessageQuoteReference
} from './message-quote-model'

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const CONVERSATION_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const PERSON = { ...fixtureContacts(1)[0]!, name: 'Alice', remark: 'Private alias' }

const GROUP: GroupConversationView = {
  id: CONVERSATION_ID,
  kind: 'group',
  title: 'Launch',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: PERSON.id,
      displayName: 'Alice',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-12-08T00:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-08T00:00:00Z'
}

function messageWith(body: string, attachments: readonly unknown[]): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse('0193a600-0000-7000-8000-000000000025'),
    serverId: null,
    serverSeq: 1,
    conversationId: CONVERSATION_ID,
    senderId: PERSON.id,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body,
    metadata: { attachments },
    createdAt: '2026-12-08T00:00:00Z',
    state: 'delivered',
    failureReason: null
  }
}

/** The quote a reply would carry after "Reply" on the message, read back the way transcripts do. */
function sentQuote(quoted: MessageQuoteReference | null): MessageQuoteReference | null {
  return quoted && extractMessageQuote(buildQuotedMessageMetadata(quoted))
}

function quoteInDirectChat(message: MessageView): MessageQuoteReference | null {
  const messages = [message]
  const { result } = renderHook(() =>
    useContactChatMessageFlow({
      accountId: ME,
      person: PERSON,
      conversation: null,
      messages,
      ownBots: [],
      scrollRef: { current: null },
      inputRef: { current: null },
      onDiscard: vi.fn()
    })
  )
  act(() => result.current.interactions.startQuote(message.clientId))
  return sentQuote(result.current.interactions.quotedMessage)
}

function quoteInGroup(message: MessageView): MessageQuoteReference | null {
  const messages = [message]
  const { result } = renderHook(() =>
    useUnifiedGroupMessageFlow({
      group: GROUP,
      accountId: ME,
      messages,
      localBots: [],
      isClosed: false,
      rootRef: { current: null },
      inputRef: { current: null },
      onDiscard: vi.fn()
    })
  )
  act(() => result.current.interactions.startQuote(message.clientId))
  return sentQuote(result.current.interactions.quotedMessage)
}

beforeEach(() => {
  resetConversationMessageStateForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(async () => {
  cleanup()
  await setRendererUiLanguage('en')
})

describe.each([
  ['direct chat', quoteInDirectChat],
  ['group', quoteInGroup]
])('quoting an attachment in a %s', (_surface, quote) => {
  it.each([
    ['a photo', '', [{ kind: 'image', name: 'capture.png' }], 'Photo'],
    ['several photos', '', [{ kind: 'image' }, { kind: 'image' }], '2 Photos'],
    ['a voice message', '', [{ kind: 'voice' }], 'Voice message'],
    ['a named file', '', [{ kind: 'document', name: 'Plan.pdf' }], 'Plan.pdf'],
    ['a file named like Markdown', '', [{ kind: 'document', name: '***' }], '***'],
    ['a captioned photo', 'Look at **this**', [{ kind: 'image' }], 'Look at this']
  ])('keeps the quote of %s', (_label, body, attachments, snippet) => {
    const message = messageWith(body, attachments)
    expect(quote(message)).toEqual({
      messageId: message.clientId,
      authorName: 'Alice',
      snippet,
      senderKind: 'person'
    })
  })

  it('localizes the snippet', async () => {
    await setRendererUiLanguage('zh')
    expect(quote(messageWith('', [{ kind: 'image' }, { kind: 'image' }]))?.snippet).toBe(
      zh.conversations.attachmentPreview.photoCount.replace('{{count}}', '2')
    )
  })
})
