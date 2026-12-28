// The `text/plain` of a chat copy: what a reader would type for the same words. Numbers and blank
// lines come from the document's structure, never from how far apart things are drawn.
import type { RichCopyBlock, RichCopyDocument, RichCopyRun } from './rich-copy-document'

function printRuns(runs: readonly RichCopyRun[]): string {
  let text = ''
  let afterPicture = false
  for (const run of runs) {
    if (run.type === 'image') {
      afterPicture = true
      continue
    }
    const words = run.type === 'text' ? run.text : '\n'
    // Only the other format shows a picture; here the space on one side of it is enough.
    text += afterPicture && /(?:^|\s)$/.test(text) ? words.replace(/^ /, '') : words
    afterPicture = false
  }
  return text.replace(/ +(?=\n|$)/g, '')
}

function indentAfterFirstLine(text: string, width: number): string {
  return text.replace(/\n(?=[^\n])/g, `\n${' '.repeat(width)}`)
}

function printItem(prefix: string, blocks: readonly RichCopyBlock[]): string {
  return prefix + indentAfterFirstLine(printBlocks(blocks, true), prefix.length)
}

function printBlock(block: RichCopyBlock): string {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
      return printRuns(block.runs)
    case 'code':
      return block.text
    case 'rule':
      return ''
    case 'quote':
      return printBlocks(block.blocks)
    case 'list':
      return block.items
        .map((item) => printItem(item.number === null ? '- ' : `${item.number}. `, item.blocks))
        .join('\n')
    case 'table':
      return block.rows
        .map((row) =>
          // A line break inside a cell would start a new row wherever this is pasted.
          row.cells.map((cell) => printBlocks(cell.blocks).replace(/\s*\n\s*/g, ' ')).join('\t')
        )
        .join('\n')
  }
}

/** One blank line between blocks; one line break before a drawn line, or a list under its item. */
function printBlocks(blocks: readonly RichCopyBlock[], inItem = false): string {
  let text = ''
  for (const block of blocks) {
    const printed = printBlock(block)
    // A rule, or a paragraph with nothing in it but a picture.
    if (printed === '') {
      continue
    }
    if (text) {
      const tight = (block.type === 'paragraph' && block.tight) || (inItem && block.type === 'list')
      text = text.replace(/\n+$/, '') + (tight ? '\n' : '\n\n')
    }
    text += printed
  }
  return text
}

/** Words as other programs take them: ordinary spaces, and the line ends this computer uses. */
export function plainClipboardText(text: string): string {
  const windows = typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')
  const words = text.replaceAll('\u00a0', ' ')
  return windows ? words.replace(/\r?\n/g, '\r\n') : words
}

export function printRichCopyText(document: RichCopyDocument): string {
  return plainClipboardText(printBlocks(document.blocks))
}
