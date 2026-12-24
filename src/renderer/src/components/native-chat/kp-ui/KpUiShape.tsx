import { useMemo, useRef, type PointerEvent } from 'react'
import {
  KP_UI_OPACITY,
  KP_UI_STROKE_WIDTH,
  type KpUiPaint
} from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { KP_UI_WEIGHTS } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  readKpUiChoice,
  readKpUiFinite,
  readKpUiFlag,
  readKpUiNumber,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { readKpUiPoints } from '../../../../../shared/kp-ui/figures/kp-ui-plot'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { useKpUiCanvasSpace } from './kp-ui-canvas-space'
import { kpUiPaintColor, readKpUiPaint } from './kp-ui-paint'
import { readKpUiChanges } from './use-kp-ui-press'

type ShapeProps = { node: KpUiElementNode }

/** Reads numbers by name; null when any of them has no value, so a broken shape is not drawn. */
function useCoordinates(node: KpUiElementNode, names: readonly string[]): number[] | null {
  const { scope } = useKpUiBlockScope()
  const values = names.map((name) => readKpUiFinite(node, name, scope))
  return values.every((value) => value !== null) ? values : null
}

function useStrokes(node: KpUiElementNode, stroke: KpUiPaint, fill: KpUiPaint, width = 2) {
  const { scope } = useKpUiBlockScope()
  const tone = readKpUiPaint(node, 'tone', scope)
  const line = readKpUiPaint(node, 'stroke', scope) ?? (stroke === 'none' ? null : tone) ?? stroke
  const inside = readKpUiPaint(node, 'fill', scope) ?? (fill === 'none' ? null : tone) ?? fill
  const strokeWidth =
    node.p?.width === undefined ? width : readKpUiNumber(node, 'width', KP_UI_STROKE_WIDTH, scope)
  return {
    stroke: kpUiPaintColor(line),
    fill: kpUiPaintColor(inside),
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeDasharray: readKpUiFlag(node, 'dash', scope) ? '4 5' : undefined,
    opacity:
      node.p?.opacity === undefined
        ? undefined
        : readKpUiNumber(node, 'opacity', KP_UI_OPACITY, scope)
  }
}

export function KpUiLine({ node }: ShapeProps): React.JSX.Element | null {
  const { x, y } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x1', 'y1', 'x2', 'y2'])
  const strokes = useStrokes(node, 'ink', 'none', 1.5)
  if (!at) {
    return null
  }
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = at
  return <line x1={x(x1)} y1={y(y1)} x2={x(x2)} y2={y(y2)} {...strokes} />
}

const HEAD = 9

export function KpUiArrow({ node }: ShapeProps): React.JSX.Element | null {
  const { x, y } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x1', 'y1', 'x2', 'y2'])
  const strokes = useStrokes(node, 'ink', 'none')
  if (!at) {
    return null
  }
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = at
  const [ax, ay, bx, by] = [x(x1), y(y1), x(x2), y(y2)]
  const length = Math.hypot(bx - ax, by - ay)
  if (length < 3) {
    return null
  }
  const head = Math.min(HEAD, length * 0.6)
  const [u, v] = [((bx - ax) / length) * head, ((by - ay) / length) * head]
  const corner = (side: number): string => `${bx - u - side * v * 0.5} ${by - v + side * u * 0.5}`
  return (
    <g opacity={strokes.opacity}>
      <line x1={ax} y1={ay} x2={bx - u} y2={by - v} {...strokes} opacity={undefined} />
      <path
        d={`M${bx} ${by}L${corner(1)}L${corner(-1)}Z`}
        fill={strokes.stroke}
        stroke={strokes.stroke}
        strokeLinejoin="round"
      />
    </g>
  )
}

export function KpUiCircle({ node }: ShapeProps): React.JSX.Element | null {
  const { x, y } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x', 'y', 'r'])
  const strokes = useStrokes(node, 'none', node.p?.stroke === undefined ? 'accent' : 'none')
  if (!at) {
    return null
  }
  const [cx = 0, cy = 0, r = 0] = at
  return <circle cx={x(cx)} cy={y(cy)} r={Math.min(400, Math.max(0, r))} {...strokes} />
}

export function KpUiRect({ node }: ShapeProps): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  const { x, y, scaleX, scaleY } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x', 'y', 'w', 'h'])
  const strokes = useStrokes(node, 'none', node.p?.stroke === undefined ? 'control' : 'none')
  if (!at) {
    return null
  }
  const [left = 0, low = 0, w = 0, h = 0] = at
  const width = Math.abs(w) * scaleX
  const height = Math.abs(h) * scaleY
  const round = readKpUiFinite(node, 'r', scope) ?? 4
  return (
    <rect
      x={x(Math.min(left, left + w))}
      y={y(Math.max(low, low + h))}
      width={width}
      height={height}
      rx={Math.max(0, Math.min(round, width / 2, height / 2))}
      {...strokes}
    />
  )
}

