// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NativeChatImageAttachments } from '../NativeChatImageAttachments'
import { NativeChatMarkdownImage } from '../NativeChatMarkdownImage'
import { NativeChatMarkdownImageOwnerContext } from '../native-chat-markdown-image-owner'
import {
  NativeChatGalleryCoveredFocusContext,
  NativeChatGalleryMessageContext
} from './native-chat-image-gallery-context'
import { NativeChatImageGallery } from './NativeChatImageGallery'
import { readLocalImagePreview } from '@/components/editor/document-images/local-image-src-reader'
import {
  invalidateLocalImageCache,
  resetLocalImageCacheState
} from '@/components/editor/document-images/local-image-src-cache'
import { clearApprovedRemoteChatImageUrlsForTest } from '../../../../../../../shared/native-chat/media/remote-chat-image-url'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { stubImageDecoding } from '@/components/editor/document-images/decoded-image-cache.test-fixture'
import { IMAGE_FRAME_GRACE_MS } from '@/components/editor/document-images/use-decoded-image-frame'

vi.mock('@/components/editor/document-images/local-image-src-reader', () => ({
  readLocalImagePreview: vi.fn()
}))
vi.mock('@/diagnostics/crash-reporting/crash-breadcrumb-recorder', () => ({
  recordRendererCrashBreadcrumb: vi.fn()
}))

const LOCAL: RuntimeFileOperationArgs = {
  target: { kind: 'local' },
  worktreeId: 'w',
  worktreePath: '/w'
}

let decoding: ReturnType<typeof stubImageDecoding>

beforeEach(() => {
  decoding = stubImageDecoding()
  // No observer: every tile counts as near the viewport and shows its image.
  vi.stubGlobal('IntersectionObserver', undefined)
  const rect = new DOMRect(0, 0, 80, 80)
  const rects: DOMRectList = {
    length: 1,
    0: rect,
    item: (index) => (index === 0 ? rect : null),
    [Symbol.iterator]: () => [rect][Symbol.iterator]()
  }
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue(rects)
})

afterEach(() => {
  cleanup()
  resetLocalImageCacheState()
  clearApprovedRemoteChatImageUrlsForTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const OWNER = { fileLinkContext: null, runtimeContext: null, isVisible: true, sessionId: 'session' }

function image(name: string, url = `https://example.invalid/${name}`) {
  return { type: 'image-ref' as const, url, alt: name }
}

type Message = {
  id: string | null
  images: (ReturnType<typeof image> | { type: 'image-ref'; path: string })[]
}

const coveringView = () => document.getElementById('covering-view')

function Chat({
  messages,
  loaded = messages.flatMap(({ id }) => (id ? [id] : [])),
  covered = false
}: {
  messages: Message[]
  loaded?: string[]
  /** A subagent view drawn over the list, which makes it inert. */
  covered?: boolean
}): React.JSX.Element {
  return (
    <NativeChatMarkdownImageOwnerContext value={OWNER}>
      <NativeChatGalleryCoveredFocusContext value={coveringView}>
        <NativeChatImageGallery loadedMessageIds={new Set(loaded)}>
          <div inert={covered} data-native-chat-gallery-root="">
            {messages.map((message, at) => (
              <NativeChatGalleryMessageContext key={at} value={message.id}>
                <NativeChatImageAttachments blocks={message.images} runtimeContext={LOCAL} />
              </NativeChatGalleryMessageContext>
            ))}
          </div>
        </NativeChatImageGallery>
      </NativeChatGalleryCoveredFocusContext>
      <button type="button" id="covering-view">
        covering view
      </button>
    </NativeChatMarkdownImageOwnerContext>
  )
}

const dialog = () => screen.getByRole('dialog')
const shown = () => dialog().querySelector('img')?.getAttribute('alt')
const open = (name: string) => {
  // Remote images stay gated until the user explicitly loads them.
  for (const button of screen.queryAllByRole('button', { name: 'Load image' })) {
    fireEvent.click(button)
  }
  fireEvent.click(screen.getByRole('button', { name: `View image: ${name}` }))
}
// Decodes and reads settle on microtasks: each step waits for them, as a frame would.
const settle = () => act(async () => {})
const pastGrace = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, IMAGE_FRAME_GRACE_MS + 50)))
const right = async () => {
  fireEvent.keyDown(dialog(), { key: 'ArrowRight' })
  await settle()
}
const left = async () => {
  fireEvent.keyDown(dialog(), { key: 'ArrowLeft' })
  await settle()
}
const openShown = async (name: string) => {
  open(name)
  await settle()
}
const loadingChip = () => screen.queryByText('Loading image…')
const remote = (name: string) => `https://example.invalid/${name}`

