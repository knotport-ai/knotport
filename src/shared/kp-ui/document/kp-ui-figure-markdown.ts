// What a figure says without its picture, for clients that cannot draw it.
import { formatKpUiNumber } from '../expression/kp-ui-number-format'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { readKpUiDonut } from '../figures/kp-ui-donut'
import { readKpUiFlow } from '../figures/kp-ui-flow'
import { readKpUiMatrix } from '../figures/kp-ui-matrix'
import { readKpUiPlot } from '../figures/kp-ui-plot'
import { readKpUiTimeline } from '../figures/kp-ui-timeline'
import type { KpUiElementNode } from './kp-ui-document'
import { readKpUiText } from './kp-ui-props'

const STATUS_MARKS = { ok: '\u2713', bad: '\u2715', run: '\u2026', wait: '\u25cb', na: '\u2013' }

/** Values may not bring Markdown of their own. */
function plain(text: string | null): string {
  return (text ?? '')
    .replace(/[`[\]<>|*_~\\\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function plotLines(node: KpUiElementNode, scope: KpUiScope): string[] {
  const unit = readKpUiText(node, 'yunit', scope) ?? ''
  const print = (value: number | undefined): string =>
    value === undefined ? '\u2014' : `${formatKpUiNumber(value)}${unit}`
  return readKpUiPlot(node, scope).series.map(({ label, points }, index) => {
    const ends = `${print(points.at(0)?.[1])} \u2192 ${print(points.at(-1)?.[1])}`
    return `- ${plain(label) || index + 1}: ${ends}`
  })
}

function flowLines(node: KpUiElementNode, scope: KpUiScope): string[] {
  const { nodes, edges } = readKpUiFlow(node, scope)
  const title = (id: string): string => plain(nodes.find((one) => one.id === id)?.title ?? id)
  return edges.map(
    ({ from, to, label }) =>
      `- ${title(from)} \u2192 ${title(to)}${label ? ` (${plain(label)})` : ''}`
  )
}

function matrixLines(node: KpUiElementNode, scope: KpUiScope): string[] {
  const { cols, rows } = readKpUiMatrix(node, scope)
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
  return [
    line(['', ...cols.map(({ label }) => plain(label))]),
    line(['---', ...cols.map(() => '---')]),
    ...rows.map(({ label, cells }) =>
      line([
        plain(label),
        ...cells.map(({ status, text }) => (status ? STATUS_MARKS[status] : plain(text)))
      ])
    )
  ]
}

const FIGURE_LINES: Partial<
  Record<KpUiElementNode['t'], (node: KpUiElementNode, scope: KpUiScope) => string[]>
> = {
  Plot: plotLines,
  Donut: (node, scope) =>
    readKpUiDonut(node, scope).map(
      ({ label, share }) => `- ${plain(label)}: ${Math.round(share * 100)}%`
    ),
  Flow: flowLines,
  Matrix: matrixLines,
  Timeline: (node, scope) =>
    readKpUiTimeline(node, scope).tracks.map(
      ({ label, done, end }) => `- ${plain(label)}: ${Math.round(done * 100)}% \u2192 ${end}`
    )
}

/** One line for each thing a figure shows; null for a node that is not a figure. */
export function kpUiFigureToMarkdown(node: KpUiElementNode, scope: KpUiScope): string | null {
  const drawn = FIGURE_LINES[node.t]?.(node, scope)
  if (!drawn) {
    return null
  }
  const label = plain(readKpUiText(node, 'label', scope))
  return [label ? `**${label}**\n` : '', ...drawn].filter(Boolean).join('\n')
}