export function KpUiCurve({ node }: ShapeProps): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  const { x, y } = useKpUiCanvasSpace()
  const strokes = useStrokes(node, 'ink', 'none')
  const points = readKpUiPoints(readKpUiProp(node, 'points', scope))
  if (points.length < 2) {
    return null
  }
  const line = points.map(([px, py]) => `${x(px).toFixed(2)} ${y(py).toFixed(2)}`).join('L')
  return <path d={`M${line}${readKpUiFlag(node, 'closed', scope) ? 'Z' : ''}`} {...strokes} />
}

export function KpUiArc({ node }: ShapeProps): React.JSX.Element | null {
  const { x, y } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x', 'y', 'r', 'from', 'to'])
  const strokes = useStrokes(node, 'faint', 'none', 1.5)
  if (!at) {
    return null
  }
  const [cx = 0, cy = 0, r = 0, from = 0, to = 0] = at
  const sweep = Math.max(-359.9, Math.min(359.9, to - from))
  const end = (degrees: number): string => {
    const angle = (degrees * Math.PI) / 180
    return `${x(cx) + r * Math.cos(angle)} ${y(cy) - r * Math.sin(angle)}`
  }
  return (
    <path
      d={`M${end(from)}A${r} ${r} 0 ${Math.abs(sweep) > 180 ? 1 : 0} ${sweep > 0 ? 0 : 1} ${end(from + sweep)}`}
      {...strokes}
    />
  )
}

/** A label at a point of the drawing, where the canvas found room for it. */
export function KpUiCanvasText({ node }: ShapeProps): React.JSX.Element | null {
  const { scope, path } = useKpUiBlockScope()
  const label = useKpUiCanvasSpace().labels.get(`${node.id}${path}`)
  if (!label) {
    return null
  }
  const tone = readKpUiPaint(node, 'tone', scope)
  const weight = readKpUiChoice(node, 'weight', KP_UI_WEIGHTS, scope)
  return (
    <text
      x={label.x}
      y={label.baseline}
      textAnchor={label.anchor}
      fontSize={label.size}
      fontWeight={weight === 'semibold' ? 600 : 500}
      fill={
        tone === 'accent'
          ? 'var(--color-theme-accent-ink)'
          : kpUiPaintColor(tone === 'muted' ? 'faint' : (tone ?? 'ink'))
      }
      stroke="var(--kp-panel)"
      strokeWidth="3"
      strokeLinejoin="round"
      paintOrder="stroke"
    >
      {label.text}
    </text>
  )
}

const KEY_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-8, 0],
  ArrowRight: [8, 0],
  ArrowUp: [0, -8],
  ArrowDown: [0, 8]
}

/** A point the reader drags; arrow keys move it the same way. */
export function KpUiHandle({ node }: ShapeProps): React.JSX.Element | null {
  const { scope, words, set, decision } = useKpUiBlockScope()
  const { x, y, invert } = useKpUiCanvasSpace()
  const at = useCoordinates(node, ['x', 'y'])
  const dragging = useRef(false)
  const label = useMemo(() => readKpUiText(node, 'label', scope, words), [node, scope, words])
  if (!at) {
    return null
  }
  const [cx, cy] = [x(at[0] ?? 0), y(at[1] ?? 0)]
  const moveTo = (px: number, py: number): void => set(readKpUiChanges(node, scope, invert(px, py)))
  const follow = (event: PointerEvent<SVGGElement>): void => {
    const matrix = event.currentTarget.ownerSVGElement?.getScreenCTM()
    if (matrix) {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
      moveTo(point.x, point.y)
    }
  }
  const still = decision !== null
  return (
    <g
      data-kp-ui="Handle"
      data-kp-ui-handle
      role="button"
      tabIndex={still ? undefined : 0}
      aria-label={label ?? undefined}
      onPointerDown={(event) => {
        if (!still) {
          event.currentTarget.setPointerCapture(event.pointerId)
          dragging.current = true
          follow(event)
        }
      }}
      onPointerMove={(event) => {
        if (dragging.current) {
          follow(event)
        }
      }}
      onPointerUp={() => {
        dragging.current = false
      }}
      onPointerCancel={() => {
        dragging.current = false
      }}
      onKeyDown={(event) => {
        const step = KEY_STEPS[event.key]
        if (step && !still) {
          event.preventDefault()
          moveTo(cx + step[0], cy + step[1])
        }
      }}
    >
      <circle cx={cx} cy={cy} r="18" fill="transparent" />
      <circle
        cx={cx}
        cy={cy}
        r="8"
        fill="var(--kp-grip)"
        stroke={kpUiPaintColor(readKpUiPaint(node, 'tone', scope) ?? 'accent')}
        strokeWidth="2.5"
      />
    </g>
  )
}