it("steps on past a message's last image into the next message", async () => {
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png'), image('b.png')] },
        { id: 'second', images: [image('c.png')] }
      ]}
    />
  )
  await openShown('a.png')
  await right()
  expect(shown()).toBe('b.png')
  await right()
  expect(shown()).toBe('c.png')
})

it('leaves out pending rows, skips unloaded messages and closes when the shown one goes', async () => {
  const messages: Message[] = [
    { id: 'first', images: [image('a.png')] },
    { id: null, images: [image('pending.png')] },
    { id: 'second', images: [image('b.png')] },
    { id: 'third', images: [image('c.png')] }
  ]
  const { rerender } = render(<Chat messages={messages} />)
  await openShown('a.png')
  await right()
  expect(shown()).toBe('b.png')

  rerender(<Chat messages={messages} loaded={['first', 'second']} />)
  expect(screen.getByRole('button', { name: 'Next image' }).hasAttribute('disabled')).toBe(true)
  rerender(<Chat messages={messages} loaded={['first']} />)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps focus on an arrow when stepping to the end', async () => {
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [image('b.png')] }
      ]}
    />
  )
  await openShown('a.png')
  const next = screen.getByRole('button', { name: 'Next image' })
  next.focus()
  fireEvent.click(next)
  await settle()
  expect(shown()).toBe('b.png')
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Previous image')
})

it('swaps a repeated image in place, keeping one image and one live region across steps', async () => {
  const same = 'https://example.invalid/same.png'
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('one.png', same)] },
        { id: 'second', images: [image('two.png', same)] }
      ]}
    />
  )
  await openShown('one.png')
  const before = dialog().querySelector('img')
  const regions = () => dialog().querySelectorAll('[aria-live]')
  expect(regions()).toHaveLength(1)
  const live = regions()[0]
  await right()
  expect(shown()).toBe('two.png')
  // The same element shows each image: a step never paints a frame with no picture.
  expect(dialog().querySelector('img')).toBe(before)
  expect(regions()).toHaveLength(1)
  expect(regions()[0]).toBe(live)
  expect(live.textContent).toBe('Image 2 of 2 in this view: two.png. Last image.')
})

it('shows an image that will not decode as unavailable and offers no copy of it', async () => {
  decoding.breakWhen((src) => src === remote('broken.png'))
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [image('broken.png')] }
      ]}
    />
  )
  await openShown('a.png')
  await right()
  expect(dialog().querySelector('img')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe("Couldn't load broken.png")
  expect(dialog().hasAttribute('data-native-chat-copy-image-src')).toBe(false)
})

it('hands focus to a view that covers the list while the viewer has it', async () => {
  const messages: Message[] = [
    { id: 'first', images: [image('a.png')] },
    { id: 'second', images: [image('b.png')] }
  ]
  const { rerender } = render(<Chat messages={messages} />)
  open('a.png')
  dialog().focus()
  rerender(<Chat messages={messages} covered />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement?.id).toBe('covering-view')
})

it('tries an image again once a reread brings a new payload after one would not decode', async () => {
  vi.mocked(readLocalImagePreview).mockResolvedValue({
    content: 'AAAA',
    isBinary: true,
    mimeType: 'image/png'
  })
  let firstBlob: string | null = null
  decoding.breakWhen((src) => src.startsWith('blob:') && (firstBlob ??= src) === src)
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [{ type: 'image-ref', path: '/w/shot.png' }] }
      ]}
    />
  )
  await settle()
  await openShown('a.png')
  await right()
  expect(dialog().querySelector('img')).toBeNull()
  expect(screen.getByRole('status')).toBeTruthy()
  expect(dialog().hasAttribute('data-native-chat-copy-image-src')).toBe(false)

  await act(async () => invalidateLocalImageCache())
  await settle()
  const reread = dialog().querySelector('img')
  if (!reread) {
    throw new Error('expected the reread image to be shown')
  }
  expect(reread.getAttribute('src')).not.toBe(firstBlob)
  // An in-memory image shows at once: no Loading chip flashes over it.
  expect(loadingChip()).toBeNull()
  expect(dialog().getAttribute('data-native-chat-copy-image-src')).toBe(reread.getAttribute('src'))
})

