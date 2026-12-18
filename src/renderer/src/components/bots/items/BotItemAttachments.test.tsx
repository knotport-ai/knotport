// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotItemAttachments } from './BotItemAttachments'
import { NativeChatLinkClickContext } from '../../native-chat/links/actions/native-chat-link-click-context'
import { NativeChatAttachmentOpener } from '../../native-chat/media/text/NativeChatTextAttachments'
import { createChatAttachmentReader } from '../../native-chat/media/text/native-chat-text-attachment-read'
import { createNativeChatFileHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'

vi.mock('../../native-chat/media/text/native-chat-text-attachment-read', () => ({
  createChatAttachmentReader: vi.fn()
}))

const stored = (id: number, name: string) =>
  `/demo/agent-session-attachments/20000000-0000-4000-9000-${String(id).padStart(12, '0')}/${name}`
// A bot's review comment: a small page, a page past any preview size, and plain files.
const small = stored(1, 'toolbar-B.html')
const large = stored(2, 'preview.html')
const zip = stored(3, 'toolbar-A.zip')
const review = stored(4, 'review.md')
const legacy = stored(5, 'notes.HTM')
const cover = stored(6, 'cover.png')
const shot = stored(7, 'shot.png')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const links = () => screen.getAllByRole('link').map((link) => link.textContent)

it('lists every HTML file as a plain link in its written place, drawing no page', () => {
  render(<BotItemAttachments images={[]} paths={[small, large, zip, review, legacy]} />)

  expect(links()).toEqual([
    'toolbar-B.html',
    'preview.html',
    'toolbar-A.zip',
    'review.md',
    'notes.HTM'
  ])
  for (const [name, path] of [
    ['toolbar-B.html', small],
    ['preview.html', large],
    ['notes.HTM', legacy]
  ]) {
    expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(
      createNativeChatFileHref(path!, 'literal')
    )
  }
  expect(document.querySelector('iframe')).toBeNull()
  expect(screen.queryByTitle('HTML preview')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
  expect(screen.queryByText(/Loading preview|Preview unavailable|too large/)).toBeNull()
  // A link needs no read: no size check, no contents.
  expect(createChatAttachmentReader).not.toHaveBeenCalled()
})

it('keeps images in the gallery and the files beside them as links', () => {
  const { container } = render(
    <BotItemAttachments
      images={[{ path: cover, name: 'cover.png', bytes: 18 }]}
      paths={[cover, small, shot, large]}
    />
  )

  expect(container.querySelectorAll('[data-bot-item-comment-images] > div')).toHaveLength(2)
  expect(links()).toEqual(['toolbar-B.html', 'preview.html'])
  expect(document.querySelector('iframe')).toBeNull()
})

it('opens small and large pages alike through the link handler, not the file preview', () => {
  const onLinkClick = vi.fn()
  const opener = { canOpen: () => true, open: vi.fn() }
  render(
    <NativeChatAttachmentOpener value={opener}>
      <NativeChatLinkClickContext value={onLinkClick}>
        <BotItemAttachments images={[]} paths={[small, large]} />
      </NativeChatLinkClickContext>
    </NativeChatAttachmentOpener>
  )

  fireEvent.click(screen.getByRole('link', { name: 'toolbar-B.html' }))
  fireEvent.click(screen.getByRole('link', { name: 'preview.html' }))

  expect(onLinkClick.mock.calls.map((call) => call[1])).toEqual([
    createNativeChatFileHref(small, 'literal'),
    createNativeChatFileHref(large, 'literal')
  ])
  expect(opener.open).not.toHaveBeenCalled()
})
