import { useId, useState, type PointerEvent } from 'react'
import { cn } from '@/lib/class-names'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import {
  KP_UI_FIGURE_HEIGHT,
  type KpUiPaint
} from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiNumber,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { formatKpUiNumber } from '../../../../../shared/kp-ui/expression/kp-ui-number-format'
import {
  readKpUiPlot,
  type KpUiPlotData,
  type KpUiPlotSeries,
  type KpUiPoint2
} from '../../../../../shared/kp-ui/figures/kp-ui-plot'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { kpUiTextWidth } from './kp-ui-canvas-space'
import { kpUiInk, kpUiPaintColor } from './kp-ui-paint'
import { kpUiSmoothPath } from './kp-ui-smooth-path'

const WIDTH = 688
const TOP = 14
const BOTTOM = 26
const TICK_SIZE = 10.5
/** Names written into the plot: a note on the x axis, a marked point. */
const NOTE_SIZE = 11

/** The point of a series nearest to a place along the x axis. */
function pointNear({ points }: KpUiPlotSeries, at: number): KpUiPoint2 | null {
  return points.reduce<KpUiPoint2 | null>(
    (best, point) =>
      best === null || Math.abs(point[0] - at) < Math.abs(best[0] - at) ? point : best,
    null
  )
}

function PlotLegend({
  series,
  at,
  unit
}: {
  series: readonly KpUiPlotSeries[]
  at: number | null
  unit: string | null
}): React.JSX.Element | null {
  const named = series.filter(({ label }) => label !== null)
  if (named.length === 0) {
    return null
  }
  return (
    <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-2xs text-chat-foreground-faint">
      {named.map((one) => {
        const point = at === null ? null : pointNear(one, at)
        return (
          <span key={one.id} className={cn('flex items-center gap-1.5', one.dim && 'opacity-45')}>
            <span
              aria-hidden
              className="h-0.5 w-3 shrink-0 rounded-full"
              style={{ background: kpUiPaintColor(one.tone) }}
            />
            {one.label}
            {point ? (
              <span className="font-medium tabular-nums text-chat-foreground-strong">
                {formatKpUiNumber(point[1])}
                {unit}
              </span>
            ) : null}
          </span>
        )
      })}
    </div>
  )
}

type Scales = {
  x: (value: number) => number
  y: (value: number) => number
  left: number
  base: number
}

function PlotAxes({
  data: { xticks, yticks },
  scales: { x, y, left, base }
}: {
  data: KpUiPlotData
  scales: Scales
}): React.JSX.Element {
  return (
    <g fontSize={TICK_SIZE} fill="var(--chat-foreground-faint)">
      {yticks.map((tick) => (
        <g key={tick.at}>
          <line x1={left} x2={WIDTH} y1={y(tick.at)} y2={y(tick.at)} stroke={kpUiInk(9)} />
          <text x={left - 10} y={y(tick.at) + 4} textAnchor="end">
            {tick.label}
          </text>
        </g>
      ))}
      {xticks.map((tick) => {
        const half = kpUiTextWidth(tick.label, TICK_SIZE) / 2
        return (
          <text
            key={tick.at}
            x={Math.max(half, Math.min(WIDTH - half, x(tick.at)))}
            y={base + 18}
            textAnchor="middle"
          >
            {tick.label}
          </text>
        )
      })}
    </g>
  )
}

