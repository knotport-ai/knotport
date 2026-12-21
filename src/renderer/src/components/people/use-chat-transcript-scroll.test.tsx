// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { useConversationPrependAnchor, useConversationScroll } from './use-chat-transcript-scroll'

const message: MessageView = {
  clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0211'),
  conversationId: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001'),
  serverId: null,
  serverSeq: null,
  senderKind: 'person',
  senderId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
  body: 'Hello',
  createdAt: '2026-12-08T18:01:00.000Z',
  state: 'sent',
  failureReason: null
}

function mountChat() {
  const scroller = document.createElement('div')
  scroller.append(document.createElement('div'))
  const size = { content: 700, viewport: 300, width: 640 }
  let top = 0
  const scrollTo = vi.fn()
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => size.content },
    clientHeight: { get: () => size.viewport },
    clientWidth: { get: () => size.width },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, size.content - size.viewport)
      }
    },
    scrollTo: { value: scrollTo }
  })
  const scrollRef = { current: scroller }
  const stickToBottomRef = { current: true }
  const prependAnchorRef: { current: number | null } = { current: null }
  const observe = vi.fn()
  const disconnect = vi.fn()
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe = observe
      disconnect = disconnect
    }
  )
  const hook = renderHook(
    (messages: MessageView[]) => {
      useConversationPrependAnchor(scrollRef, prependAnchorRef, messages, false, false)
      return useConversationScroll(scrollRef, stickToBottomRef, messages[0]!.conversationId)
    },
    { initialProps: [message] }
  )
  return {
    ...hook,
    scroller,
    size,
    resize,
    observe,
    disconnect,
    scrollTo,
    stickToBottomRef,
    prependAnchorRef
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('chat transcript following', () => {
  it('finishes a send before a fast reply can arrive', () => {
    const { scroller, size, scrollTo, rerender } = mountChat()
    expect(scroller.scrollTop).toBe(400)
    const sent = {
      ...message,
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0212')
    }
    size.content += 90
    rerender([message, sent])
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scroller.scrollTop).toBe(490)
    size.content += 64
    rerender([
      message,
      sent,
      {
        ...message,
        senderKind: 'bot',
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0213')
      }
    ])
    expect(scroller.scrollTop).toBe(554)
  })
  it('follows a growing row and a shrinking viewport with no new message', () => {
    const { scroller, size, resize, observe, disconnect, unmount } = mountChat()
    expect(observe).toHaveBeenCalledWith(scroller)
    expect(observe).toHaveBeenCalledWith(scroller.firstElementChild, { box: 'border-box' })
    size.content += 98
    act(resize)
    expect(scroller.scrollTop).toBe(498)
    size.viewport -= 75
    act(resize)
    expect(scroller.scrollTop).toBe(573)
    unmount()
    expect(disconnect).toHaveBeenCalled()
  })
  it('waits for a measurable viewport before following content growth', () => {
    const { scroller, size, resize } = mountChat()
    size.content += 98
    size.width = 0
    act(resize)
    expect(scroller.scrollTop).toBe(400)
    size.width = 640
    size.viewport = 0
    act(resize)
    expect(scroller.scrollTop).toBe(400)
    size.viewport = 300
    act(resize)
    expect(scroller.scrollTop).toBe(498)
  })
  it('preserves reading position through resizes, replies and history loads', () => {
    const { scroller, size, resize, stickToBottomRef, prependAnchorRef, rerender } = mountChat()
    stickToBottomRef.current = false
    scroller.scrollTop = 50
    size.content += 120
    act(resize)
    rerender([
      message,
      { ...message, clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0214') }
    ])
    expect(scroller.scrollTop).toBe(50)
    prependAnchorRef.current = size.content
    size.content += 200
    rerender([message])
    act(resize)
    expect(scroller.scrollTop).toBe(250)
    expect(prependAnchorRef.current).toBeNull()
  })
  it('latches on send from history and follows a collapsing composer and a same-count acknowledgement', () => {
    const { scroller, size, resize, result, rerender } = mountChat()
    act(() => result.current.pause())
    scroller.scrollTop = 10
    act(() => result.current.resume())
    expect(scroller.scrollTop).toBe(400)
    const sending = {
      ...message,
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdd0215'),
      state: 'sending' as const
    }
    size.content += 160
    size.viewport += 58
    rerender([message, sending])
    expect(scroller.scrollTop).toBe(502)
    size.content += 18
    rerender([message, { ...sending, state: 'delivered' }])
    act(resize)
    expect(scroller.scrollTop + size.viewport).toBe(size.content)
  })

  it('restarts following on a thread change', () => {
    const { scroller, size, result, rerender } = mountChat()
    act(() => result.current.pause())
    scroller.scrollTop = 40
    size.content = 1440
    rerender([
      {
        ...message,
        conversationId: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000002')
      }
    ])
    expect(scroller.scrollTop).toBe(1140)
  })
})
