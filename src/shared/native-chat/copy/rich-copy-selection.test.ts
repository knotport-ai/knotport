// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  copied,
  mountChat,
  reply,
  selectAllOf,
  selectPoints,
  selectWords,
  textNode
} from './rich-copy-dom.test-fixture'
import { readRichChatQuote, readRichChatSelection } from './rich-copy-selection'
import { RICH_CHAT_COPY } from './rich-copy-switch'

afterEach(() => {
  vi.restoreAllMocks()
  RICH_CHAT_COPY.enabled = true
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

const LIST =
  '<ol start="1"><li><span>First <strong>bold</strong> point</span></li><li><span>Second point</span></li><li><span>Third point</span></li></ol>'

describe('one block', () => {
  it('keeps the space at an edge that falls between two words', () => {
    const root = mountChat(reply('<p>one two three</p>'))
    expect(copied(selectWords('two '), root)).toEqual({ text: 'two ', html: 'two ' })
    expect(copied(selectWords(' two'), root).text).toBe(' two')
    expect(copied(selectWords('one'), root).text).toBe('one')
  })

  it('copies three words of a list item without its number or list', () => {
    const root = mountChat(reply(LIST))
    expect(copied(selectWords('Second point'), root)).toEqual({
      text: 'Second point',
      html: 'Second point'
    })
  })

  it('drops what a triple click carries over into the next item or paragraph', () => {
    const root = mountChat(reply(`${LIST}<p>After</p>`))
    const items = root.querySelectorAll('li')
    expect(copied(selectPoints(textNode('Second'), 0, items[2], 0), root)).toEqual({
      text: 'Second point',
      html: 'Second point'
    })
    expect(copied(selectPoints(textNode('Third'), 0, root.querySelector('p')!, 0), root).text).toBe(
      'Third point'
    )
  })

  it('keeps the bold and the link around a few words inside them', () => {
    const root = mountChat(
      reply(
        '<p>See <a href="https://example.com/a?b=1&c=2"><strong>the whole guide</strong></a></p>'
      )
    )
    expect(copied(selectWords('whole'), root)).toEqual({
      text: 'whole',
      html: '<a href="https://example.com/a?b=1&amp;c=2"><strong>whole</strong></a>'
    })
  })

  it('leaves out the quote around a selection made inside it', () => {
    const root = mountChat(reply('<p>Before</p><blockquote><p>One</p><p>Two</p></blockquote>'))
    expect(copied(selectWords('One', 'Two'), root)).toEqual({
      text: 'One\n\nTwo',
      html: '<p>One</p><p>Two</p>'
    })
    expect(copied(selectWords('Before', 'Two'), root).html).toBe(
      '<p>Before</p><blockquote><p>One</p><p>Two</p></blockquote>'
    )
  })
})

describe('lists', () => {
  it('numbers only the items whose first words are selected', () => {
    const root = mountChat(reply(LIST))
    expect(copied(selectWords('bold', 'Second point'), root)).toEqual({
      text: 'bold point\n\n2. Second point',
      html: '<p><strong>bold</strong> point</p><ol start="2"><li>Second point</li></ol>'
    })
    expect(copied(selectWords('Second', 'Third point'), root)).toEqual({
      text: '2. Second point\n3. Third point',
      html: '<ol start="2"><li>Second point</li><li>Third point</li></ol>'
    })
  })

  it('starts a list of its own at each number that does not follow on', () => {
    const root = mountChat(
      reply('<ol><li value="1">One</li><li value="4">Four</li><li value="5">Five</li></ol>')
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: '1. One\n4. Four\n5. Five',
      html: '<ol start="1"><li>One</li></ol><ol start="4"><li>Four</li><li>Five</li></ol>'
    })
  })

  it('indents nested lists and further paragraphs under the item they belong to', () => {
    const root = mountChat(
      reply(
        '<ol><li><p>Outer</p><p>More</p></li><li><span>Next</span><ul><li>Inner</li><li>Last</li></ul></li></ol>'
      )
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: '1. Outer\n\n   More\n2. Next\n   - Inner\n   - Last',
      html: '<ol start="1"><li><p>Outer</p><p>More</p></li><li>Next<ul><li>Inner</li><li>Last</li></ul></li></ol>'
    })
    expect(copied(selectWords('Last'), root).text).toBe('Last')
  })

  it('writes the checkbox of a task as text', () => {
    const root = mountChat(
      reply(
        '<ul><li><input type="checkbox" checked disabled> <span>Done</span></li><li><input type="checkbox" disabled> <span>Open</span></li></ul>'
      )
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: '- [x] Done\n- [ ] Open',
      html: '<ul><li>[x] Done</li><li>[ ] Open</li></ul>'
    })
  })
})

