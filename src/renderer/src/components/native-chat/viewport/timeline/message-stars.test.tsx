// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { forgetMessageStarsForTest, toggleMessageStar, useMessageStars } from './message-stars'

beforeEach(() => {
  localStorage.clear()
  forgetMessageStarsForTest()
})
afterEach(cleanup)

it('stars and unstars a message in its own chat, and remembers it', () => {
  const { result } = renderHook(() => useMessageStars('chat-a'))
  act(() => {
    toggleMessageStar('chat-a', 'one')
    toggleMessageStar('chat-b', 'two')
  })
  expect([...result.current]).toEqual(['one'])
  forgetMessageStarsForTest()
  expect([...renderHook(() => useMessageStars('chat-b')).result.current]).toEqual(['two'])
  act(() => toggleMessageStar('chat-a', 'one'))
  expect(result.current.size).toBe(0)
})

it('starts over from stars it cannot read', () => {
  localStorage.setItem('knotport:message-stars:v1', '{broken')
  expect(renderHook(() => useMessageStars('chat-a')).result.current.size).toBe(0)
})
