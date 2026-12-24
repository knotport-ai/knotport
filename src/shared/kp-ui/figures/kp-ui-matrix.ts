import type { KpUiElementNode } from '../document/kp-ui-document'
import { readKpUiProp } from '../document/kp-ui-props'
import { isKpUiLiteral, isKpUiRecord, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { readId, readList, readStatus, readWords, type KpUiStatus } from './kp-ui-record-reading'

export type KpUiMatrixCell = { readonly status: KpUiStatus | null; readonly text: string }
export type KpUiMatrixData = {
  readonly cols: readonly {
    readonly id: string
    readonly label: string
    readonly sub: string | null
  }[]
  readonly rows: readonly { readonly label: string; readonly cells: readonly KpUiMatrixCell[] }[]
}

function readCell(value: KpUiValue | undefined): KpUiMatrixCell {
  const content =
    value !== undefined && value !== null && isKpUiRecord(value)
      ? (value.status ?? value.value ?? value.label)
      : value
  const text =
    content === undefined || content === null || !isKpUiLiteral(content) ? '' : String(content)
  return { status: readStatus(text), text }
}

export function readKpUiMatrix(node: KpUiElementNode, scope: KpUiScope): KpUiMatrixData {
  const cols = readList(readKpUiProp(node, 'cols', scope))
    .slice(0, 8)
    .map((col, index) => {
      if (!isKpUiRecord(col)) {
        return { id: String(col), label: String(col), sub: null }
      }
      const id = readId(col, index)
      return {
        id,
        label: readWords(col, 'label', 'title', 'name') ?? id,
        sub: readWords(col, 'sub', 'hint')
      }
    })
  const rows = readList(readKpUiProp(node, 'rows', scope))
    .filter(isKpUiRecord)
    .slice(0, 40)
    .map((row) => {
      const cells = row.cells ?? null
      const byColumn = isKpUiRecord(cells) ? cells : null
      const listed = readList(cells)
      return {
        label: readWords(row, 'label', 'title', 'name') ?? '',
        cells: cols.map((col, index) => readCell(byColumn ? byColumn[col.id] : listed[index]))
      }
    })
  return { cols, rows }
}
