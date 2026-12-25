import { KP_UI_LIMITS } from '../kp-ui-limits'
import { isKpUiList, isKpUiRecord, type KpUiValue } from '../expression/kp-ui-expression'
import type { KpUiScope } from '../expression/kp-ui-scope'
import {
  printKpUiTextPart,
  printKpUiValue,
  type KpUiValueWords
} from '../expression/kp-ui-text-parts'
import {
  isKpUiCellElement,
  type KpUiCell,
  type KpUiCellAlign,
  type KpUiElementNode
} from './kp-ui-document'
import { readKpUiProp, readKpUiText } from './kp-ui-props'

type Column = { readonly title: KpUiCell; readonly align: KpUiCellAlign }
export type KpUiTableRows = {
  readonly columns: readonly Column[]
  /** Whether `columns` carry titles to show. */
  readonly titled: boolean
  readonly rows: readonly (readonly KpUiCell[])[]
}

/** A cell's words, with a Badge's own words among them; a Meter has none. */
export function printKpUiCell(cell: KpUiCell, scope: KpUiScope, words?: KpUiValueWords): string {
  if (typeof cell === 'string') {
    return cell
  }
  return cell
    .map((part) =>
      isKpUiCellElement(part)
        ? (part.s ?? []).map((inner) => printKpUiTextPart(inner, scope, words)).join('')
        : printKpUiTextPart(part, scope, words)
    )
    .join('')
}

function dataRows(data: readonly KpUiValue[], titles: string[], words?: KpUiValueWords) {
  const first = data.find(isKpUiRecord)
  const keys = first ? Object.keys(first) : []
  const rows = data
    .slice(0, KP_UI_LIMITS.tableRows)
    .map((row) => (isKpUiRecord(row) ? keys.map((key) => row[key] ?? null) : row))
    .filter(isKpUiList)
  const names = titles.length > 0 ? titles : keys
  const width = Math.max(names.length, ...rows.map((row) => row.length))
  return {
    titled: names.length > 0,
    columns: Array.from({ length: width }, (_, index): Column => {
      const numeric = rows.length > 0 && rows.every((row) => typeof row[index] === 'number')
      return { title: names[index] ?? '', align: numeric ? 'right' : 'left' }
    }),
    rows: rows.map((row) => row.map((value) => printKpUiValue(value, words)))
  }
}

/** What a Table or Chart shows: its `data` when it has some, or else the Markdown table inside it. */
export function readKpUiRows(
  node: KpUiElementNode,
  scope: KpUiScope,
  words?: KpUiValueWords
): KpUiTableRows {
  const data = readKpUiProp(node, 'data', scope)
  if (isKpUiList(data)) {
    const titles = (readKpUiText(node, 'columns', scope) ?? '')
      .split(',')
      .map((title) => title.trim())
      .filter(Boolean)
    return dataRows(data, titles, words)
  }
  const { head = [], align = [], rows = [] } = node.g ?? {}
  return {
    titled: head.length > 0,
    columns: head.map((title, index) => ({ title, align: align[index] ?? 'left' })),
    rows
  }
}

export type KpUiPoint = { readonly label: string; readonly value: number }

function readNumber(text: string): number | null {
  const [, digits, unit] = /^[^\d.-]{0,3}(-?[\d,]*\.?\d+)\s*([KMB%]?)/i.exec(text.trim()) ?? []
  const value = digits === undefined ? Number.NaN : Number(digits.replaceAll(',', ''))
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(unit ?? '').toUpperCase()] ?? 1
  return Number.isFinite(value) ? value * scale : null
}

export function readKpUiSeries(node: KpUiElementNode, scope: KpUiScope): KpUiPoint[] {
  const data = readKpUiProp(node, 'data', scope)
  const { columns, rows } = readKpUiRows(node, scope)
  const titles = columns.map(({ title }) => printKpUiCell(title, scope).toLowerCase())
  const columnNamed = (prop: string, fallback: number): number => {
    const index = titles.indexOf((readKpUiText(node, prop, scope) ?? '\0').toLowerCase())
    return index === -1 ? fallback : index
  }
  const labelAt = columnNamed('x', 0)
  const valueAt = columnNamed('y', labelAt === 1 ? 0 : 1)
  return rows.flatMap((row, index) => {
    const label = printKpUiCell(row[labelAt] ?? '', scope)
    // Values given as data are read as they are, not through the text they print as.
    const source = isKpUiList(data) ? data[index] : undefined
    const direct =
      source === undefined || source === null
        ? null
        : isKpUiList(source)
          ? source[valueAt]
          : isKpUiRecord(source)
            ? Object.values(source)[valueAt]
            : null
    const value =
      typeof direct === 'number' ? direct : readNumber(printKpUiCell(row[valueAt] ?? '', scope))
    return value === null ? [] : [{ label, value }]
  })
}

/** Whether `label` is the one a `highlight` prop names. */
export function isKpUiHighlighted(label: string, highlight: string | null): boolean {
  return highlight !== null && label.toLowerCase() === highlight.toLowerCase()
}

/**
 * A series is often keyed by the values its cells hold, such as `team`. A plain lowercase word is
 * shown as a name, `Team`. Anything else, such as `macOS`, `npm` or `v4.2`, is shown as written.
 */
export function kpUiChartLabel(label: string): string {
  return /^\p{Ll}{4,}(?: \p{Ll}+)*$/u.test(label)
    ? label.charAt(0).toUpperCase() + label.slice(1)
    : label
}
