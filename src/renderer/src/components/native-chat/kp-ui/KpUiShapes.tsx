import type { ComponentType } from 'react'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode,
  type KpUiElementType
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { isKpUiHidden } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiEach, KpUiIf } from './KpUiLogic'
import {
  KpUiArc,
  KpUiArrow,
  KpUiCanvasText,
  KpUiCircle,
  KpUiCurve,
  KpUiHandle,
  KpUiLine,
  KpUiRect
} from './KpUiShape'

const SHAPES: Partial<Record<KpUiElementType, ComponentType<{ node: KpUiElementNode }>>> = {
  Line: KpUiLine,
  Arrow: KpUiArrow,
  Circle: KpUiCircle,
  Rect: KpUiRect,
  Arc: KpUiArc,
  Curve: KpUiCurve,
  Text: KpUiCanvasText,
  Handle: KpUiHandle
}

function KpUiShape({ node }: { node: KpUiElementNode }): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  if (isKpUiHidden(node, scope)) {
    return null
  }
  const inside = <KpUiShapes node={node} />
  if (node.t === 'If') {
    return <KpUiIf node={node}>{inside}</KpUiIf>
  }
  if (node.t === 'Each') {
    return <KpUiEach node={node}>{inside}</KpUiEach>
  }
  const Shape = SHAPES[node.t]
  // Whatever only groups is seen through; nothing else can stand in a drawing.
  return Shape ? <Shape node={node} /> : node.t === '#group' || node.t === 'Stack' ? inside : null
}

/** The shapes a Canvas holds, through any conditions and lists they are in. */
export function KpUiShapes({ node }: { node: KpUiElementNode }): React.JSX.Element {
  return (
    <>
      {kpUiChildren(node)
        .filter(isKpUiElement)
        .map((child) => (
          <KpUiShape key={child.id} node={child} />
        ))}
    </>
  )
}
