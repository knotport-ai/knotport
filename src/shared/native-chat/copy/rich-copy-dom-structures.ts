// Lists and tables of a selected range: which items keep their number, and which cells were taken.
import { cachedStyle, isExcludedFromRichCopy } from './rich-copy-dom-exclusions'
import type { RichCopyChildReader } from './rich-copy-dom-reader'
import type {
  RichCopyDirection,
  RichCopyListItem,
  RichCopyTableCell,
  RichCopyTableRow
} from './rich-copy-document'
import {
  selectedChildren,
  spendRichCopyNode,
  startsSelected,
  type RichCopyDomContext,
  type RichCopyDomRead
} from './rich-copy-dom-walk'
import {
  createRichCopyFlow,
  endRichCopyParagraph,
  pushRichCopyBlock,
  type RichCopyFlow
} from './rich-copy-flow'

/** The number each item shows, counted over the whole list whatever part of it is selected. */
function shownNumbers(list: Element): Map<Node, number> {
  const numbers = new Map<Node, number>()
  let next = Number.parseInt(list.getAttribute('start') ?? '', 10)
  next = Number.isNaN(next) ? 1 : next
  for (let item = list.firstElementChild; item; item = item.nextElementSibling) {
    if (item.tagName === 'LI') {
      const typed = Number.parseInt(item.getAttribute('value') ?? '', 10)
      next = Number.isNaN(typed) ? next : typed
      numbers.set(item, next)
      next += 1
    }
  }
  return numbers
}

export function readRichCopyList(
  read: RichCopyDomRead,
  list: Element,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext,
  readChildren: RichCopyChildReader
): void {
  const ordered = list.tagName === 'OL'
  const numbers = ordered ? shownNumbers(list) : null
  const items: RichCopyListItem[] = []
  for (const { child, contained: whole } of selectedChildren(read, list, contained)) {
    spendRichCopyNode(read)
    if (!(child instanceof Element) || isExcludedFromRichCopy(child, read.caches)) {
      continue
    }
    const contents = createRichCopyFlow()
    readChildren(read, child, whole, contents, context)
    endRichCopyParagraph(contents, { dir: context.dir, line: true })
    if (contents.blocks.length === 0 && !whole) {
      continue
    }
    if (child.tagName === 'LI' && (whole || startsSelected(read, child))) {
      items.push({ number: numbers?.get(child) ?? null, blocks: contents.blocks })
    } else {
      // Its number was not selected, so what was reads as a paragraph before the list.
      contents.blocks.forEach((block) => pushRichCopyBlock(flow, block))
    }
  }
  if (items.length > 0) {
    pushRichCopyBlock(flow, { type: 'list', ordered, items, dir: context.dir })
  }
}

function cellAlign(
  read: RichCopyDomRead,
  cell: Element,
  dir: RichCopyDirection | undefined
): RichCopyTableCell['align'] {
  const align = cachedStyle(cell, read.caches)?.textAlign ?? ''
  if (align === 'center') {
    return cell.tagName === 'TD' || cell.hasAttribute('style') ? 'center' : null
  }
  return align === 'right' || (align === 'end' && dir !== 'rtl') ? 'right' : null
}

function directionOf(element: Element): RichCopyDirection | undefined {
  const dir = element.getAttribute('dir')
  return dir === 'ltr' || dir === 'rtl' ? dir : undefined
}

function readRow(
  read: RichCopyDomRead,
  row: Element,
  contained: boolean,
  context: RichCopyDomContext,
  readChildren: RichCopyChildReader
): RichCopyTableCell[] {
  const cells: RichCopyTableCell[] = []
  for (const { child, contained: whole } of selectedChildren(read, row, contained)) {
    spendRichCopyNode(read)
    if (!(child instanceof HTMLTableCellElement) || isExcludedFromRichCopy(child, read.caches)) {
      continue
    }
    const dir = directionOf(child) ?? context.dir
    const contents = createRichCopyFlow()
    readChildren(read, child, whole, contents, { ...context, dir, cell: true })
    endRichCopyParagraph(contents, { dir, line: true })
    cells.push({
      header: child.tagName === 'TH',
      blocks: contents.blocks,
      colSpan: child.colSpan || 1,
      rowSpan: child.rowSpan || 1,
      align: cellAlign(read, child, dir),
      dir
    })
  }
  return cells
}

export function readRichCopyTable(
  read: RichCopyDomRead,
  table: Element,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext,
  readChildren: RichCopyChildReader
): void {
  const rows: RichCopyTableRow[] = []
  const readRows = (parent: Element, wholeParent: boolean, head: boolean): void => {
    for (const { child, contained: whole } of selectedChildren(read, parent, wholeParent)) {
      spendRichCopyNode(read)
      if (!(child instanceof Element) || isExcludedFromRichCopy(child, read.caches)) {
        continue
      }
      if (/^T(?:HEAD|BODY|FOOT)$/.test(child.tagName)) {
        readRows(child, whole, child.tagName === 'THEAD')
      } else if (child.tagName === 'TR') {
        const cells = readRow(read, child, whole, context, readChildren)
        // A drag that ends at a row's edge takes nothing from it.
        if (cells.length > 0 && (whole || cells.some((cell) => cell.blocks.length > 0))) {
          rows.push({ head, cells })
        }
      } else if (child.tagName === 'CAPTION') {
        readChildren(read, child, whole, flow, context)
        endRichCopyParagraph(flow, { dir: context.dir })
      }
    }
  }
  readRows(table, contained, false)
  if (rows.length > 0) {
    pushRichCopyBlock(flow, { type: 'table', rows, dir: context.dir })
  }
}
