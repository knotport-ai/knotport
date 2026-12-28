// Code is copied letter for letter. Its colored pieces are too many to ask the page's styles about
// one by one, so only their markup can leave one out.
import { isExcludedMarkup } from './rich-copy-dom-exclusions'
import {
  selectedChildren,
  selectedTextOf,
  spendRichCopyNode,
  type RichCopyDomRead
} from './rich-copy-dom-walk'

type CodeText = { text: string; lineEnds: boolean }

function endLine(code: CodeText): void {
  code.lineEnds ||= code.text !== '' && !code.text.endsWith('\n')
}

function append(code: CodeText, text: string): void {
  if (text) {
    code.text += (code.lineEnds ? '\n' : '') + text
    code.lineEnds = false
  }
}

function collect(
  read: RichCopyDomRead,
  element: Element,
  contained: boolean,
  code: CodeText
): void {
  for (const { child, contained: whole } of selectedChildren(read, element, contained)) {
    spendRichCopyNode(read)
    if (child instanceof Text) {
      append(code, selectedTextOf(read, child))
    } else if (child instanceof Element && !isExcludedMarkup(child)) {
      const tag = child.tagName.toUpperCase()
      if (tag === 'BR') {
        append(code, whole ? '\n' : '')
        continue
      }
      // A diff draws each line in its own box; the pieces of one line are spans.
      const line = tag === 'DIV'
      if (line) {
        endLine(code)
      }
      collect(read, child, whole, code)
      if (line) {
        endLine(code)
      }
    }
  }
}

export function readRichCopyCode(
  read: RichCopyDomRead,
  element: Element,
  contained: boolean
): string {
  const code: CodeText = { text: '', lineEnds: false }
  collect(read, element, contained, code)
  return code.text
}