describe('paragraphs, code and tables', () => {
  it('separates blocks with a blank line and keeps a hard break as one', () => {
    const root = mountChat(
      reply('<h2>Title</h2>\n<p>Best,<br>\nMira</p>\n<hr>\n<p>End\u00a0now</p>')
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'Title\n\nBest,\nMira\n\nEnd now',
      html: '<h2>Title</h2><p>Best,<br>Mira</p><hr><p>End\u00a0now</p>'
    })
  })

  it('keeps a break the reader selected last, and none they dragged past', () => {
    const root = mountChat(reply('<p>Best,<br>Mira</p>'))
    const paragraph = root.querySelector('p')!
    expect(copied(selectPoints(paragraph, 0, paragraph, 2), root).text).toBe('Best,\n')
    expect(copied(selectPoints(paragraph, 0, paragraph.querySelector('br')!, 0), root).text).toBe(
      'Best,'
    )
  })

  it('copies code letter for letter, without the language or the button above it', () => {
    const root = mountChat(
      reply(
        '<p>Run</p><div data-native-chat-code-block><div><span data-native-chat-find-skip>Shell</span><button>Copy</button></div><pre><code><span>  if (a &lt; b) {</span>\n<span>    go()</span>\n  }\n</code></pre></div>'
      )
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'Run\n\n  if (a < b) {\n    go()\n  }\n',
      html: '<p>Run</p><pre><code>  if (a &lt; b) {\n    go()\n  }\n</code></pre>'
    })
    expect(copied(selectWords('go()'), root)).toEqual({ text: 'go()', html: '<code>go()</code>' })
  })

  it('separates cells with tabs, keeps a last empty cell, and drops a row it only touched', () => {
    const root = mountChat(
      reply(
        '<table><thead><tr><th style="text-align:center">Name</th><th>Note</th></tr></thead><tbody><tr><td>A</td><td>first<br>second</td></tr><tr><td>B</td><td></td></tr></tbody></table><p>After</p>'
      )
    )
    expect(copied(selectAllOf(root.querySelector('table')!), root)).toEqual({
      text: 'Name\tNote\nA\tfirst second\nB\t',
      html: '<table border="1" cellpadding="4"><thead><tr><th align="center">Name</th><th>Note</th></tr></thead><tbody><tr><td>A</td><td>first<br>second</td></tr><tr><td>B</td><td></td></tr></tbody></table>'
    })
    const cells = root.querySelectorAll('td')
    expect(copied(selectPoints(textNode('A'), 0, cells[2], 0), root).text).toBe('A\tfirst second')
    expect(copied(selectWords('first'), root)).toEqual({ text: 'first', html: 'first' })
  })

  it('writes a formula as its TeX, and nothing of how it is drawn', () => {
    const katex = (tex: string, words: string): string =>
      `<span data-math-source="${tex}"><span class="katex"><span class="katex-mathml"><math><mi>${words}</mi><annotation>${tex}</annotation></math></span><span class="katex-html" aria-hidden="true"><span>${words}</span></span></span></span>`
    const root = mountChat(
      reply(
        `<p>Let ${katex('$x^2$', 'x2')} be</p><p><span data-math-display data-math-source="$$\ny &lt; 1\n$$"><span class="katex-html">y1</span></span></p>`
      )
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'Let $x^2$ be\n\n$$\ny < 1\n$$',
      html: '<p>Let $x^2$ be</p><p>$$<br>y &lt; 1<br>$$</p>'
    })
    // The end drifted into the clipped part of the formula without taking a glyph of it.
    const clipped = root.querySelector('.katex-mathml mi')!.firstChild!
    expect(copied(selectPoints(textNode('Let'), 0, clipped, 0), root).text).toBe('Let')
  })

  it('says which way a block reads only where that changes', () => {
    const root = mountChat(
      reply(
        '<p dir="ltr">One</p><p dir="rtl">\u05e9\u05dc\u05d5\u05dd <span dir="ltr">two</span></p>'
      )
    )
    expect(copied(selectAllOf(root), root).html).toBe(
      '<p>One</p><p dir="rtl">\u05e9\u05dc\u05d5\u05dd <span dir="ltr">two</span></p>'
    )
  })

  it('keeps the words of a streaming reply that are still fading in', () => {
    const root = mountChat(
      reply(
        '<p><span data-word-group>Some <span data-word style="opacity:0">fresh</span> <span data-word style="opacity:0">words</span></span></p>'
      )
    )
    expect(copied(selectAllOf(root), root).text).toBe('Some fresh words')
  })
})

