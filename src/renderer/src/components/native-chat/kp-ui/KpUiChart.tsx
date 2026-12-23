import { cn } from '@/lib/class-names'
import {
  KP_UI_CHART_TYPES,
  KP_UI_SIZES,
  type KpUiChartType
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  isKpUiHighlighted,
  readKpUiSeries,
  type KpUiPoint
} from '../../../../../shared/kp-ui/document/kp-ui-data-series'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiChoice, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { formatKpUiNumber } from '../../../../../shared/kp-ui/expression/kp-ui-number-format'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { useKpUiEntrance } from './use-kp-ui-entrance'

type ChartProps = {
  points: readonly KpUiPoint[]
  highlight: string | null
  print: (value: number) => string
  heightClass: string
}

const HEIGHTS = { sm: 'h-20', md: 'h-32', lg: 'h-48' }
/** Past this many, bars are too narrow to carry their value above them. */
const LABELLED_BARS = 12
/** A donut's slices from strongest to faintest. Later ones share the last. */
const SLICE_STROKES = [
  'stroke-theme-accent-fill',
  'stroke-theme-accent-fill/65',
  'stroke-theme-accent-fill/40',
  'stroke-foreground/45',
  'stroke-foreground/28',
  'stroke-foreground/15'
]
const SLICE_FILLS = [
  'bg-theme-accent-fill',
  'bg-theme-accent-fill/65',
  'bg-theme-accent-fill/40',
  'bg-foreground/45',
  'bg-foreground/28',
  'bg-foreground/15'
]

/** Where a value sits between the lowest and highest drawn, as a percentage. Zero is always drawn. */
function verticalScale(points: readonly KpUiPoint[], fromZero: boolean): (value: number) => number {
  const values = points.map(({ value }) => value)
  const low = Math.min(...values, ...(fromZero ? [0] : []))
  const high = Math.max(...values, ...(fromZero ? [0] : []))
  return (value) => (high === low ? 50 : ((value - low) / (high - low)) * 100)
}

function BarChart({ points, highlight, print, heightClass }: ChartProps): React.JSX.Element {
  const at = verticalScale(points, true)
  const emphasized = points.some(({ label }) => isKpUiHighlighted(label, highlight))
  const labelled = points.length <= LABELLED_BARS
  return (
    <div className={cn('flex min-w-0', labelled ? 'gap-2' : 'gap-px')}>
      {points.map(({ label, value }, index) => {
        const lit = !emphasized || isKpUiHighlighted(label, highlight)
        const floor = Math.min(at(0), at(value))
        return (
          <div
            key={index}
            title={`${label}: ${print(value)}`}
            data-highlighted={(emphasized && lit) || undefined}
            className="flex min-w-0 flex-1 flex-col gap-1 text-center text-xs text-chat-foreground-faint"
          >
            {labelled ? (
              <span
                className={cn(
                  'truncate tabular-nums',
                  emphasized && lit && 'font-medium text-chat-foreground-strong'
                )}
              >
                {print(value)}
              </span>
            ) : null}
            <div className={cn('relative', heightClass)}>
              <div
                className={cn(
                  'absolute inset-x-0 mx-auto min-h-0.5 max-w-14 rounded-md transition-[bottom,height,background-color] duration-200 motion-reduce:transition-none',
                  lit ? 'bg-theme-accent-fill' : 'bg-foreground/15'
                )}
                style={{ bottom: `${floor}%`, height: `${Math.abs(at(value) - at(0))}%` }}
              />
            </div>
            {labelled ? <span className="truncate">{label}</span> : null}
          </div>
        )
      })}
    </div>
  )
}

function EndLabel({
  point,
  print
}: {
  point: KpUiPoint | undefined
  print: ChartProps['print']
}): React.JSX.Element | null {
  return point ? (
    <span className="min-w-0 truncate">
      {point.label}{' '}
      <span className="font-medium tabular-nums text-chat-foreground-strong">
        {print(point.value)}
      </span>
    </span>
  ) : null
}

