// The state one read of the page carries, and the walk over what a range selects.
import {
  createStyleCaches,
  firstDirectSummary,
  isClosedDetails,
  type StyleCaches
} from '../input/quotes/selection-dom-visibility'
import { findFirstEdge } from '../input/quotes/selection-edge-walker'
import { boundaryChild } from '../../markdown/markdown-math-overlap'
import type { RichCopyDirection, RichCopyMark } from './rich-copy-document'

/**
 * Past these the browser's own copy answers: a reader must never wait for the clipboard. A long
 * reply with a colored code block of 2,000 lines holds 26,000 nodes, read in about 15 ms.
 */
export const RICH_COPY_MAX_NODES = 60_000
export const RICH_COPY_MAX_CHARACTERS = 1_000_000

export type RichCopyDomRead = {
  range: Range
  caches: StyleCaches
  nodesLeft: number
  charactersLeft: number
}

/** What the elements around a node give it. */
export type RichCopyDomContext = {
  marks: readonly RichCopyMark[]
  dir: RichCopyDirection | undefined
  /** Inside chat Markdown or a kp-ui block, the only places this reader knows. */
  supported: boolean
  /** Inside a kp-ui block, whose paragraphs are lines without space of their own. */
  lines: boolean
  /** Inside a table cell, which is one line of words. */
  cell: boolean
}

/** Thrown to leave the copy to the browser. */
export class RichCopyDeclined extends Error {}

export function createRichCopyDomRead(
  range: Range,
  limits: { nodes: number; characters: number }
): RichCopyDomRead {
  return {
    range,
    caches: createStyleCaches(),
    nodesLeft: limits.nodes,
    charactersLeft: limits.characters
  }
}

export function spendRichCopyNode(read: RichCopyDomRead): void {
  read.nodesLeft -= 1
  if (read.nodesLeft < 0) {
    throw new RichCopyDeclined('The selection holds too many nodes')
  }
}

export function selectedTextOf(read: RichCopyDomRead, node: Text): string {
  const { range } = read
  const start = node === range.startContainer ? range.startOffset : 0
  const end = node === range.endContainer ? range.endOffset : node.length
  read.charactersLeft -= end - start
  if (read.charactersLeft < 0) {
    throw new RichCopyDeclined('The selection holds too much text')
  }
  return node.data.slice(start, end)
}

/** The selected children, and whether each is selected whole. Only the ends need range checks. */
export function* selectedChildren(
  read: RichCopyDomRead,
  parent: Element,
  contained: boolean
): Generator<{ child: Node; contained: boolean }> {
  const { range, caches } = read
  if (isClosedDetails(parent)) {
    const summary = firstDirectSummary(parent, caches)
    if (summary && (contained || range.intersectsNode(summary))) {
      yield { child: summary, contained }
    }
    return
  }
  const start = contained
    ? undefined
    : boundaryChild(parent, range.startContainer, range.startOffset)
  const end = contained ? undefined : boundaryChild(parent, range.endContainer, range.endOffset)
  const stop = end && !end.partial ? end.child : null
  for (let child = start ? start.child : parent.firstChild; child && child !== stop;) {
    const isStart = start?.partial === true && child === start.child
    const isEnd = end?.partial === true && child === end.child
    yield { child, contained: !isStart && !isEnd }
    child = isEnd ? null : child.nextSibling
  }
}

/** Whether the selection takes in the first words of `element`, so its number belongs to it. */
export function startsSelected(read: RichCopyDomRead, element: Element): boolean {
  const { range, caches } = read
  if (!element.contains(range.startContainer)) {
    return true
  }
  const before = element.ownerDocument.createRange()
  before.setStart(element, 0)
  before.setEnd(range.startContainer, range.startOffset)
  return before.collapsed || findFirstEdge(before, caches, false, false) === null
}
