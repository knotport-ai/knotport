// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ListeningFiles } from './ListeningFiles'

const focused = vi.hoisted(() => ({ id: 'room', kind: 'local' }))
vi.mock('@/store', () => ({
  useAppStore: (select: (state: Record<string, never>) => unknown) => select({})
}))
vi.mock('@/lib/focused-chat-workers', () => ({
  selectFocusedChatTab: () => ({ entityId: focused.id })
}))
vi.mock('@/runtime/native-chat/session-ownership/structured-agent-session-owner', () => ({
  structuredAgentSessionTargetForTab: () => ({ kind: focused.kind })
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('finds a private file after renderer reload, clears the viewer on reset and skips remote chats', async () => {
  const listeners = new Set<() => void>()
  const onReset = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const transcript = vi.fn(async (_id: string, mode: string) =>
    mode === 'check' ? '' : 'Unassigned: The sky is blue.'
  )
  vi.stubGlobal('api', { speech: { listening: { onReset, transcript } } })
  const page = render(<ListeningFiles />)
  const button = await page.findByRole('button', { name: 'listening-transcript.txt' })
  expect(transcript).toHaveBeenCalledExactlyOnceWith('room', 'check')
  fireEvent.click(button)
  expect(await page.findByText(/The sky is blue/)).toBeTruthy()
  act(() => listeners.forEach((listener) => listener()))
  expect(page.queryByText(/The sky is blue/)).toBeNull()
  expect(page.queryByText('listening-transcript.txt')).toBeNull()
  focused.kind = 'remote'
  focused.id = 'other'
  page.rerender(<ListeningFiles />)
  expect(transcript).toHaveBeenCalledTimes(2)
})