describe('several messages', () => {
  it('leaves out timestamps, buttons and thought headlines between them', () => {
    const root = mountChat(
      `${reply('<p>Question</p>')}<div class="select-none">10:42</div><button>Thought for 8s</button>${reply('<p>Answer</p>')}`
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'Question\n\nAnswer',
      html: '<p>Question</p><p>Answer</p>'
    })
  })

  it('leaves the whole copy to the browser when other words stand between them', () => {
    const root = mountChat(
      `${reply('<p>Question</p>')}<div>A notice</div>${reply('<p>Answer</p>')}`
    )
    expect(readRichChatSelection(selectAllOf(root), root)).toBeNull()
  })
})

describe('what it leaves to the browser', () => {
  it('declines a selection that reaches past the chat, and one in the compact style', () => {
    const root = mountChat(reply('<p>Inside</p>'))
    document.body.insertAdjacentHTML('beforeend', '<p>Outside</p>')
    expect(readRichChatSelection(selectWords('Inside', 'Outside'), root)).toBeNull()
    root.innerHTML = '<div data-markdown-variant="compact"><p>Dense</p></div>'
    expect(readRichChatSelection(selectWords('Dense'), root)).toBeNull()
  })

  it.each([
    '<div contenteditable="true">words</div>',
    '<div role="textbox">words</div>',
    '<div class="xterm">words</div>',
    '<div class="monaco-editor">words</div>'
  ])('declines a selection inside %s', (field) => {
    const root = mountChat(reply(field))
    expect(readRichChatSelection(selectWords('words'), root)).toBeNull()
  })

  it('declines a selection over a part drawn in its own tree', () => {
    const root = mountChat(reply('<p>One</p><div class="host"></div><p>Two</p>'))
    root.querySelector('.host')!.attachShadow({ mode: 'open' }).innerHTML = '<p>Inner</p>'
    expect(readRichChatSelection(selectWords('One', 'Two'), root)).toBeNull()
  })

  it('declines when it would copy a word the browser would not', () => {
    const root = mountChat(reply('<p>Shown</p><p>Kept back</p>'))
    const selection = selectAllOf(root)
    vi.spyOn(selection, 'toString').mockReturnValue('Shown')
    expect(readRichChatSelection(selection, root)).toBeNull()
  })

  it('declines everything while it is switched off', () => {
    const root = mountChat(reply('<blockquote><p>Words</p></blockquote>'))
    RICH_CHAT_COPY.enabled = false
    expect(readRichChatSelection(selectWords('Words'), root)).toBeNull()
    expect(readRichChatQuote(root.querySelector('blockquote')!)).toBeNull()
  })
})

it('copies a drawn quote without the quote around it', () => {
  const root = mountChat(reply(`<blockquote><p>Hi,</p>${LIST}<p>Best,<br>Mira</p></blockquote>`))
  expect(readRichChatQuote(root.querySelector('blockquote')!)?.text).toBe(
    'Hi,\n\n1. First bold point\n2. Second point\n3. Third point\n\nBest,\nMira'
  )
})

it('ends lines the Windows way there', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)')
  const root = mountChat(reply('<p>One</p><p>Two</p>'))
  expect(copied(selectAllOf(root), root)).toEqual({
    text: 'One\r\n\r\nTwo',
    html: '<p>One</p><p>Two</p>'
  })
})
