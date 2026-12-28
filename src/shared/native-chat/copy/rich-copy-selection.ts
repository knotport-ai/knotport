// Decides whether a chat selection copies as clean HTML and plain text, and writes both. Whatever it
// is not sure of it leaves alone, and the copy goes the way it always has, unless it holds a secret.
import { boundedRangeInRoot } from '../input/quotes/selection-edge-walker'
import { readRichCopyRange } from './rich-copy-dom-reader'
import { RichCopyDeclined } from './rich-copy-dom-walk'
import { selectedRichCopyDocument, type RichCopyContent } from './rich-copy-document'
import { onlyNativeWords } from './rich-copy-native-words'
import { plainClipboardText } from './rich-copy-plain-text'
import { printRichCopy } from './rich-copy-print'
import { selectionHoldsSecret, selectionTextWithoutSecrets } from './rich-copy-secrets'
import { RICH_CHAT_COPY } from './rich-copy-switch'

/** Places with a copy of their own: fields, terminals and the code editor. */
const OWN_COPY_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .xterm, .monaco-editor'

function hasOwnCopy(target: unknown): boolean {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  return element !== null && element.closest(OWN_COPY_SELECTOR) !== null
}

/** A selection that starts or ends between two words of a line holds the space there. */
function withEdgeSpaces(content: RichCopyContent, range: Range): RichCopyContent {
  const { startContainer: start, startOffset, endContainer: end, endOffset } = range
  const before =
    start instanceof Text && /^\S $/.test(start.data.slice(startOffset - 1, startOffset + 1))
  const after = end instanceof Text && /^ \S$/.test(end.data.slice(endOffset - 1, endOffset + 1))
  const pad = (value: string): string => (before ? ' ' : '') + value + (after ? ' ' : '')
  return { text: pad(content.text), html: pad(content.html) }
}

function readSelected(
  range: Range,
  root: Element,
  nativeText: () => string,
  options?: Parameters<typeof readRichCopyRange>[2]
): RichCopyContent | null {
  try {
    const blocks = onlyNativeWords(readRichCopyRange(range, root, options), nativeText())
    const selected = blocks && selectedRichCopyDocument(blocks)
    const content = selected && printRichCopy(selected)
    return content && selected.inline ? withEdgeSpaces(content, range) : content
  } catch (error) {
    if (!(error instanceof RichCopyDeclined)) {
      console.warn('[native-chat] Copying without formatting:', error)
    }
    return null
  }
}

/** Both formats of what is selected under `root`, or null where the plain ways should answer. */
export function readRichChatSelection(
  selection: Selection | null,
  root: Element
): RichCopyContent | null {
  if (
    !RICH_CHAT_COPY.enabled ||
    !selection ||
    selection.isCollapsed ||
    selection.rangeCount !== 1 ||
    hasOwnCopy(selection.anchorNode) ||
    hasOwnCopy(selection.focusNode)
  ) {
    return null
  }
  const range = boundedRangeInRoot(selection.getRangeAt(0), root)
  return range ? readSelected(range, root, () => selection.toString()) : null
}

/** Both formats of everything inside a drawn quote, without the quote around it. */
export function readRichChatQuote(quote: HTMLElement): RichCopyContent | null {
  if (!RICH_CHAT_COPY.enabled) {
    return null
  }
  const range = quote.ownerDocument.createRange()
  range.selectNodeContents(quote)
  return readSelected(range, quote, () => quote.innerText, { supported: true })
}

type CopyEvent = {
  defaultPrevented: boolean
  target?: EventTarget | null
  clipboardData: Pick<DataTransfer, 'setData' | 'getData' | 'clearData'> | null
  preventDefault(): void
}

/** Puts both formats on the clipboard, or nothing at all where it does not take them as they are. */
function writeBothFormats(event: CopyEvent, selection: Selection | null, root: Element): boolean {
  const { clipboardData } = event
  const content =
    clipboardData && !hasOwnCopy(event.target) ? readRichChatSelection(selection, root) : null
  if (!clipboardData || !content) {
    return false
  }
  const holds = (type: string, value: string): boolean =>
    clipboardData.getData(type).replaceAll('\r\n', '\n') === value.replaceAll('\r\n', '\n')
  clipboardData.setData('text/plain', content.text)
  clipboardData.setData('text/html', content.html)
  if (holds('text/plain', content.text) && holds('text/html', content.html)) {
    return true
  }
  clipboardData.clearData('text/plain')
  clipboardData.clearData('text/html')
  return false
}

/**
 * Answers a copy with both formats; false leaves it untouched, for the ways that were there before.
 * One that takes in a secret is never left to them: where it cannot have both formats it gets the
 * words without the secret, or nothing. That holds with rich copies switched off too.
 */
export function copyRichChatSelection(event: CopyEvent, root: Element): boolean {
  if (event.defaultPrevented) {
    return false
  }
  const page = root.ownerDocument
  const selection = page.getSelection()
  const secret = selection !== null && selectionHoldsSecret(selection, page)
  if (secret) {
    // Before anything else, so whatever fails below cannot hand the secret to the browser.
    event.preventDefault()
  }
  if (writeBothFormats(event, selection, root)) {
    event.preventDefault()
    return true
  }
  if (!secret) {
    return false
  }
  event.clipboardData?.setData(
    'text/plain',
    plainClipboardText(selectionTextWithoutSecrets(selection, page))
  )
  event.clipboardData?.setData('text/html', '')
  return true
}
