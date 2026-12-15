// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotItemAttachments } from './BotItemAttachments'
import { createChatAttachmentReader } from '../../native-chat/media/text/native-chat-text-attachment-read'

vi.mock('../../native-chat/media/images/native-chat-image-visibility', () => ({
  observeTranscriptVisibility: (_: Element, listener: (near: boolean) => void) => {
    listener(true)
    return () => {}
  }
}))
vi.mock('../../native-chat/media/text/native-chat-text-attachment-read', () => ({
  createChatAttachmentReader: vi.fn()
}))
const path = '/demo/agent-session-attachments/10000000-0000-4000-9000-000000000000/task.html'
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function page(text: string, size = text.length) {
  const read = vi.fn(async ({ offset, length }: { offset: number; length: number }) => {
    const chunk = text.slice(offset, offset + length)
    return {
      snapshot: 'a'.repeat(64),
      size,
      contentBase64: btoa(chunk),
      bytesRead: chunk.length,
      eof: offset + chunk.length === size
    }
  })
  vi.mocked(createChatAttachmentReader).mockReturnValue(read)
  render(<BotItemAttachments images={[]} paths={[path]} />)
  return read
}

it('keeps inline and expanded HTML in opaque, script-free, network-denied frames', async () => {
  page('<html><body>Garden<script>alert(1)</script></body></html>')
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }))
  const frames = await screen.findAllByTitle('HTML preview')
  expect(frames).toHaveLength(2)
  for (const frame of frames) {
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'")
    expect(frame.getAttribute('srcdoc')).toContain('Garden')
    // happy-dom does not implement the document API DOMPurify needs. Verify
    // the frame's independent containment even when the input is unfiltered.
    expect(frame.getAttribute('srcdoc')).not.toContain('script-src')
    expect(frame.getAttribute('srcdoc')).not.toContain('allow-same-origin')
  }
})
it('stops after the size check on oversized files', async () => {
  const read = page('x', 3 * 1024 * 1024)
  expect(await screen.findByText('This file is too large to preview.')).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(1)
  expect(document.querySelector('iframe')).toBeNull()
})
it('keeps the filename and an explicit placeholder for failed reads', async () => {
  vi.mocked(createChatAttachmentReader).mockReturnValue(async () => {
    throw new Error('missing')
  })
  render(<BotItemAttachments images={[]} paths={[path]} />)
  expect(await screen.findByText('Preview unavailable')).toBeTruthy()
  expect(screen.getByText('task.html')).toBeTruthy()
  expect(document.querySelector('iframe')).toBeNull()
})
