/** A table's second line, as far as it has been written: only pipes, dashes, colons and spaces. */
const DELIMITER_ROW = /^\s*[|\s:-]*$/
const FENCED_OR_INDENTED = /^(?: {4}|\t|\s*(?:```|~~~))/

/** A block still being written, without a table's first lines until its header row and the line
 *  under it are both there; before that they are only text with pipes in it. */
export function withoutPendingTableHead(block: string): string {
  if (!block.includes('|') || FENCED_OR_INDENTED.test(block)) {
    return block
  }
  const lines = block.split('\n')
  const head = lines.findIndex((line) => line.trimStart().startsWith('|'))
  if (head === -1) {
    return block
  }
  const [, delimiter, ...rows] = lines.slice(head)
  const pending = delimiter === undefined || (rows.length === 0 && DELIMITER_ROW.test(delimiter))
  return pending ? lines.slice(0, head).join('\n') : block
}
