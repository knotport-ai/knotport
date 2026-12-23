// @vitest-environment happy-dom
import { messageMedia } from './batch-attachments'
import { resolveBatchImages } from './native-batch-images'
import { act, renderHook, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { useMessageSelection } from './use-message-selection'
import {
  nativeSelectionMessages,
  NativeSelectionContext,
  NativeSelectionDock,
  NativeSelectionRow
} from './NativeMessageSelection'
import {
  attachmentCount,
  forwardUnits,
  toggleRange,
  transcript,
  messageTime
} from './message-batch'
import { ForwardedMessageCard } from './ForwardedMessageCard'
import { parseForwardedMessage } from './forwarded-message-model'

const first = {
  id: 'a',
  timestamp: 1,
  authorName: 'Ana',
  body: '@Scout keep offline drafts'
}
const last = { id: 'b', timestamp: 2, authorName: 'Leo', body: 'Retry on reconnect' }
const batch = { source: 'Launch team', messages: [first, last] }
afterEach(cleanup)

describe('ordered batch selection', () => {
  it('adds either direction of a loaded range without events, preserving prior picks', () => {
    const items = [first, { ...first, id: 'event', selectable: false }, { ...first, id: 'c' }, last]
    expect([...(toggleRange(items, new Set(['b']), 'a', 'b') ?? [])]).toEqual(['b', 'a', 'c'])
    expect(toggleRange(items, new Set(['a']), 'b', 'a')).toEqual(new Set(['a', 'c', 'b']))
    expect(toggleRange(items, new Set(['b']), 'b')).toEqual(new Set())
    const long = Array.from({ length: 51 }, (_, i) => ({ ...first, id: String(i) }))
    expect(toggleRange(long, new Set(), '50', '0')).toBeNull()
  })
  it('uses app-locale time and author when copying', () => {
    expect(transcript(batch.messages)).toBe(
      `${messageTime(1)} · Ana: ${first.body}\n\n${messageTime(2)} · Leo: ${last.body}`
    )
  })
  it('skips live, queued, system and unsent native rows', () => {
    const row: NativeChatMessage = {
      id: 'a',
      role: 'user',
      blocks: [{ type: 'text', text: first.body }],
      source: 'transcript',
      timestamp: 1
    }
    const messages: NativeChatMessage[] = [
      row,
      { ...row, id: 's', role: 'system' },
      { ...row, id: 'p', pendingSend: 'queued' },
      { ...row, id: 'u', unsent: true },
      { ...row, id: 'running', role: 'assistant', state: 'running' }
    ]
    expect(
      nativeSelectionMessages({ messages, agent: 'Scout', working: true }, 'Ana').map(
        (item) => item.id
      )
    ).toEqual(['a'])
  })
})

it('keeps native drafts mounted and blocks sending a selection containing encrypted data', () => {
  const items = [first, { ...last, encrypted: true }]
  function Chat() {
    const selection = useMessageSelection({ messages: items, source: 'Scout', scope: 'chat' })
    return (
      <NativeSelectionContext.Provider value={selection}>
        <button onClick={() => selection.menu.enter('a')}>Start</button>
        {items.map((item) => (
          <NativeSelectionRow key={item.id} id={item.id}>
            <span>{item.body}</span>
          </NativeSelectionRow>
        ))}
        <NativeSelectionDock>
          <textarea defaultValue="unsent draft" />
        </NativeSelectionDock>
      </NativeSelectionContext.Provider>
    )
  }
  const { container } = render(<Chat />)
  const draft = screen.getByDisplayValue('unsent draft')
  fireEvent.click(screen.getByText('Start'))
  fireEvent.click(screen.getByText(last.body), { shiftKey: true })
  expect(screen.getByText('2 selected')).toBeTruthy()
  expect(container.querySelector('[data-selection-forward]')?.hasAttribute('disabled')).toBe(true)
  expect(container.querySelector('[data-selection-handoff]')?.hasAttribute('disabled')).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByDisplayValue('unsent draft')).toBe(draft)
  expect(container.querySelector('[data-conversation-selection-bar]')).toBeNull()
})

