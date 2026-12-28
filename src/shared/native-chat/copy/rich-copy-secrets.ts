// A card can show a secret, and no copy of a chat may hold it. The browser's own copy knows nothing
// of that, so a selection that takes a secret in is never left to it: this is what it gives instead.
import { serializeVisibleRangeText } from '../../markdown/markdown-math-selection'

const SECRET_SELECTOR = '[data-native-chat-secret]'

/**
 * What a copy would take, as ranges of the page itself. A selection that starts or ends in the tree
 * of its own a diff card draws in shows on the page as a caret, although the browser copies it all.
 */
function copiedRanges(selection: Selection, page: Document): Range[] {
  const ranges =
    typeof selection.getComposedRanges === 'function'
      ? selection.getComposedRanges().map((composed) => {
          const range = page.createRange()
          range.setStart(composed.startContainer, composed.startOffset)
          range.setEnd(composed.endContainer, composed.endOffset)
          return range
        })
      : Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index))
  return ranges.filter((range) => !range.collapsed)
}

function commonElement(range: Range): Element | null {
  const common = range.commonAncestorContainer
  return common instanceof Element ? common : common.parentElement
}

function liesInSecret(range: Range): boolean {
  return commonElement(range)?.closest(SECRET_SELECTOR) != null
}

/** True where any part of a secret is selected, wherever on the page and however little of it. */
export function selectionHoldsSecret(selection: Selection, page: Document): boolean {
  return copiedRanges(selection, page).some(
    (range) =>
      liesInSecret(range) ||
      [...(commonElement(range) ?? page).querySelectorAll(SECRET_SELECTOR)].some((secret) =>
        range.intersectsNode(secret)
      )
  )
}

/** The words of a selection with every secret left out: none at all for one made inside a secret. */
export function selectionTextWithoutSecrets(selection: Selection, page: Document): string {
  return copiedRanges(selection, page)
    .map((range) =>
      liesInSecret(range) ? '' : serializeVisibleRangeText(range, page.documentElement)
    )
    .join('\n')
}
