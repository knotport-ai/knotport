// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  copied,
  mountChat,
  reply,
  selectAllOf,
  selectWords,
  textNode
} from './rich-copy-dom.test-fixture'
import { readRichCopyRange } from './rich-copy-dom-reader'
import { onlyNativeWords } from './rich-copy-native-words'

afterEach(() => {
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

const both = (root: HTMLElement): string => {
  const { text, html } = copied(selectAllOf(root), root)
  return `${text}\n${html}`
}

describe('what stays behind although the page holds it', () => {
  it.each([
    ['not drawn', '<span style="display:none">hidden</span>'],
    ['drawn invisibly', '<span style="visibility:hidden">hidden</span>'],
    ['collapsed', '<span style="visibility:collapse">hidden</span>'],
    ['marked hidden', '<span hidden>hidden</span>'],
    ['inert, as a tab behind another is', '<div inert>hidden</div>'],
    ['hidden from readers of the page', '<span aria-hidden="true">hidden</span>'],
    ['said only aloud', '<span class="sr-only">hidden</span>'],
    ['not selectable', '<span style="user-select:none">hidden</span>'],
    ['marked as not selectable', '<span class="select-none">hidden</span>'],
    ['folded away', '<div data-slot="collapse" data-state="closed"><p>hidden</p></div>'],
    [
      'folding away right now',
      '<div data-slot="collapsible-content" data-state="closed" style="height:20px">hidden</div>'
    ],
    ['a closed disclosure', '<details><summary>Shown</summary><p>hidden</p></details>'],
    ['a secret', '<code data-native-chat-secret="">hidden</code>'],
    ['a label of the app', '<span data-native-chat-find-skip>hidden</span>'],
    ['a button', '<button>hidden</button>'],
    ['a drawn button', '<div role="button">hidden</div>'],
    ['a menu', '<select><option>hidden</option></select>'],
    ['a drawing', '<svg><text>hidden</text></svg>'],
    ['how long a turn took', '<div data-native-chat-turn-status="settled">hidden</div>'],
    ['what a turn does now', '<div data-native-chat-turn-activity="true">hidden</div>'],
    ['code that runs', '<script>hidden</script><style>hidden</style>']
  ])('leaves out words that are %s', (_, part) => {
    const root = mountChat(reply(`<p>Before</p>${part}<p>After</p>`))
    const words = both(root)
    expect(words).toContain('Before')
    expect(words).toContain('After')
    expect(words).not.toContain('hidden')
  })

  it('keeps a visible part of an invisible one, and words at any opacity', () => {
    const root = mountChat(
      reply(
        '<div style="visibility:hidden">gone<p style="visibility:visible">Shown</p></div><p style="opacity:0">Fading</p>'
      )
    )
    expect(copied(selectAllOf(root), root).text).toBe('Shown\n\nFading')
  })
})

describe('what never leaves this computer', () => {
  it.each([
    'file:///example/workspace/report.pdf',
    '/items/12',
    'report.pdf',
    '#section',
    'javascript:alert(1)',
    'knotport://chat/1',
    'data:text/html,hi',
    'http://'
  ])('copies a link to %s as its words', (href) => {
    const root = mountChat(reply(`<p>See <a href="${href}">the report</a>.</p>`))
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'See the report.',
      html: 'See the report.'
    })
  })

  it('takes addresses from what the author wrote, never from what the page makes of them', () => {
    const root = mountChat(
      reply(
        '<p><a href="mailto:a@example.com">Mail</a> <a href="HTTPS://example.com/?q=%22x%22">Web</a></p>'
      )
    )
    expect(copied(selectAllOf(root), root).html).toBe(
      '<a href="mailto:a@example.com">Mail</a> <a href="HTTPS://example.com/?q=%22x%22">Web</a>'
    )
  })

  it('writes no look, hook or label of the page', () => {
    const root = mountChat(
      reply(
        '<p class="my-2" style="color:white;background:#111" id="p1" data-row="7" onclick="go()"><span data-label="extra" data-reserve="more" title="tip">Plain</span> <strong class="x">bold</strong></p>'
      )
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'Plain bold',
      html: 'Plain <strong>bold</strong>'
    })
  })

  it('escapes words that look like HTML', () => {
    const root = mountChat(reply('<p>&lt;img src=x onerror=alert(1)&gt; &amp; "quotes"</p>'))
    expect(copied(selectAllOf(root), root)).toEqual({
      text: '<img src=x onerror=alert(1)> & "quotes"',
      html: '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;'
    })
  })
})

describe('the last check before anything is written', () => {
  const holds = (page: string, native: string): boolean => {
    const root = mountChat(reply(page))
    const range = selectAllOf(root).getRangeAt(0)
    return onlyNativeWords(readRichCopyRange(range, root), native) !== null
  }

  it('lets through words the browser holds too, whatever stands between them', () => {
    expect(holds('<p>One two</p><p>three</p>', 'ONE  two\n\nCopy\nthree')).toBe(true)
    expect(
      holds(
        '<p>\u8bf7\u770b<button>\u56fe</button>\u8fd9\u91cc\u7684\u8bf4\u660e</p>',
        '\u8bf7\u770b\u56fe\u8fd9\u91cc\u7684\u8bf4\u660e'
      )
    ).toBe(true)
    expect(holds('<pre><code>a = 1\nb = 2</code></pre>', '41 a = 1\n42 b = 2')).toBe(true)
  })

  it('stops a word the browser does not hold, or holds somewhere else', () => {
    expect(holds('<p>One</p><p>secret words</p><p>two</p>', 'One two')).toBe(false)
    expect(holds('<p>later words</p><p>first words</p>', 'first words later words')).toBe(false)
  })
})

it('reads the same words again and again without touching the selection', () => {
  const root = mountChat(reply('<p>One <strong>two</strong></p><ol><li>Three</li></ol>'))
  const selection = selectWords('One', 'Three')
  const range = selection.getRangeAt(0)
  const before = [range.startContainer, range.startOffset, range.endContainer, range.endOffset]
  const markup = root.innerHTML
  expect(copied(selection, root)).toEqual(copied(selection, root))
  expect([range.startContainer, range.startOffset, range.endContainer, range.endOffset]).toEqual(
    before
  )
  expect(root.innerHTML).toBe(markup)
  expect(textNode('Three').data).toBe('Three')
})
