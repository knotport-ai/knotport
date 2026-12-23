import type { Nodes, Root, Table, TableCell } from 'mdast'

const NUMERIC_CELL =
  /^\(?\s*[~≈<>≤≥]?\s*[-+−±]?\s*[$€£¥₩]?\s*\d[\d.,\s\u00a0\u202f]*\s*(?:[%‰×]|[a-zA-Zµ°Ω]{1,4}(?:\/[a-zA-Z]{1,4})?)?\s*\)?$/u
/** Stand-ins for a missing number; they neither make nor break a numeric column. */
const EMPTY_CELL = /^(?:[-–—]|n\/a)?$/i

function cellText(node: TableCell | TableCell['children'][number]): string {
  if ('value' in node) {
    return node.value
  }
  return 'children' in node ? node.children.map(cellText).join('') : ''
}

function isNumericColumn(table: Table, column: number): boolean {
  let numbers = 0
  for (const row of table.children.slice(1)) {
    const cell = row.children[column]
    const text = cell ? cellText(cell).trim() : ''
    if (EMPTY_CELL.test(text)) {
      continue
    }
    if (!NUMERIC_CELL.test(text)) {
      return false
    }
    numbers += 1
  }
  return numbers > 0
}

/** Right-aligns columns that hold only numbers. An alignment the author wrote always wins. */
export function remarkNumericTableColumns() {
  return (tree: Root): void => {
    const visit = (node: Nodes): void => {
      if (node.type === 'table') {
        const columns = node.children[0]?.children.length ?? 0
        node.align = Array.from(
          { length: columns },
          (_, column) => node.align?.[column] ?? (isNumericColumn(node, column) ? 'right' : null)
        )
        return
      }
      if ('children' in node) {
        for (const child of node.children) {
          visit(child)
        }
      }
    }
    visit(tree)
  }
}