function LineChart({
  points,
  print,
  heightClass,
  filled,
  bare
}: ChartProps & { filled: boolean; bare: boolean }): React.JSX.Element {
  const at = verticalScale(points, filled)
  const x = (index: number): number =>
    points.length === 1 ? 50 : (index / (points.length - 1)) * 100
  const spots = points.map(({ value }, index) => ({ x: x(index), y: 100 - at(value) }))
  const line = spots.map((spot) => `${spot.x},${spot.y}`).join(' ')
  const last = spots.at(-1)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className={cn('relative mx-1 my-1', heightClass)}>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          className="absolute inset-0 size-full overflow-visible"
        >
          {filled ? (
            <polygon
              points={`${x(0)},100 ${line} ${last?.x},100`}
              className="fill-theme-accent-fill/16"
            />
          ) : null}
          <polyline
            points={line}
            vectorEffect="non-scaling-stroke"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="fill-none stroke-theme-accent-fill"
          />
        </svg>
        {last ? (
          <span
            className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-theme-accent-fill"
            style={{ left: `${last.x}%`, top: `${last.y}%` }}
          />
        ) : null}
        <div className="absolute inset-0 flex">
          {points.map(({ label, value }, index) => (
            <span key={index} title={`${label}: ${print(value)}`} className="flex-1" />
          ))}
        </div>
      </div>
      {bare ? null : (
        <div className="flex justify-between gap-3 text-xs text-chat-foreground-faint">
          <EndLabel point={points[0]} print={print} />
          {points.length > 1 ? <EndLabel point={points.at(-1)} print={print} /> : null}
        </div>
      )}
    </div>
  )
}

function DonutChart({ points, print, highlight }: ChartProps): React.JSX.Element {
  const slices = points.filter(({ value }) => value > 0)
  const total = slices.reduce((sum, { value }) => sum + value, 0)
  const starts = slices.map((_, index) =>
    slices.slice(0, index).reduce((sum, { value }) => sum + (value / total) * 100, 0)
  )
  const shade = (index: number): number => Math.min(index, SLICE_STROKES.length - 1)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3">
      <svg viewBox="0 0 42 42" aria-hidden className="size-28 shrink-0 -rotate-90">
        {slices.map(({ value }, index) => {
          const share = (value / total) * 100
          return (
            <circle
              key={index}
              cx={21}
              cy={21}
              r={16}
              pathLength={100}
              strokeWidth={6}
              // A hair of the surface shows between slices.
              strokeDasharray={`${slices.length > 1 ? Math.max(share - 1, 0.5) : 100} 100`}
              strokeDashoffset={-(starts[index] ?? 0)}
              className={cn('fill-none', SLICE_STROKES[shade(index)])}
            />
          )
        })}
      </svg>
      <ul className="flex min-w-40 flex-1 flex-col gap-1">
        {slices.map(({ label, value }, index) => (
          <li
            key={index}
            className={cn(
              'flex min-w-0 items-center gap-2',
              isKpUiHighlighted(label, highlight) && 'font-medium text-chat-foreground-strong'
            )}
          >
            <span
              aria-hidden
              className={cn('size-2 shrink-0 rounded-full', SLICE_FILLS[shade(index)])}
            />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="tabular-nums">{print(value)}</span>
            <span className="w-9 text-right text-xs tabular-nums text-chat-foreground-faint">
              {formatKpUiNumber(value / total, 'pct')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChartBody({ type, ...props }: ChartProps & { type: KpUiChartType }): React.JSX.Element {
  switch (type) {
    case 'bar':
      return <BarChart {...props} />
    case 'donut':
      return <DonutChart {...props} />
    case 'line':
    case 'area':
      return <LineChart {...props} filled={type === 'area'} bare={false} />
    case 'sparkline':
      return <LineChart {...props} heightClass="h-8" filled={false} bare />
  }
}

export function KpUiChart({ node }: { node: KpUiElementNode }): React.JSX.Element | null {
  const { scope, words } = useKpUiBlockScope()
  const entrance = useKpUiEntrance()
  const points = readKpUiSeries(node, scope)
  if (points.length === 0) {
    return null
  }
  const title = readKpUiText(node, 'title', scope, words)
  const format = readKpUiText(node, 'format', scope) ?? undefined
  const print = (value: number): string => formatKpUiNumber(value, format)
  const spoken = points.map(({ label, value }) => `${label} ${print(value)}`).join(', ')
  return (
    <figure data-kp-ui="Chart" className={cn('m-0 flex min-w-0 flex-col gap-2.5', entrance)}>
      {title ? (
        <figcaption className="font-medium text-chat-foreground-strong">{title}</figcaption>
      ) : null}
      <div role="img" aria-label={title ? `${title}: ${spoken}` : spoken} className="min-w-0">
        <ChartBody
          type={readKpUiChoice(node, 'type', KP_UI_CHART_TYPES, scope)}
          points={points}
          highlight={readKpUiText(node, 'highlight', scope)}
          print={print}
          heightClass={HEIGHTS[readKpUiChoice(node, 'height', KP_UI_SIZES, scope)]}
        />
      </div>
    </figure>
  )
}