it('offers Copy of the picture on screen: none before the first shows, then each in turn', async () => {
  decoding.hold(remote('a.png'))
  decoding.hold(remote('b.png'))
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [image('b.png')] }
      ]}
    />
  )
  await openShown('a.png')
  const copySrc = () => dialog().getAttribute('data-native-chat-copy-image-src')
  expect(shown()).toBeUndefined()
  expect(copySrc()).toBeNull()
  decoding.finish(remote('a.png'))
  await settle()
  expect(shown()).toBe('a.png')
  expect(copySrc()).toBe(remote('a.png'))

  // While b.png loads, a.png is still what shows, so it is still what Copy takes.
  await right()
  expect(shown()).toBe('a.png')
  expect(copySrc()).toBe(remote('a.png'))
  decoding.finish(remote('b.png'))
  await settle()
  expect(shown()).toBe('b.png')
  expect(copySrc()).toBe(remote('b.png'))
})

it('drops a step’s decode once the user has stepped back, keeping the image on screen', async () => {
  decoding.hold(remote('b.png'))
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [image('b.png')] }
      ]}
    />
  )
  await openShown('a.png')
  await right()
  await left()
  expect(shown()).toBe('a.png')
  // b.png finishing late must not take the frame from the image the user stepped back to.
  decoding.finish(remote('b.png'))
  await settle()
  expect(shown()).toBe('a.png')
  expect(dialog().getAttribute('data-native-chat-copy-image-src')).toBe(remote('a.png'))
})

it('keeps the previous image through a short wait, then shows Loading until the next loads or fails', async () => {
  decoding.hold(remote('a.png'))
  decoding.hold(remote('b.png'))
  render(
    <Chat
      messages={[
        { id: 'first', images: [image('a.png')] },
        { id: 'second', images: [image('b.png')] }
      ]}
    />
  )
  await openShown('a.png')
  // No chip flashes for a picture that arrives within the grace time.
  expect(loadingChip()).toBeNull()
  await pastGrace()
  expect(loadingChip()).toBeTruthy()
  decoding.finish(remote('a.png'))
  await settle()
  expect(loadingChip()).toBeNull()
  expect(shown()).toBe('a.png')

  await right()
  expect(shown()).toBe('a.png')
  expect(loadingChip()).toBeNull()
  await pastGrace()
  expect(dialog().querySelector('img')).toBeNull()
  expect(loadingChip()).toBeTruthy()
  decoding.fail(remote('b.png'))
  await settle()
  expect(loadingChip()).toBeNull()
  expect(screen.getByRole('status').textContent).toBe("Couldn't load b.png")
})

function MarkdownChat({ messages }: { messages: { id: string; src: string; alt?: string }[] }) {
  return (
    <NativeChatMarkdownImageOwnerContext value={OWNER}>
      <NativeChatImageGallery loadedMessageIds={new Set(messages.map(({ id }) => id))}>
        <div data-native-chat-gallery-root="">
          {messages.map((message) => (
            <NativeChatGalleryMessageContext key={message.id} value={message.id}>
              <NativeChatMarkdownImage src={message.src} alt={message.alt} />
            </NativeChatGalleryMessageContext>
          ))}
        </div>
      </NativeChatImageGallery>
    </NativeChatMarkdownImageOwnerContext>
  )
}

it('names a Markdown image that fails in the viewer', async () => {
  decoding.breakWhen((src) => src === remote('diagram.png'))
  render(
    <MarkdownChat
      messages={[
        { id: 'first', src: 'https://example.invalid/a.png', alt: 'a.png' },
        { id: 'second', src: 'https://example.invalid/diagram.png', alt: 'diagram.png' }
      ]}
    />
  )
  // Remote Markdown images stay gated until explicitly loaded by the user.
  for (const button of screen.getAllByRole('button', { name: 'Load image' })) {
    fireEvent.click(button)
  }
  await openShown('a.png')
  await right()
  expect(screen.getByRole('status').textContent).toBe("Couldn't load diagram.png")
})

it('leaves GitHub attachment images out of the image set', () => {
  render(
    <MarkdownChat
      messages={[
        { id: 'first', src: 'https://example.invalid/a.png', alt: 'a.png' },
        {
          id: 'second',
          src: 'https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000000',
          alt: 'attachment.png'
        }
      ]}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Load image' }))
  expect(document.querySelectorAll('[data-native-chat-gallery-item]')).toHaveLength(1)
  open('a.png')
  // A lone image shows no arrows: the attachment is not a step away.
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Next image' })).toBeNull()
})