function PlotSeries({
  one,
  scales: { x, y, base },
  gradient
}: {
  one: KpUiPlotSeries
  scales: Scales
  gradient: string
}): React.JSX.Element | null {
  const points = one.points.map(([px, py]): KpUiPoint2 => [x(px), y(py)])
  const first = points.at(0)
  const last = points.at(-1)
  if (!first || !last) {
    return null
  }
  const line = kpUiSmoothPath(points)
  const color = kpUiPaintColor(one.tone)
  return (
    <g opacity={one.dim ? 0.3 : undefined} className="transition-opacity duration-300">
      {one.area ? (
        <>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={{ stopColor: color, stopOpacity: 'var(--kp-area)' }} />
            <stop offset="1" style={{ stopColor: color, stopOpacity: 0.015 }} />
          </linearGradient>
          <path d={`${line}L${last[0]} ${base}L${first[0]} ${base}Z`} fill={`url(#${gradient})`} />
        </>
      ) : null}
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={one.tone === 'accent' ? 2.75 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={one.dash ? '5 5' : undefined}
      />
      {points.length === 1 ? <circle cx={first[0]} cy={first[1]} r="4" fill={color} /> : null}
    </g>
  )
}

function PlotMarks({
  data: { marks, notes },
  scales: { x, y, base }
}: {
  data: KpUiPlotData
  scales: Scales
}): React.JSX.Element {
  /** Keeps a label inside the figure, on whichever side has room. */
  const side = (at: number, label: string) =>
    at + 10 + kpUiTextWidth(label, NOTE_SIZE) > WIDTH
      ? ({ x: at - 8, textAnchor: 'end' } as const)
      : ({ x: at + 8, textAnchor: 'start' } as const)
  return (
    <>
      {notes.map((note, index) => (
        <g key={`${note.x}:${note.label}`}>
          <line
            x1={x(note.x)}
            x2={x(note.x)}
            y1={TOP}
            y2={base}
            stroke={kpUiInk(34)}
            strokeDasharray="2 4"
          />
          <text
            {...side(x(note.x), note.label)}
            y={TOP + 9 + (index % 3) * 15}
            fontSize={NOTE_SIZE}
            fontWeight="500"
            fill="var(--chat-foreground)"
            stroke="var(--chat-canvas)"
            strokeWidth="3"
            paintOrder="stroke"
          >
            {note.label}
          </text>
        </g>
      ))}
      {marks.map((mark) => (
        <g key={`${mark.x}:${mark.y}:${mark.label}`}>
          <circle
            cx={x(mark.x)}
            cy={y(mark.y)}
            r="5"
            fill={kpUiPaintColor(mark.tone)}
            stroke="var(--chat-canvas)"
            strokeWidth="2.5"
          />
          {mark.label ? (
            <text
              {...side(x(mark.x), mark.label)}
              y={Math.max(TOP + 4, y(mark.y) - 9)}
              fontSize={NOTE_SIZE}
              fontWeight="600"
              fill="var(--chat-foreground-strong)"
              stroke="var(--chat-canvas)"
              strokeWidth="3"
              paintOrder="stroke"
            >
              {mark.label}
            </text>
          ) : null}
        </g>
      ))}
    </>
  )
}

/** Lines over one pair of axes. Following the pointer, it reads every line at that place. */
export function KpUiPlot({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, set, arriving } = useKpUiBlockScope()
  const id = useId()
  const [hovered, setHovered] = useState<number | null>(null)
  const data = readKpUiPlot(node, scope)
  const { x: spanX, y: spanY, series } = data
  const height = readKpUiNumber(node, 'height', KP_UI_FIGURE_HEIGHT, scope)
  if (series.every((entry) => entry.points.length === 0)) {
    const label =
      readKpUiText(node, 'title', scope, words) ?? readKpUiText(node, 'label', scope, words)
    if (arriving) {
      return (
        <div
          data-kp-ui="Plot"
          data-kp-ui-arriving=""
          className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
        >
          {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
          <div style={{ height }} aria-hidden="true" />
        </div>
      )
    }
    return (
      <div
        data-kp-ui="Plot"
        className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
      >
        {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.kpUi.noDiagramData', 'No data for this diagram')}
          animate={false}
          className="-mx-3 min-h-8"
        />
      </div>
    )
  }
  const cell = readKpUiProp(node, 'scrub', scope)
  const shared = typeof cell === 'string' ? scope.get(cell) : null
  const at = hovered ?? (typeof shared === 'number' ? shared : null)
  const base = height - BOTTOM
  const left = Math.max(28, ...data.yticks.map(({ label }) => kpUiTextWidth(label, TICK_SIZE) + 14))
  const right = WIDTH - 8
  const scales: Scales = {
    left,
    base,
    x: (value) => left + ((value - spanX[0]) / (spanX[1] - spanX[0])) * (right - left),
    y: (value) => base - ((value - spanY[0]) / (spanY[1] - spanY[0])) * (base - TOP)
  }
  const show = (next: number | null): void => {
    setHovered(next)
    if (typeof cell === 'string') {
      set({ [cell]: next })
    }
  }
  const follow = (event: PointerEvent<SVGSVGElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    const across = ((event.clientX - box.left) / box.width) * WIDTH
    const wanted = spanX[0] + ((across - left) / (right - left)) * (spanX[1] - spanX[0])
    const nearest = series
      .filter(({ dim }) => !dim)
      .map((one) => pointNear(one, wanted)?.[0])
      .filter((value) => value !== undefined)
      .reduce<number | null>(
        (best, value) =>
          best === null || Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best,
        null
      )
    if (nearest !== at) {
      show(nearest)
    }
  }
  const paint = (tone: KpUiPaint): string => kpUiPaintColor(tone)
  return (
    <figure data-kp-ui="Plot" className="m-0 flex min-w-0 flex-col gap-2">
      <PlotLegend series={series} at={at} unit={readKpUiText(node, 'yunit', scope)} />
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
        className="block h-auto w-full tabular-nums"
        onPointerMove={follow}
        onPointerLeave={() => show(null)}
      >
        <PlotAxes data={data} scales={scales} />
        {series.map((one) => (
          <PlotSeries key={one.id} one={one} scales={scales} gradient={`${id}${one.id}`} />
        ))}
        <PlotMarks data={data} scales={scales} />
        {at === null ? null : (
          <g pointerEvents="none">
            <line x1={scales.x(at)} x2={scales.x(at)} y1={TOP} y2={base} stroke={kpUiInk(34)} />
            {series
              .filter(({ dim }) => !dim)
              .map((one) => {
                const point = pointNear(one, at)
                return point ? (
                  <circle
                    key={one.id}
                    cx={scales.x(point[0])}
                    cy={scales.y(point[1])}
                    r="4.5"
                    fill={paint(one.tone)}
                    stroke="var(--chat-canvas)"
                    strokeWidth="2"
                  />
                ) : null
              })}
          </g>
        )}
      </svg>
    </figure>
  )
}
