import { afterEach, describe, expect, it } from 'vitest'
import {
  approveRemoteChatImageUrl,
  clearApprovedRemoteChatImageUrlsForTest
} from '../media/remote-chat-image-url'
import { RICH_COPY_EMAIL } from './rich-copy-email.test-fixture'
import { richCopyOfMarkdown } from './rich-copy-markdown-reader'

afterEach(clearApprovedRemoteChatImageUrlsForTest)

const count = (html: string, tag: string): number => html.split(`<${tag}>`).length - 1

describe('copying a draft from the words its author wrote', () => {
  it('gives a mail back letter for letter, and its structure as clean HTML', () => {
    const { text, html } = richCopyOfMarkdown(RICH_COPY_EMAIL)!
    expect(text).toBe(RICH_COPY_EMAIL)
    expect(html.match(/<ol start="1">/g)).toHaveLength(2)
    expect(['p', 'li', 'br'].map((tag) => count(html, tag))).toEqual([6, 5, 1])
    expect(html).toMatch(/<p>Best,<br>Mira<\/p>$/)
    expect(html).not.toMatch(/class=|style=|data-/)
  })

  it('keeps numbers as typed, nested lists, tasks and a single line break', () => {
    expect(
      richCopyOfMarkdown('1. One\n4. Four\n   - Inner\n\n- [x] Done\n\nLine one\nLine two')
    ).toEqual({
      text: '1. One\n4. Four\n   - Inner\n\n- [x] Done\n\nLine one\nLine two',
      html: '<ol start="1"><li>One</li></ol><ol start="4"><li>Four<ul><li>Inner</li></ul></li></ol><ul><li>[x] Done</li></ul><p>Line one<br>Line two</p>'
    })
  })

  it('keeps marks and web links, and only the words of any other link', () => {
    expect(
      richCopyOfMarkdown(
        '**Bold**, *soft*, ~~old~~ and `code`: [web](https://example.com), [mail](mailto:a@example.com), [here](./notes.md), [disk](file:///example/workspace/a.txt)'
      )
    ).toEqual({
      text: 'Bold, soft, old and code: web, mail, here, disk',
      html: '<p><strong>Bold</strong>, <em>soft</em>, <del>old</del> and <code>code</code>: <a href="https://example.com">web</a>, <a href="mailto:a@example.com">mail</a>, here, disk</p>'
    })
  })

  it('keeps code, quotes, headings and tables apart', () => {
    const { text, html } = richCopyOfMarkdown(
      '# Title\n\n> Quoted\n\n```sh\nls  -la\n```\n\n| A | B |\n| --- | ---: |\n| 1 | |'
    )!
    expect(text).toBe('Title\n\nQuoted\n\nls  -la\n\nA\tB\n1\t')
    expect(html).toBe(
      '<h1>Title</h1><blockquote><p>Quoted</p></blockquote><pre><code>ls  -la</code></pre><table border="1" cellpadding="4"><thead><tr><th>A</th><th align="right">B</th></tr></thead><tbody><tr><td>1</td><td align="right"></td></tr></tbody></table>'
    )
  })

  it('writes a formula as its TeX', () => {
    expect(richCopyOfMarkdown('Let $x^2$ be')).toEqual({
      text: 'Let $x^2$ be',
      html: '<p>Let $x^2$ be</p>'
    })
  })

  it('takes a picture along only once the reader has loaded it', () => {
    const draft = 'See ![a chart](https://example.com/a.png) here'
    expect(richCopyOfMarkdown(draft)?.html).toBe('<p>See a chart here</p>')
    approveRemoteChatImageUrl('https://example.com/a.png')
    expect(richCopyOfMarkdown(draft)).toEqual({
      text: 'See here',
      html: '<p>See <img src="https://example.com/a.png" alt="a chart"> here</p>'
    })
    expect(richCopyOfMarkdown('![a plan](file:///example/workspace/a.png) too')?.html).toBe(
      '<p>a plan too</p>'
    )
  })

  it('lets no written HTML through but the tags it knows', () => {
    const { text, html } = richCopyOfMarkdown(
      '<div onclick="go()" style="color:red">Boxed</div>\n\nPress <kbd class="k">Esc</kbd> <script>alert(1)</script>now <!-- a note -->'
    )!
    // Chat draws a tag it does not know as the words it is written with, and so do both formats.
    expect(text).toBe('Boxed\n\nPress Esc <script>alert(1)</script>now')
    expect(html).toBe(
      '<p>Boxed</p><p>Press <kbd>Esc</kbd> &lt;script&gt;alert(1)&lt;/script&gt;now</p>'
    )
  })

  it('has nothing to give for an empty draft', () => {
    expect(richCopyOfMarkdown('')).toBeNull()
    expect(richCopyOfMarkdown('\n \n')).toBeNull()
  })
})
