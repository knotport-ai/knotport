// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  copyNativeChatSelection,
  nativeChatSelectionText,
  NATIVE_CHAT_SECRET_PROPS
} from '../input/quotes/native-chat-quote-selection'
import {
  mountChat,
  reply,
  selectAllOf,
  selectPoints,
  selectWords,
  textNode
} from './rich-copy-dom.test-fixture'
import { RICH_COPY_MAX_CHARACTERS } from './rich-copy-dom-walk'
import { copyRichChatSelection } from './rich-copy-selection'
import { RICH_CHAT_COPY } from './rich-copy-switch'

afterEach(() => {
  vi.restoreAllMocks()
  RICH_CHAT_COPY.enabled = true
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

const secret = (words: string): string =>
  `<div ${Object.keys(NATIVE_CHAT_SECRET_PROPS).join(' ')}><p>Webhook ${words}</p></div>`
const CARD = secret('<code>key-one</code> <code>key-two</code>')
const NOTICE = '<div>A notice</div>'

type Clipboard = { refuses?: string; target?: EventTarget; missing?: boolean }

/** What lands when both of a transcript's copy handlers have been asked, or null where the browser's own copy would. */
function landed(
  root: HTMLElement,
  { refuses, target, missing }: Clipboard = {}
): Record<string, string> | null {
  const data = new Map<string, string>()
  const event = {
    defaultPrevented: false,
    target: target ?? null,
    clipboardData: missing
      ? null
      : {
          setData: (type: string, value: string) =>
            void (type === refuses ? undefined : data.set(type, value)),
          getData: (type: string) => data.get(type) ?? '',
          clearData: (type?: string) => void (type ? data.delete(type) : data.clear())
        },
    preventDefault: vi.fn(() => {
      event.defaultPrevented = true
    })
  }
  copyRichChatSelection(event, root)
  copyNativeChatSelection(event, root)
  return event.defaultPrevented ? Object.fromEntries(data) : null
}

describe('a copy that takes in a secret', () => {
  it('has both formats, without the secret, where all the rest can be read', () => {
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply('<p>After</p>')}`)
    selectAllOf(root)
    expect(landed(root)).toEqual({
      'text/plain': 'Before\n\nAfter',
      'text/html': '<p>Before</p><p>After</p>'
    })
  })

  it('is empty where nothing else is selected', () => {
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply('<p>After</p>')}`)
    selectWords('key-one', 'key-two')
    expect(landed(root)).toEqual({ 'text/plain': '', 'text/html': '' })
  })

  it('has the other words alone where some of them are not prose of the chat', () => {
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${NOTICE}${reply('<p>After</p>')}`)
    selectWords('Before', 'After')
    expect(landed(root)).toEqual({ 'text/plain': 'Before\n\nA notice\nAfter', 'text/html': '' })
  })

  it('leaves out a secret of which only a part is selected', () => {
    const root = mountChat(`${NOTICE}${CARD}${NOTICE.replace('A', 'Another')}`)
    selectWords('A notice', 'key-one')
    expect(landed(root)).toEqual({ 'text/plain': 'A notice', 'text/html': '' })
    selectWords('key-two', 'Another notice')
    expect(landed(root)).toEqual({ 'text/plain': 'Another notice', 'text/html': '' })
  })

  it('has the other words alone when there is too much to read in time', () => {
    const long = 'x'.repeat(RICH_COPY_MAX_CHARACTERS)
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply(`<p>${long}</p>`)}`)
    selectAllOf(root)
    expect(landed(root)).toEqual({ 'text/plain': `Before\n\n${long}`, 'text/html': '' })
  })

  it('has the other words alone when reading fails in a way nobody planned for', () => {
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply('<p>After</p>')}`)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(selectAllOf(root), 'toString').mockImplementation(() => {
      throw new Error('detached')
    })
    expect(landed(root)).toEqual({ 'text/plain': 'Before\n\nAfter', 'text/html': '' })
  })

  it.each([
    ['HTML', { refuses: 'text/html' }, { 'text/plain': 'Before\n\nAfter' }],
    ['words', { refuses: 'text/plain' }, { 'text/html': '' }],
    ['anything', { missing: true }, {}]
  ])(
    'is still kept from the browser where the clipboard does not take %s',
    (_, given, expected) => {
      const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply('<p>After</p>')}`)
      selectAllOf(root)
      expect(landed(root, given)).toEqual(expected)
    }
  )

  it('is kept from the browser with copies in both formats switched off', () => {
    const root = mountChat(`${reply('<p>Before</p>')}${CARD}${reply('<p>After</p>')}`)
    RICH_CHAT_COPY.enabled = false
    selectAllOf(root)
    expect(landed(root)).toEqual({ 'text/plain': 'Before\n\nAfter', 'text/html': '' })
  })

  it('is kept from the browser when it starts in a place with a copy of its own', () => {
    const root = mountChat(
      `<div class="monaco-editor"><p>Code</p></div>${CARD}${reply('<p>After</p>')}`
    )
    selectWords('Code', 'After')
    const target = root.querySelector('.monaco-editor')!
    expect(landed(root, { target })).toEqual({ 'text/plain': 'Code\n\nAfter', 'text/html': '' })
  })

  it('is kept from the browser when it reaches past the chat, to a secret of another one', () => {
    const root = mountChat(reply('<p>Inside</p>'))
    document.body.insertAdjacentHTML('beforeend', `${CARD}<p>Outside</p>`)
    selectWords('Inside', 'Outside')
    expect(landed(root)).toEqual({ 'text/plain': 'Inside\n\nOutside', 'text/html': '' })
  })

  it('is kept from the browser when it starts in a tree of its own, where the page shows a caret', () => {
    const root = mountChat(`<div class="host"></div>${CARD}${reply('<p>After</p>')}`)
    const caret = textNode('After')
    const selection = selectPoints(caret, 5, caret, 5)
    Reflect.set(selection, 'getComposedRanges', () => [
      { startContainer: root, startOffset: 0, endContainer: caret, endOffset: 5 }
    ])
    try {
      expect(landed(root)).toEqual({ 'text/plain': 'After', 'text/html': '' })
    } finally {
      Reflect.deleteProperty(selection, 'getComposedRanges')
    }
  })

  it('has spaces and line ends as this computer writes them', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)')
    const root = mountChat(`<div>Two\u00a0words</div>${CARD}${NOTICE}`)
    selectAllOf(root)
    expect(landed(root)?.['text/plain']).toBe('Two words\r\nA notice')
  })

  it('has the words that other copies of that selection have', () => {
    const root = mountChat(
      `${reply('<p>Before <strong>that</strong></p><ul><li>One</li></ul>')}${CARD}${NOTICE}`
    )
    const selection = selectAllOf(root)
    expect(landed(root)?.['text/plain']).toBe(nativeChatSelectionText(selection, root))
  })
})

it('leaves a copy beside a secret to the browser as before', () => {
  const root = mountChat(`${CARD}${NOTICE}${reply('<p>After</p>')}`)
  selectWords('A notice', 'After')
  expect(landed(root)).toBeNull()
  document.getSelection()?.removeAllRanges()
  expect(landed(root)).toBeNull()
})
