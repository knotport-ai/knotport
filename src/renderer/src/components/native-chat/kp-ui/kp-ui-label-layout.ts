import { KP_UI_TEXT_ANCHORS } from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiRepeats } from '../../../../../shared/kp-ui/document/kp-ui-each'
import { kpUiPlainText } from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import {
  isKpUiHidden,
  readKpUiChoice,
  readKpUiFinite,
  readKpUiProp
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import type { KpUiValueWords } from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import {
  placeKpUiLabels,
  type KpUiLabelBox
} from '../../../../../shared/kp-ui/figures/kp-ui-canvas-labels'
import { KP_UI_CANVAS_WIDTH, kpUiTextWidth, type KpUiCanvasSpace } from './kp-ui-canvas-space'

const LABEL_SIZES = { sm: 11, md: 12.5, lg: 15 }
const EDGE = 8
/** A dot up to this size is a point the drawing makes, which a label may stand by but not on. */
const DOT = 10

export type KpUiPlacedLabel = {
  readonly text: string
  readonly size: number
  readonly anchor: (typeof KP_UI_TEXT_ANCHORS)[number]
  readonly x: number
  readonly baseline: number
}

type Label = Omit<KpUiPlacedLabel, 'baseline'> & {
  readonly key: string
  readonly box: KpUiLabelBox
}

/** Where every label of a drawing goes: inside its edges, and clear of handles and each other. */
export function layOutKpUiLabels(
  canvas: KpUiElementNode,
  space: KpUiCanvasSpace,
  scope: KpUiScope,
  words: KpUiValueWords
): ReadonlyMap<string, KpUiPlacedLabel> {
  const labels: Label[] = []
  const obstacles: KpUiLabelBox[] = []

  const readLabel = (node: KpUiElementNode, from: KpUiScope, key: string): void => {
    const x = readKpUiFinite(node, 'x', from)
    const y = readKpUiFinite(node, 'y', from)
    const text = kpUiPlainText(node, from, words)
    if (x === null || y === null || text === '') {
      return
    }
    const size = LABEL_SIZES[readKpUiChoice(node, 'size', ['md', 'sm', 'lg'], from)]
    const anchor = readKpUiChoice(node, 'anchor', KP_UI_TEXT_ANCHORS, from)
    const w = kpUiTextWidth(text, size)
    const before = anchor === 'start' ? 0 : anchor === 'middle' ? w / 2 : w
    const left = Math.max(EDGE, Math.min(KP_UI_CANVAS_WIDTH - EDGE - w, space.x(x) - before))
    const h = size * 1.25
    const top = Math.max(EDGE / 2, Math.min(space.height - EDGE / 2 - h, space.y(y) - h / 2))
    labels.push({ key, text, size, anchor, x: left + before, box: { x: left, y: top, w, h } })
  }

  const readObstacle = (node: KpUiElementNode, from: KpUiScope): void => {
    const x = readKpUiFinite(node, 'x', from)
    const y = readKpUiFinite(node, 'y', from)
    const r = node.t === 'Handle' ? DOT : (readKpUiFinite(node, 'r', from) ?? 0)
    if (x !== null && y !== null && r > 2 && r <= DOT) {
      obstacles.push({ x: space.x(x) - r, y: space.y(y) - r, w: r * 2, h: r * 2 })
    }
  }

  const walk = (parent: KpUiElementNode, from: KpUiScope, path: string): void => {
    for (const node of kpUiChildren(parent).filter(isKpUiElement)) {
      if (isKpUiHidden(node, from)) {
        continue
      }
      if (node.t === 'Text') {
        readLabel(node, from, `${node.id}${path}`)
      } else if (node.t === 'Handle' || node.t === 'Circle') {
        readObstacle(node, from)
      } else if (node.t === 'Each') {
        readKpUiRepeats(node, from).forEach((repeat) =>
          walk(node, repeat.scope, `${path}/${repeat.key}`)
        )
      } else if (node.t !== 'If' || readKpUiProp(node, 'test', from)) {
        walk(node, from, path)
      }
    }
  }
  walk(canvas, scope, '')

  const shifts = placeKpUiLabels(
    labels.map(({ box }) => box),
    obstacles,
    space.height
  )
  return new Map(
    labels.map(({ key, box, ...label }, index) => [
      key,
      { ...label, baseline: box.y + (shifts[index] ?? 0) + label.size }
    ])
  )
}
