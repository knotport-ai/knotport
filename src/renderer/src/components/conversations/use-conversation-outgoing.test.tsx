// @vitest-environment happy-dom

import { buildConversationTranscriptSlots } from '@/lib/list-interaction/chat-transcript-window'
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useConversationOutgoing } from './use-conversation-outgoing'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { ConversationIdSchema, type MessageView } from '../../../../shared/conversations/chat-view'

const accountId = AccountIdSchema.parse('40000000-0000-4000-8000-000000000001')
const conversationId = ConversationIdSchema.parse('40000000-0000-4000-8000-000000000002')

it('publishes the local row before uploading documents and reconciles it by client ID', async () => {
  let publish: (metadata: Record<string, unknown>) => void = () => {}
  let acknowledge: (recorded: MessageView) => void = () => {}
  const post = vi.fn(
    () =>
      new Promise<MessageView>((resolve) => {
        acknowledge = resolve
      })
  )
  const onRecorded = vi.fn()
  const view = renderHook(
    ({ messages }: { messages: readonly MessageView[] }) =>
      useConversationOutgoing({
        accountId,
        conversationId,
        messages,
        post,
        onRecorded,
        retryRecorded: vi.fn(),
        discardRecorded: vi.fn()
      }),
    { initialProps: { messages: [] as readonly MessageView[] } }
  )
  act(() => {
    void view.result.current.send('For review', undefined, undefined, {
      documents: [{ name: 'review.pdf', sizeBytes: 2048 }],
      publish: () =>
        new Promise((resolve) => {
          publish = resolve
        })
    })
  })
  const pending = view.result.current.messages[0]!
  expect(pending).toMatchObject({
    body: 'For review',
    state: 'sending',
    localDocuments: [{ name: 'review.pdf', sizeBytes: 2048 }]
  })
  expect(post).not.toHaveBeenCalled()

  const metadata = { published: true }
  await act(async () => publish(metadata))
  expect(post).toHaveBeenCalledWith(pending.clientId, 'For review', undefined, metadata)
  const recorded: MessageView = {
    ...pending,
    metadata,
    localDocuments: undefined,
    state: 'sent'
  }
  // A subscription can deliver the host copy before the original IPC returns.
  view.rerender({ messages: [recorded] })
  expect(view.result.current.messages).toEqual([recorded])
  await act(async () => acknowledge(recorded))
  expect(onRecorded).toHaveBeenCalledWith(recorded)
  expect(view.result.current.messages).toEqual([recorded])
})

it('retries a refused local row with its original client ID', async () => {
  const post = vi.fn(async (): Promise<MessageView | null> => null)
  const view = renderHook(() =>
    useConversationOutgoing({
      accountId,
      conversationId,
      messages: [],
      post,
      onRecorded: vi.fn(),
      retryRecorded: vi.fn(),
      discardRecorded: vi.fn()
    })
  )
  await act(async () => {
    await view.result.current.send('Try again')
  })
  const failed = view.result.current.messages[0]!
  expect(failed.state).toBe('failed')
  await act(async () => view.result.current.retry(failed.clientId))
  expect(post.mock.calls).toHaveLength(2)
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1])
  expect(view.result.current.messages[0]?.clientId).toBe(failed.clientId)
})

it('groups consecutive sends the same way before and after the outbox records them', () => {
  const view = renderHook(
    ({ messages }: { messages: readonly MessageView[] }) =>
      useConversationOutgoing({
        accountId,
        conversationId,
        messages,
        post: () => new Promise(() => {}),
        onRecorded: vi.fn(),
        retryRecorded: vi.fn(),
        discardRecorded: vi.fn()
      }),
    { initialProps: { messages: [] as readonly MessageView[] } }
  )
  const headers = (): boolean[] =>
    buildConversationTranscriptSlots({
      messages: view.result.current.messages,
      accountId,
      isSystemMessage: () => false,
      trackedAnchorKeys: new Set(),
      hasBottomRuns: false
    }).slots.flatMap((slot) =>
      slot.kind === 'message'
        ? (slot.parts ?? [slot.message]).map((_, index) => slot.showHeader && index === 0)
        : []
    )
  // The outbox always names the sender kind.
  const record = (message: MessageView): MessageView => ({ ...message, senderKind: 'person' })

  act(() => void view.result.current.send('First'))
  const first = record(view.result.current.messages[0]!)
  view.rerender({ messages: [first] })
  act(() => void view.result.current.send('Second'))
  expect(headers()).toEqual([true, false])

  view.rerender({ messages: [first, record(view.result.current.messages[1]!)] })
  expect(headers()).toEqual([true, false])
})
