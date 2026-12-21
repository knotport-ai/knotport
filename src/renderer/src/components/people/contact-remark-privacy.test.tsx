// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import {
  buildConversationInheritedContextPrompt,
  getConversationContextSnapshot
} from '../conversations/conversation-context-snapshot'
import { resetConversationMessageStateForTest } from '../conversations/message-actions/conversation-message-state-store'
import type { BatchDialogProps } from '../forward-message/ForwardBatchDialog'
import { forwardUnits, transcript, type MessageBatch } from '../forward-message/message-batch'
import { useDirectChatSurfaceMenu } from '../forward-message/use-conversation-message-context-menu'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { useContactChatMessageFlow } from './use-contact-chat-message-flow'

const forwarding = vi.hoisted((): { batch: MessageBatch | null } => ({ batch: null }))
vi.mock('../forward-message/ForwardBatchDialog', () => ({
  ForwardBatchDialog: ({ batch }: BatchDialogProps) => {
    forwarding.batch = batch
    return null
  }
}))

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const CONVERSATION_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const PUBLIC_NAME = 'Chao'
const REMARK = 'Secret nickname'
const PERSON = { ...fixtureContacts(1)[0]!, name: PUBLIC_NAME, remark: REMARK }

const MESSAGES = ['First', 'Second'].map((body, index): MessageView => ({
  clientId: ClientMessageIdSchema.parse(`0193a600-0000-7000-8000-00000000002${index}`),
  serverId: null,
  serverSeq: index + 1,
  conversationId: CONVERSATION_ID,
  senderId: PERSON.id,
  senderKind: 'person',
  senderBotId: null,
  kind: 'text',
  body,
  metadata: {},
  createdAt: `2026-12-08T00:00:0${index}Z`,
  state: 'delivered',
  failureReason: null
}))

type Flow = ReturnType<typeof useContactChatMessageFlow>

function openChat(): { readonly current: Flow } {
  let flow: Flow | null = null
  function Chat(): React.JSX.Element {
    flow = useContactChatMessageFlow({
      accountId: ME,
      person: PERSON,
      conversation: null,
      messages: MESSAGES,
      ownBots: [],
      scrollRef: { current: null },
      inputRef: { current: null },
      onDiscard: vi.fn()
    })
    return flow.interactions.dialogs
  }
  render(<Chat />)
  return {
    get current() {
      return flow!
    }
  }
}

function forwarded(individual: boolean) {
  const batch = forwarding.batch!
  return { batch, units: forwardUnits(batch, individual, '')! }
}

beforeEach(() => {
  forwarding.batch = null
  resetConversationMessageStateForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(cleanup)

it('quotes a contact by their own name, never your remark', () => {
  const chat = openChat()
  act(() => chat.current.interactions.startQuote(MESSAGES[0]!.clientId))
  const metadata = chat.current.enrichSendMetadata(undefined)
  expect(metadata).toMatchObject({ quote: { author_name: PUBLIC_NAME } })
  expect(JSON.stringify(metadata)).not.toContain(REMARK)
})

it('forwards a message under the name everyone sees', () => {
  const chat = openChat()
  act(() => chat.current.interactions.menuActions.batch!.open('forward', MESSAGES[0]!.clientId))
  const { batch, units } = forwarded(false)
  expect(batch.source).toBe(PUBLIC_NAME)
  expect(units[0]!.metadata.forwarded).toMatchObject({ sender_name: PUBLIC_NAME })
  expect(JSON.stringify(units)).not.toContain(REMARK)
})

it.each([true, false])('forwards several messages the same way (individually: %s)', (each) => {
  const chat = openChat()
  const { interactions } = chat.current
  act(() => interactions.menuActions.onSelectMessage(MESSAGES[0]!.clientId))
  act(() => chat.current.interactions.toggleSelectMessage(MESSAGES[1]!.clientId))
  act(() => chat.current.interactions.forwardSelected())
  const { batch, units } = forwarded(each)
  expect(units).toHaveLength(each ? 2 : 1)
  if (!each) {
    expect(units[0]!.metadata).toMatchObject({
      forwarded: { source_label: PUBLIC_NAME },
      forward_bundle: { entries: [{ authorName: PUBLIC_NAME }, { authorName: PUBLIC_NAME }] }
    })
  }
  expect(JSON.stringify(units)).not.toContain(REMARK)
  expect(transcript(batch.messages)).not.toContain(REMARK)
})

it('still shows your remark where only you look', () => {
  const chat = openChat()
  act(() => chat.current.interactions.menuActions.onTogglePinMessage(MESSAGES[0]!.clientId))
  expect(chat.current.interactions.pinnedMessages).toMatchObject([{ authorName: REMARK }])
})

it('hands a chat to an agent without your remark', () => {
  const { result } = renderHook(() =>
    useDirectChatSurfaceMenu({
      accountId: ME,
      person: PERSON,
      conversationId: CONVERSATION_ID,
      botMembers: [],
      messages: MESSAGES
    })
  )
  expect(result.current.forwardContext).toMatchObject({
    sourceLabel: PUBLIC_NAME,
    defaultPeerName: PUBLIC_NAME
  })
  const snapshot = getConversationContextSnapshot(
    result.current.forwardContext.conversationOrigin!
  )!
  const prompt = buildConversationInheritedContextPrompt(snapshot)
  expect(prompt).toContain(`${PUBLIC_NAME}: First`)
  expect(JSON.stringify([snapshot, prompt])).not.toContain(REMARK)
})
