import { readRichChatSelection } from './rich-copy-selection'
import type { RichCopyContent } from './rich-copy-document'

/** Mounts a chat scroller and gives its element; `body` is what the transcript draws. */
export function mountChat(body: string): HTMLElement {
  document.body.innerHTML = `<div data-native-chat-scroll>${body}</div>`
  const root = document.querySelector<HTMLElement>('[data-native-chat-scroll]')
  if (!root) {
    throw new Error('Expected a chat scroller')
  }
  return root
}

/** A reply as the document variant draws it. */
export function reply(body: string): string {
  return `<div data-markdown-variant="document">${body}</div>`
}

export function textNode(words: string, root: Node = document.body): Text {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && node.data.includes(words)) {
      return node
    }
  }
  throw new Error(`Expected the page to show "${words}"`)
}

/** Selects from the start of `from` to the end of `to`, as a drag between those words does. */
export function selectWords(from: string, to = from): Selection {
  const first = textNode(from)
  const last = textNode(to)
  return selectPoints(first, first.data.indexOf(from), last, last.data.indexOf(to) + to.length)
}

export function selectPoints(
  startNode: Node,
  startOffset: number,
  endNode: Node,
  endOffset: number
): Selection {
  const selection = document.getSelection()
  if (!selection) {
    throw new Error('Expected a document selection')
  }
  const range = document.createRange()
  range.setStart(startNode, startOffset)
  range.setEnd(endNode, endOffset)
  selection.removeAllRanges()
  selection.addRange(range)
  return selection
}

export function selectAllOf(element: Element): Selection {
  return selectPoints(element, 0, element, element.childNodes.length)
}

export function copied(selection: Selection, root: Element): RichCopyContent {
  const content = readRichChatSelection(selection, root)
  if (!content) {
    throw new Error('Expected the selection to copy in both formats')
  }
  return content
}
