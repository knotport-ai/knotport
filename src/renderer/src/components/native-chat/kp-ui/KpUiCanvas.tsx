import { useMemo, type ReactNode } from 'react'
import { KP_UI_FIGURE_HEIGHT } from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiNumber,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { readInterval } from '../../../../../shared/kp-ui/figures/kp-ui-record-reading'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KP_UI_CANVAS_WIDTH, KpUiCanvasContext, kpUiCanvasSpace } from './kp-ui-canvas-space'
import { layOutKpUiLabels } from './kp-ui-label-layout'

export function KpUiCanvas({
  node,
  children
}: {
  node: KpUiElementNode
  children: ReactNode
}): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const x = readInterval(readKpUiProp(node, 'x', scope)) ?? [0, 100]
  const y = readInterval(readKpUiProp(node, 'y', scope)) ?? [0, 50]
  const height =
    node.p?.height === undefined ? null : readKpUiNumber(node, 'height', KP_UI_FIGURE_HEIGHT, scope)
  const [x0, x1] = x
  const [y0, y1] = y
  const space = useMemo(() => kpUiCanvasSpace([x0, x1], [y0, y1], height), [x0, x1, y0, y1, height])
  const drawing = useMemo(
    () => ({ ...space, labels: layOutKpUiLabels(node, space, scope, words) }),
    [node, space, scope, words]
  )
  return (
    <div data-kp-ui="Canvas" className="min-w-0 overflow-hidden rounded-2xl bg-(--kp-panel)">
      <svg
        viewBox={`0 0 ${KP_UI_CANVAS_WIDTH} ${space.height}`}
        role="group"
        aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
        className="block h-auto w-full tabular-nums"
      >
        <KpUiCanvasContext.Provider value={drawing}>{children}</KpUiCanvasContext.Provider>
      </svg>
    </div>
  )
}
