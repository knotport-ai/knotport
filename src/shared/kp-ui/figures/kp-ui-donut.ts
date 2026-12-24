import type { KpUiElementNode } from '../document/kp-ui-document'
import type { KpUiPaint } from '../document/kp-ui-drawing-catalog'
import { readKpUiProp } from '../document/kp-ui-props'
import type { KpUiScope } from '../expression/kp-ui-scope'
import { readFinite, readId, readPaint, readRecords, readWords } from './kp-ui-record-reading'

export type KpUiDonutPart = {
  readonly id: string
  readonly label: string
  readonly value: number
  /** From 0 to 1. */
  readonly share: number
  readonly tone: KpUiPaint | null
}

export function readKpUiDonut(node: KpUiElementNode, scope: KpUiScope): KpUiDonutPart[] {
  const parts = readRecords(readKpUiProp(node, 'parts', scope))
    .slice(0, 12)
    .map((part, index) => {
      const id = readId(part, index)
      return {
        id: readWords(part, 'id') ?? id,
        label: readWords(part, 'label', 'name', 'title') ?? id,
        value: Math.max(0, readFinite(part.value) ?? 0),
        tone: readPaint(part.tone)
      }
    })
  const total = parts.reduce((sum, { value }) => sum + value, 0)
  return parts.map((part) => ({ ...part, share: total > 0 ? part.value / total : 0 }))
}
