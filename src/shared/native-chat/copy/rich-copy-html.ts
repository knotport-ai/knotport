// The `text/html` of a chat copy, built tag by tag from a closed list: no page markup, class, style,
// id or data attribute can reach it, so a dark theme never lands in someone's mail.
import type {
  RichCopyBlock,
  RichCopyDirection,
  RichCopyDocument,
  RichCopyListItem,
  RichCopyMark,
  RichCopyRun,
  RichCopyTableCell,
  RichCopyTableRow
} from './rich-copy-document'

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;'
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (character) => ESCAPES[character])
}

type Direction = RichCopyDirection | undefined

/** Written only where it changes: a mail that reads left to right needs no `dir` at all. */
function dirAttribute(dir: Direction, around: Direction): string {
  return dir && dir !== (around ?? 'ltr') ? ` dir="${dir}"` : ''
}

function openMark(mark: RichCopyMark): string {
  if (mark.tag === 'a') {
    return `<a href="${escapeHtml(mark.href)}">`
  }
  return mark.tag === 'span' ? `<span dir="${mark.dir}">` : `<${mark.tag}>`
}

function printRun(run: RichCopyRun): string {
  if (run.type === 'break') {
    return '<br>'
  }
  if (run.type === 'text') {
    return escapeHtml(run.text)
  }
  const alt = escapeHtml(run.alt)
  return run.src === null ? alt : `<img src="${escapeHtml(run.src)}" alt="${alt}">`
}

/** Runs that share a mark share its tag, so a bold phrase over two text nodes is one `<strong>`. */
function printRuns(runs: readonly RichCopyRun[]): string {
  let html = ''
  let open: readonly RichCopyMark[] = []
  let afterGap = false
  const closeTo = (depth: number): void => {
    for (let index = open.length - 1; index >= depth; index -= 1) {
      html += `</${open[index].tag}>`
    }
  }
  for (const run of runs) {
    // A picture that can neither travel nor be named: the space on one side of it is enough.
    if (run.type === 'image' && run.src === null && run.alt === '') {
      afterGap = true
      continue
    }
    let shared = 0
    while (shared < open.length && open[shared] === run.marks[shared]) {
      shared += 1
    }
    closeTo(shared)
    html += run.marks.slice(shared).map(openMark).join('')
    open = run.marks
    const printed = printRun(run)
    html += afterGap && /(?:^| )$/.test(html) ? printed.replace(/^ /, '') : printed
    afterGap = false
  }
  if (afterGap) {
    html = html.replace(/ $/, '')
  }
  closeTo(0)
  return html
}

/** A lone paragraph in an item or a cell is written bare, as authors and mail editors write it. */
function printContents(blocks: readonly RichCopyBlock[], dir: Direction): string {
  const [first, ...rest] = blocks
  if (first?.type === 'paragraph' && rest.every((block) => block.type === 'list')) {
    const attribute = dirAttribute(first.dir, dir)
    const words = printRuns(first.runs)
    return (
      (attribute && words ? `<span${attribute}>${words}</span>` : words) + printBlocks(rest, dir)
    )
  }
  return printBlocks(blocks, dir)
}

/** Numbers that do not follow on start a list of their own; `li[value]` is lost in many editors. */
function consecutiveItems(items: readonly RichCopyListItem[]): RichCopyListItem[][] {
  const groups: RichCopyListItem[][] = []
  let next: number | null = null
  for (const item of items) {
    const group = groups.at(-1)
    if (group && item.number === next) {
      group.push(item)
    } else {
      groups.push([item])
    }
    next = item.number === null ? null : item.number + 1
  }
  return groups
}

function printCell(cell: RichCopyTableCell, around: Direction): string {
  const tag = cell.header ? 'th' : 'td'
  const spans =
    (cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : '') +
    (cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : '')
  const align = cell.align ? ` align="${cell.align}"` : ''
  const dir = dirAttribute(cell.dir, around)
  return `<${tag}${spans}${align}${dir}>${printContents(cell.blocks, cell.dir ?? around)}</${tag}>`
}

function printRows(rows: readonly RichCopyTableRow[], dir: Direction): string {
  const print = (row: RichCopyTableRow): string =>
    `<tr>${row.cells.map((cell) => printCell(cell, dir)).join('')}</tr>`
  const head = rows.filter((row) => row.head)
  const body = rows.filter((row) => !row.head)
  return (
    (head.length > 0 ? `<thead>${head.map(print).join('')}</thead>` : '') +
    (body.length > 0 ? `<tbody>${body.map(print).join('')}</tbody>` : '')
  )
}

function printBlock(block: RichCopyBlock, around: Direction): string {
  switch (block.type) {
    case 'paragraph':
    case 'heading': {
      const tag = block.type === 'heading' ? `h${block.level}` : 'p'
      const words = printRuns(block.runs)
      return words && `<${tag}${dirAttribute(block.dir, around)}>${words}</${tag}>`
    }
    case 'code':
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`
    case 'rule':
      return '<hr>'
    case 'quote':
      return `<blockquote${dirAttribute(block.dir, around)}>${printBlocks(
        block.blocks,
        block.dir ?? around
      )}</blockquote>`
    case 'table':
      // Editors that take no CSS still draw these two as a grid.
      return `<table border="1" cellpadding="4"${dirAttribute(block.dir, around)}>${printRows(
        block.rows,
        block.dir ?? around
      )}</table>`
    case 'list': {
      const dir = dirAttribute(block.dir, around)
      const inner = block.dir ?? around
      return consecutiveItems(block.items)
        .map((items) => {
          const body = items.map((item) => `<li>${printContents(item.blocks, inner)}</li>`).join('')
          return block.ordered
            ? `<ol start="${items[0].number ?? 1}"${dir}>${body}</ol>`
            : `<ul${dir}>${body}</ul>`
        })
        .join('')
    }
  }
}

function printBlocks(blocks: readonly RichCopyBlock[], around: Direction): string {
  return blocks.map((block) => printBlock(block, around)).join('')
}

export function printRichCopyHtml(document: RichCopyDocument): string {
  const [only] = document.blocks
  if (document.inline && only) {
    if (only.type === 'code') {
      return `<code>${escapeHtml(only.text)}</code>`
    }
    if (only.type === 'paragraph' || only.type === 'heading') {
      return printRuns(only.runs)
    }
  }
  return printBlocks(document.blocks, undefined)
}
