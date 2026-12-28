// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyNativeChatSelection } from '../input/quotes/native-chat-quote-selection'
import { mountChat, reply, selectAllOf, selectWords } from './rich-copy-dom.test-fixture'
import { readRichCopyRange } from './rich-copy-dom-reader'
import { RichCopyDeclined } from './rich-copy-dom-walk'
import { copyRichChatSelection } from './rich-copy-selection'
import { RICH_CHAT_COPY } from './rich-copy-switch'

afterEach(() => {
  vi.restoreAllMocks()
  RICH_CHAT_COPY.enabled = true
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

function copyEvent({ refuses, target }: { refuses?: string; target?: EventTarget } = {}) {
  const data = new Map<string, string>()
  const event = {
    defaultPrevented: false,
    target: target ?? null,
    clipboardData: {
      setData: vi.fn((type: string, value: string) => {
        if (type !== refuses) {
          data.set(type, value)
        }
      }),
      getData: (type: string) => data.get(type) ?? '',
      clearData: (type?: string) => void (type ? data.delete(type) : data.clear())
    },
    preventDefault: vi.fn(() => {
      event.defaultPrevented = true
    })
  }
  return { event, data }
}

const BODY = '<p>One <strong>two</strong></p><ol start="1"><li>Three</li></ol>'

describe('answering a copy', () => {
  it('writes both formats, and only then takes the copy from the browser', () => {
    const root = mountChat(reply(BODY))
    selectWords('One', 'Three')
    const { event, data } = copyEvent()
    expect(copyRichChatSelection(event, root)).toBe(true)
    expect(Object.fromEntries(data)).toEqual({
      'text/plain': 'One two\n\n1. Three',
      'text/html': '<p>One <strong>two</strong></p><ol start="1"><li>Three</li></ol>'
    })
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.clipboardData.setData.mock.invocationCallOrder.at(-1)).toBeLessThan(
      event.preventDefault.mock.invocationCallOrder[0]!
    )
  })

  it.each(['text/plain', 'text/html'])(
    'leaves nothing behind where the clipboard does not take %s',
    (refuses) => {
      const root = mountChat(reply(BODY))
      selectWords('One', 'Three')
      const { event, data } = copyEvent({ refuses })
      expect(copyRichChatSelection(event, root)).toBe(false)
      expect(data.size).toBe(0)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
  )

  it('does not touch a copy it has nothing for, or that something else took', () => {
    const root = mountChat(`${reply(BODY)}<div class="row">A notice</div>`)
    const { event } = copyEvent()
    document.getSelection()?.removeAllRanges()
    expect(copyRichChatSelection(event, root)).toBe(false)
    selectAllOf(root)
    expect(copyRichChatSelection(event, root)).toBe(false)
    selectWords('One')
    expect(copyRichChatSelection({ ...event, defaultPrevented: true }, root)).toBe(false)
    expect(copyRichChatSelection({ ...event, clipboardData: null }, root)).toBe(false)
    expect(event.clipboardData.setData).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('leaves the copy of a field to the field, even while the chat holds a selection', () => {
    const root = mountChat(`${reply(BODY)}<input value="typed"><textarea>typed</textarea>`)
    selectWords('One')
    for (const field of root.querySelectorAll('input, textarea')) {
      const { event } = copyEvent({ target: field })
      expect(copyRichChatSelection(event, root)).toBe(false)
      expect(event.clipboardData.setData).not.toHaveBeenCalled()
    }
  })

  it('switched off, leaves the copy exactly as it was before', () => {
    const root = mountChat(reply(BODY))
    selectWords('One', 'Three')
    RICH_CHAT_COPY.enabled = false
    const off = copyEvent()
    expect(copyRichChatSelection(off.event, root)).toBe(false)
    copyNativeChatSelection(off.event, root)
    const today = copyEvent()
    copyNativeChatSelection(today.event, root)
    expect(off.data).toEqual(today.data)
    expect(off.event.defaultPrevented).toBe(today.event.defaultPrevented)
  })
})

describe('a selection too large to read while someone waits', () => {
  const read = (limits: { nodes: number; characters: number }) => {
    const root = mountChat(reply('<p>words</p>'.repeat(50)))
    return () => readRichCopyRange(selectAllOf(root).getRangeAt(0), root, { limits })
  }

  it('is left to the browser past either limit', () => {
    expect(read({ nodes: 20, characters: 1000 })).toThrow(RichCopyDeclined)
    expect(read({ nodes: 1000, characters: 100 })).toThrow(RichCopyDeclined)
    expect(read({ nodes: 1000, characters: 1000 })()).toHaveLength(50)
  })
})

it('falls back to the browser when reading fails in a way nobody planned for', () => {
  const root = mountChat(reply(BODY))
  const selection = selectWords('One', 'Three')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(selection, 'toString').mockImplementation(() => {
    throw new Error('detached')
  })
  const { event } = copyEvent()
  expect(copyRichChatSelection(event, root)).toBe(false)
  expect(warn).toHaveBeenCalledOnce()
  expect(event.preventDefault).not.toHaveBeenCalled()
})