it('retains selected messages if the clipboard write fails', async () => {
  const write = vi.fn().mockRejectedValue(new Error('unavailable'))
  vi.stubGlobal('api', { ui: { writeClipboardText: write } })
  try {
    const { result } = renderHook(() =>
      useMessageSelection({ messages: batch.messages, source: 'Scout', scope: 'chat' })
    )
    act(() => result.current.menu.enter('a'))
    await act(async () => result.current.copy())
    expect(write).toHaveBeenCalledWith(transcript([first]))
    expect(result.current.selectedIds.has('a')).toBe(true)
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('forward record', () => {
  it('sends a mobile-readable transcript and opens the full read-only record', async () => {
    const units = forwardUnits(batch, false, 'Review')
    expect(units).toHaveLength(1)
    const unit = units?.[0]
    if (!unit) {
      throw new Error('Missing record')
    }
    expect(unit.text).toContain(transcript(batch.messages))
    expect(attachmentCount(batch.messages)).toBe(0)
    expect(unit.metadata).not.toHaveProperty('attachments')
    const forwarded = parseForwardedMessage(unit.text, unit.metadata)
    if (!forwarded) {
      throw new Error('Missing forward')
    }
    expect(forwarded.sourceLabel).toBe(batch.source)
    render(<ForwardedMessageCard forwarded={forwarded} variant="standalone-peer" />)
    fireEvent.click(screen.getByRole('button', { name: /Forwarded record/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain(last.body)
    expect(dialog.querySelector('textarea,input')).toBeNull()
    // The header and Close stay outside the part that scrolls.
    const body = dialog.querySelector('[data-forward-record-body]')
    expect(body?.contains(screen.getByRole('button', { name: 'Close' }))).toBe(false)
    expect(body?.contains(screen.getByRole('heading', { name: batch.source }))).toBe(false)
    const fallback = parseForwardedMessage(unit.text, {
      ...unit.metadata,
      forward_bundle: { version: 2 }
    })
    expect(fallback?.bundle).toBeUndefined()
    expect(fallback?.body).toContain(last.body)
  })
  it('draws every message of the record as whole Markdown', async () => {
    const filler = 'long reply '.repeat(600)
    const table = '| Repo | Result |\n|---|---|\n| `api` | **merged** |'
    const messages = [first, { ...last, body: `${filler}\n\n${table}\n\nThe very end` }]
    const unit = forwardUnits({ ...batch, messages }, false, '')![0]
    const forwarded = parseForwardedMessage(unit.text, unit.metadata)!
    render(<ForwardedMessageCard forwarded={forwarded} variant="standalone-peer" />)
    fireEvent.click(screen.getByRole('button', { name: /Forwarded record/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('table code')?.textContent).toBe('api')
    expect(dialog.querySelector('table strong')?.textContent).toBe('merged')
    expect(dialog.textContent).toContain(filler.trim())
    expect(dialog.textContent).toContain('The very end')
    expect(dialog.textContent).not.toMatch(/\*\*|`|\|/)
  })
  it('gives each sender one name color, the same in the card and the record', async () => {
    const messages = [
      first,
      last,
      { ...first, id: 'c' },
      { ...first, id: 'd', authorName: 'Scout' }
    ]
    const unit = forwardUnits({ ...batch, messages }, false, '')![0]
    const forwarded = parseForwardedMessage(unit.text, unit.metadata)!
    render(<ForwardedMessageCard forwarded={forwarded} variant="standalone-peer" />)
    const card = screen.getByRole('button', { name: /Forwarded record/ })
    const color = (name: Element) => /text-group-sender-name-\d/.exec(name.className)?.[0]
    const cardColors = [...card.querySelectorAll('b')].map(color)
    fireEvent.click(card)
    const dialog = await screen.findByRole('dialog')
    const [ana, leo, anaAgain, scout] = [...dialog.querySelectorAll('article > b')].map(color)
    expect(new Set([ana, leo, scout]).size).toBe(3)
    expect([ana, leo, scout]).not.toContain(undefined)
    expect(anaAgain).toBe(ana)
    expect(cardColors).toEqual([ana, leo])
  })
  it('sends individual messages with one note and no source identifiers', () => {
    const units = forwardUnits(batch, true, 'Review')
    expect(units).toHaveLength(2)
    expect(units?.[0].text).toContain('Review')
    expect(units?.[1].text).not.toContain('Review')
    expect(units?.[0].metadata).toEqual({
      forwarded: expect.objectContaining({ version: 1, sender_name: 'Ana' })
    })
  })
  it('refuses encrypted, empty, oversized UTF-8 text and oversized combined metadata', () => {
    for (const m of [
      { ...first, encrypted: true },
      { ...first, body: '' },
      { ...first, body: '🌐'.repeat(8500) }
    ]) {
      expect(forwardUnits({ ...batch, messages: [m] }, false, '')).toBeNull()
    }
    const large = { ...batch, messages: [{ ...first, body: 'x'.repeat(18000) }, last] }
    expect(forwardUnits(large, false, '')).toBeNull()
    expect(forwardUnits(large, true, '')).toHaveLength(2)
  })
})

describe('attachment snapshots', () => {
  const image = {
    kind: 'image',
    id: 'source-token',
    name: 'private/draft.png',
    mimeType: 'image/png',
    dataUrl: 'data:image/png;base64,YQ=='
  }
  const file = {
    kind: 'document',
    fileId: 'secret-file',
    revisionId: 'private-revision',
    name: 'folder\\brief.pdf',
    url: 'file:///private/document'
  }
  const voice = {
    kind: 'voice',
    id: 'audio-id',
    mimeType: 'audio/webm',
    durationMs: 1000,
    waveform: [0, 0.6],
    dataUrl: 'data:audio/webm;base64,Yg=='
  }
  const media = messageMedia({ attachments: [image, file, voice] })
  const attached = { ...first, body: '', media }
  it('keeps the attributed text fallback and opens only admitted inline previews', async () => {
    const unit = forwardUnits({ ...batch, messages: [attached, last] }, false, '')?.[0]
    expect(unit?.text).toContain('Name only: brief.pdf')
    expect(unit?.text).toContain('draft.png')
    expect(JSON.stringify(unit)).not.toMatch(/private|secret-file|source-token|audio-id|file:\/\//)
    const forwarded = parseForwardedMessage(unit!.text, unit!.metadata)
    expect(forwarded?.bundle?.entries[0].media).toHaveLength(3)
    render(<ForwardedMessageCard forwarded={forwarded!} variant="standalone-peer" />)
    fireEvent.click(screen.getByRole('button', { name: /Forwarded record/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('img,audio,a')).toBeNull()
    expect(screen.getByRole('button', { name: /brief.pdf/ }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /draft.png Preview/ }))
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(image.dataUrl)
    fireEvent.click(screen.getByRole('button', { name: /Voice message Preview/ }))
    expect(dialog.querySelector('audio')?.getAttribute('src')).toBe(voice.dataUrl)
  })
  it('reattaches image and voice to the individual unit without document grants', () => {
    const units = forwardUnits({ ...batch, messages: [attached, last] }, true, 'Read')
    expect(units?.[0].metadata.attachments).toMatchObject([
      { kind: 'image', name: 'draft.png', dataUrl: image.dataUrl },
      { kind: 'voice', dataUrl: voice.dataUrl, durationMs: 1000 }
    ])
    expect(units?.[0].text).toContain('Name only: brief.pdf')
    expect(units?.[1].metadata.attachments).toBeUndefined()
    expect(JSON.stringify(units)).not.toMatch(/private|source-token|fileId|revisionId/)
  })
  it.each([
    'file:///untrusted',
    'javascript:alert(1)',
    'https://example.invalid/track',
    'data:image/svg+xml;base64,YQ=='
  ])('rejects unsafe record previews %s', (url) => {
    const unit = forwardUnits({ ...batch, messages: [attached, last] }, false, '')![0]
    const bundle = {
      version: 1,
      entries: [
        { ...attached, sequence: 0, media: [{ ...media[0], dataUrl: url }] },
        { ...last, sequence: 1 }
      ]
    }
    expect(
      parseForwardedMessage(unit.text, { ...unit.metadata, forward_bundle: bundle })?.bundle
    ).toBeUndefined()
  })
  it('keeps image-only Native rows, suppresses remote sources, and falls back on expiry', async () => {
    const row: NativeChatMessage = {
      role: 'user',
      id: 'image',
      timestamp: 2,
      source: 'transcript',
      blocks: [{ type: 'image-ref', path: 'folder/example.png' }]
    }
    const messages = nativeSelectionMessages(
      { agent: 'Scout', messages: [row], working: false },
      'Ana'
    )
    const pending = {
      ...messages[0].media![0],
      readImage: vi.fn().mockRejectedValue(new Error('expired'))
    }
    const resolved = await resolveBatchImages({
      source: 'Scout',
      messages: [{ ...messages[0], media: [pending] }]
    })
    const units = forwardUnits(resolved, false, '')
    expect(units?.[0].text).toContain('Name only: example.png')
    expect(JSON.stringify(units)).not.toContain('folder')
    expect(units?.[0].metadata.attachments).toBeUndefined()
  })
})
