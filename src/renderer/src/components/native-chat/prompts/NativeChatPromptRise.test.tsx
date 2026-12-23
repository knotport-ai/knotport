// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StructuredPromptItem } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import {
  NATIVE_CHAT_APPROVAL_LEAVE_MS,
  NATIVE_CHAT_APPROVAL_RISE_MS,
  NativeChatPromptRise
} from './NativeChatPromptRise'

const resolution = {
  state: 'pending' as const,
  selectedOptionId: null,
  resolvedAt: null,
  resolvedBy: null
}
function approval(
  itemId: string,
  fields: Partial<StructuredPromptItem> = {}
): StructuredPromptItem {
  return {
    itemId,
    revision: 0,
    sequence: 1,
    observedAt: 1,
    body: { kind: 'approval', title: `Allow ${itemId}?`, detail: null, options: [], resolution },
    ...fields
  }
}

const show = (prompt: StructuredPromptItem | null): React.JSX.Element => (
  <NativeChatPromptRise prompt={prompt}>
    {(shown) => (shown ? <button type="button">{shown.itemId}</button> : null)}
  </NativeChatPromptRise>
)
const box = (root: HTMLElement): Element | null =>
  root.querySelector('[data-native-chat-approval-rise]')

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('NativeChatPromptRise', () => {
  it('holds the dock fit while the card rises', () => {
    const { container } = render(show(approval('a')))
    expect(box(container)?.getAttribute('data-native-chat-approval-rise')).toBe('in')
    expect(box(container)?.hasAttribute('data-native-chat-dock-animating')).toBe(true)
    act(() => {
      vi.advanceTimersByTime(NATIVE_CHAT_APPROVAL_RISE_MS)
    })
    expect(box(container)?.hasAttribute('data-native-chat-dock-animating')).toBe(false)
  })

  it('keeps an answered card for its way out, where nothing can press it', () => {
    const { container, rerender } = render(show(approval('a')))
    const button = container.querySelector('button')
    rerender(show(null))
    expect(container.querySelector('button')).toBe(button)
    expect(box(container)?.getAttribute('data-native-chat-approval-rise')).toBe('leaving')
    expect(box(container)?.hasAttribute('inert')).toBe(true)
    expect(box(container)?.getAttribute('aria-hidden')).toBe('true')
    act(() => {
      vi.advanceTimersByTime(NATIVE_CHAT_APPROVAL_LEAVE_MS)
    })
    expect(container.querySelector('button')).toBeNull()
  })

  it('gives the place to the next approval at once', () => {
    const { container, rerender } = render(show(approval('a')))
    rerender(show(null))
    rerender(show(approval('b')))
    expect(container.textContent).toBe('b')
    expect(box(container)?.hasAttribute('inert')).toBe(false)
  })

  it("lets a subagent's approval go at once, since it may stand in that agent's sheet", () => {
    const { container, rerender } = render(show(approval('a', { agentId: 'sub' })))
    rerender(show(null))
    expect(container.textContent).toBe('')
  })

  it('does not move under reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {}
    }))
    const { container, rerender } = render(show(approval('a')))
    expect(box(container)).toBeNull()
    rerender(show(null))
    expect(container.textContent).toBe('')
  })
})
