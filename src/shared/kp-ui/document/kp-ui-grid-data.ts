import { KP_UI_LIMITS } from '../kp-ui-limits'
import { findKpUiBraceEnd, parseKpUiTextParts } from '../expression/kp-ui-text-parts'
import type { KpUiCell, KpUiCellAlign, KpUiGridData } from './kp-ui-document'

const DIVIDER = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/

/** Splits one table line at its pipes, except those inside `{expressions}` and escaped ones. */
function splitCells(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  for (let at = 0; at < line.length; at++) {
    const char = line[at]
    if (char === '\\' && line[at + 1] === '|') {
      cell += '|'
      at += 1
      continue
    }
    const end = char === '{' ? findKpUiBraceEnd(line, at) : 'literal'
    if (typeof end === 'number') {
      cell += line.slice(at, end + 1)
      at = end
    } else if (char === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += char
    }
  }
  // A line opens and closes with a pipe, so what lies outside them is not a cell.
  if (cell.trim()) {
    cells.push(cell.trim())
  }
  return line.startsWith('|') ? cells.slice(1) : cells
}

function toCell(source: string): KpUiCell {
  const parts = parseKpUiTextParts(source)
  return parts.every((part) => typeof part === 'string') ? parts.join('') : parts
}

function alignOf(divider: string): KpUiCellAlign {
  if (!divider.endsWith(':')) {
    return 'left'
  }
  return divider.startsWith(':') ? 'center' : 'right'
}

/**
 * The Markdown table in `source`, or null when there is none. A line still arriving is left out.
 * `readCell` reads the body's cells, which a Table lets hold a Badge or a Meter.
 */
export function parseKpUiGridData(
  source: string,
  open: boolean,
  readCell: (source: string) => KpUiCell = toCell
): KpUiGridData | null {
  const lines = source.split('\n')
  if (open) {
    lines.pop()
  }
  const [head, ...body] = lines.map((line) => line.trim()).filter((line) => line.startsWith('|'))
  if (head === undefined) {
    return null
  }
  const divided = body[0] !== undefined && DIVIDER.test(body[0])
  return {
    head: splitCells(head).map(toCell),
    align: divided ? splitCells(body[0]).map(alignOf) : [],
    rows: body
      .slice(divided ? 1 : 0)
      .slice(0, KP_UI_LIMITS.tableRows)
      .map((line) => splitCells(line).map(readCell))
  }
}
