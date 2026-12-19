// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { nativeChatNotesImageName } from './native-chat-media-notes'
import {
  nativeChatAnnotateReason,
  nativeChatNotesCloseBlockedText
} from './native-chat-notes-reasons'
import { handleNativeChatMediaViewportKey } from './native-chat-media-viewport-keys'
import { useNativeChatMediaViewerFocus } from './use-native-chat-media-viewer-focus'
import { clearNativeChatComposerDraftsForTests } from '../../drafts/native-chat-draft-reset'

beforeEach(() => {
  clearNativeChatComposerDraftsForTests()
})

it('names a copy of a marked copy by generation, never -notes-notes', () => {
  expect(nativeChatNotesImageName('dashboard.png', undefined)).toBe('dashboard-notes.png')
  expect(nativeChatNotesImageName('dashboard-notes.png', undefined)).toBe('dashboard-notes-2.png')
  expect(nativeChatNotesImageName('dashboard-notes-2.png', undefined)).toBe('dashboard-notes-3.png')
  expect(nativeChatNotesImageName('clip.mov', 1.5)).toBe('clip-1_50s-notes.png')
})

it('says why notes wait, by what the message box is doing', () => {
  const reasons = (['unavailable', 'images', 'editing', 'goal', 'command'] as const).map(
    (blocked) => nativeChatNotesCloseBlockedText(translate, blocked)
  )
  expect(new Set(reasons).size).toBe(5)
  expect(reasons[3]).toContain('Goals')
})

it('makes images over 33 megapixels view-only, with a reason', () => {
  expect(nativeChatAnnotateReason(translate, true, { width: 6000, height: 5500 })).toBeNull()
  expect(nativeChatAnnotateReason(translate, true, { width: 7700, height: 4400 })).toContain(
    '33 megapixels'
  )
  expect(nativeChatAnnotateReason(translate, false, undefined)).not.toBeNull()
})

it('Shift+arrow pans a larger step than arrow', () => {
  const steps: number[] = []
  const viewport = document.createElement('div')
  viewport.addEventListener('wheel', (event) => steps.push(event.deltaX))
  const panZoom = {
    zoomBy: () => {},
    fit: () => {},
    isFitted: false,
    canZoomIn: true,
    canZoomOut: true
  }
  for (const shiftKey of [false, true]) {
    handleNativeChatMediaViewportKey(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these fields of the key event.
      {
        key: 'ArrowRight',
        shiftKey,
        altKey: false,
        metaKey: false,
        ctrlKey: false,
        target: viewport,
        currentTarget: viewport
      } as unknown as React.KeyboardEvent<HTMLDivElement>,
      { panZoom, annotating: false, onPlace: () => {} }
    )
  }
  expect(steps[1]).toBeGreaterThan(steps[0])
})

it('focus starts on the media once; stepping leaves it be, and closing returns it to the opener', () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  let mediaFocused = 0
  const event = (): Event => new Event('focus', { cancelable: true })
  const viewer = renderHook(() => useNativeChatMediaViewerFocus(() => (mediaFocused += 1)))
  const opened = event()
  viewer.result.current.onOpenAutoFocus(opened)
  expect(opened.defaultPrevented).toBe(true)
  expect(mediaFocused).toBe(1)
  // A step re-renders the same body: nothing reopens, so focus stays where the user left it.
  opener.blur()
  viewer.rerender()
  expect(mediaFocused).toBe(1)
  const closed = event()
  viewer.result.current.onCloseAutoFocus(closed)
  expect(closed.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(opener)
  opener.remove()
})
