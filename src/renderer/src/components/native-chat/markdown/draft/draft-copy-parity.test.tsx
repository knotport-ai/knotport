// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RICH_COPY_EMAIL } from '../../../../../../shared/native-chat/copy/rich-copy-email.test-fixture'
import { richCopyOfMarkdown } from '../../../../../../shared/native-chat/copy/rich-copy-markdown-reader'
import { readRichChatSelection } from '../../../../../../shared/native-chat/copy/rich-copy-selection'
import { NativeChatMarkdown } from '../NativeChatMarkdown'

afterEach(cleanup)

// Dragging over a draft and pressing its button must not give two different mails.
it.each([
  ['a mail', RICH_COPY_EMAIL],
  ['lists', '1. One\n4. Four\n   - Inner **bold**\n\n   More\n\n- [x] Done\n- [ ] Open'],
  [
    'marks and links',
    'Hello\n\n**B** *i* ~~s~~ `c` [web](https://example.com/a) [disk](file:///a/b.txt)'
  ],
  [
    'code and a table',
    'Run:\n\n```\nls  -la\n\npwd\n```\n\n| A | B |\n| --- | ---: |\n| 1 | |\n| 2 | x |'
  ],
  ['headings and quotes', '# One\n\n## Two\n\n> Quoted\n>\n> - item\n\n---\n\nLine one\nLine two'],
  [
    'written HTML',
    '<div>Boxed</div>\n\nPress <kbd>Esc</kbd> <script>go()</script>now &amp; H<sub>2</sub>O'
  ],
  [
    'right-to-left words',
    'One\n\n\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd\n\n- \u05d0\u05d7\u05d3'
  ],
  ['a formula', 'Let $x^2$ be\n\n$$\ny < 1\n$$']
])('reads %s from the page as from its source', (_, source) => {
  const { container } = render(
    <TooltipProvider>
      <div data-native-chat-scroll>
        <NativeChatMarkdown rowKey="m" content={source} variant="document" streaming={false} />
      </div>
    </TooltipProvider>
  )
  const root = container.querySelector('[data-native-chat-scroll]')!
  const selection = document.getSelection()!
  selection.selectAllChildren(root)
  const drawn = readRichChatSelection(selection, root)
  const written = richCopyOfMarkdown(source)
  // A code block's last line break is drawn, and is not part of the code.
  expect(drawn?.html.replaceAll('\n</code>', '</code>')).toBe(written?.html)
  expect(drawn?.text).toBe(written?.text)
})
