// @vitest-environment happy-dom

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
      names: ['review.pdf'],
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
    localDocumentNames: ['review.pdf']
  })
  expect(post).not.toHaveBeenCalled()

  const metadata = { published: true }
  await act(async () => publish(metadata))
  expect(post).toHaveBeenCalledWith(pending.clientId, 'For review', undefined, metadata)
  const recorded: MessageView = {
    ...pending,
    metadata,
    localDocumentNames: undefined,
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
