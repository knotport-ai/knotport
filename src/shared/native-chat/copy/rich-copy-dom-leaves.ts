// What stands at the ends of the walk over a selection: text, breaks between words, formulas,
// pictures, and the few controls that stand for something an author wrote.
import { formulaHasVisibleOverlap } from '../../markdown/markdown-math-overlap'
import { cachedStyle, isHiddenFromRichCopy, showsSelectableText } from './rich-copy-dom-exclusions'
import {
  RichCopyDeclined,
  selectedTextOf,
  type RichCopyDomContext,
  type RichCopyDomRead
} from './rich-copy-dom-walk'
import {
  appendRichCopyImage,
  appendRichCopyText,
  endRichCopyParagraph,
  type RichCopyFlow,
  type RichCopyWhitespace
} from './rich-copy-flow'
import { portableImageSrc } from './rich-copy-links'

/**
 * Marks what stands for a picture of the message, loaded or not, and holds the picture's name. Any
 * other picture on the page is the app's own, like the icon of a link.
 */
export const MESSAGE_IMAGE_ALT = 'data-native-chat-image-alt'

function whitespaceOf(read: RichCopyDomRead, element: Element): RichCopyWhitespace {
  const whiteSpace = cachedStyle(element, read.caches)?.whiteSpace ?? ''
  return whiteSpace === 'pre-line'
    ? 'lines'
    : /^(?:pre|break-spaces)/.test(whiteSpace)
      ? 'keep'
      : 'collapse'
}

export function readRichCopyText(
  read: RichCopyDomRead,
  node: Text,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): void {
  const text = selectedTextOf(read, node)
  const parent = node.parentElement
  if (!text || !parent || !showsSelectableText(parent, read.caches)) {
    return
  }
  if (!context.supported) {
    if (/[^\t\n\f\r ]/.test(text)) {
      throw new RichCopyDeclined('The selection holds words outside the prose of the chat')
    }
    return
  }
  appendRichCopyText(flow, text, context.marks, whitespaceOf(read, parent))
}

/** Of all controls only a task's checkbox stands for something the author wrote. */
export function readRichCopyControl(
  element: Element,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): void {
  if (
    contained &&
    context.supported &&
    element instanceof HTMLInputElement &&
    element.type === 'checkbox' &&
    element.closest('li') !== null
  ) {
    appendRichCopyText(flow, element.checked ? '[x] ' : '[ ] ', context.marks, 'collapse', true)
  }
}

/** A picture of the message: drawn on its own or in its button, or a box that stands for it. */
export function readRichCopyImage(
  read: RichCopyDomRead,
  element: Element,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): void {
  if (!showsSelectableText(element, read.caches)) {
    return
  }
  const drawn = element.tagName === 'IMG' ? element : element.querySelector(':scope > img')
  const shown =
    drawn !== null &&
    !isHiddenFromRichCopy(drawn, read.caches) &&
    showsSelectableText(drawn, read.caches)
  appendRichCopyImage(
    flow,
    {
      src: shown ? portableImageSrc(drawn.getAttribute('src')) : null,
      alt: element.getAttribute(MESSAGE_IMAGE_ALT)?.trim() ?? ''
    },
    context.marks
  )
}

export function readRichCopyFormula(
  read: RichCopyDomRead,
  element: Element,
  source: string,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): void {
  if (
    !showsSelectableText(element, read.caches) ||
    (!contained && !formulaHasVisibleOverlap(read.range, element))
  ) {
    return
  }
  if (!context.supported) {
    throw new RichCopyDeclined('The selection holds a formula outside the prose of the chat')
  }
  const display = element.hasAttribute('data-math-display')
  const paragraph = { dir: context.dir, line: context.lines }
  if (display) {
    endRichCopyParagraph(flow, paragraph)
  }
  appendRichCopyText(flow, source.trim(), context.marks, 'keep', true)
  if (display) {
    endRichCopyParagraph(flow, paragraph)
  }
}
