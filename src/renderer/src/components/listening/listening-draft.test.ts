// @vitest-environment happy-dom
import { renderHook, cleanup } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { useNativeChatTypedInsertion } from '../native-chat/composer/editor/use-native-chat-typed-insertion'
import { openMicrophoneCaptureStream } from '../dictation/microphone-devices'
afterEach(cleanup)
it('restores an existing draft only while it is unchanged', () => {
  const input = document.createElement('textarea')
  input.value = 'Original'
  const { result } = renderHook(() =>
    useNativeChatTypedInsertion({
      textareaRef: { current: input },
      isComposing: () => false,
      setDraft: vi.fn(),
      setCaret: vi.fn(),
      setActiveSuggestion: vi.fn()
    })
  )
  const undo = result.current.appendText('Suggestion')
  expect(input.value).toBe('Original\n\nSuggestion')
  expect(undo?.()).toBe(true)
  expect(input.value).toBe('Original')
  const again = result.current.appendText('Second')
  input.value = 'Edited by me'
  expect(again?.()).toBe(false)
  expect(input.value).toBe('Edited by me')
})
it('does not open a fallback microphone', async () => {
  const getUserMedia = vi.fn(async () => {
    throw new DOMException('Unavailable', 'NotFoundError')
  })
  await expect(
    openMicrophoneCaptureStream({
      getUserMedia,
      preferredDeviceId: 'demo',
      requirePreferredInput: true
    })
  ).rejects.toThrow('Unavailable')
  expect(getUserMedia).toHaveBeenCalledTimes(1)
})
