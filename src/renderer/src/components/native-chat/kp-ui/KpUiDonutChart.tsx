import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isKpUiHighlighted } from '../../../../../shared/kp-ui/document/kp-ui-data-series'
import { formatKpUiNumber } from '../../../../../shared/kp-ui/expression/kp-ui-number-format'
import type { KpUiPlotProps } from './kp-ui-chart-geometry'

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

/** The surface that shows between two slices, as a share of the ring. */
const SLICE_GAP = 1.2

export function KpUiDonutChart({
  points,
  print,
  highlight
}: Omit<KpUiPlotProps, 'heightClass'>): React.JSX.Element {
  const t = useTranslate()
  const slices = points.filter(({ value }) => value > 0)
  const total = slices.reduce((sum, { value }) => sum + value, 0)
  const starts = slices.map((_, index) =>
    slices.slice(0, index).reduce((sum, { value }) => sum + (value / total) * 100, 0)
  )
  const shade = (index: number): number => Math.min(index, SLICE_STROKES.length - 1)
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-8 gap-y-3 py-1">
      <div className="relative size-32 shrink-0">
        <svg viewBox="0 0 40 40" aria-hidden className="size-full -rotate-90">
          {slices.map(({ value }, index) => {
            const share = (value / total) * 100
            return (
              <circle
                key={starts[index]}
                cx={20}
                cy={20}
                r={17.5}
                pathLength={100}
                strokeWidth={4.5}
                strokeDasharray={`${slices.length > 1 ? Math.max(share - SLICE_GAP, 0.5) : 100} 100`}
                strokeDashoffset={-(starts[index] ?? 0)}
                className={cn('fill-none', SLICE_STROKES[shade(index)])}
              />
            )
          })}
        </svg>
        <div className="absolute inset-5 flex flex-col items-center justify-center text-center">
          <span className="max-w-full truncate text-(length:--kp-text-title) leading-tight font-semibold tabular-nums text-chat-foreground-strong">
            {print(total)}
          </span>
          <span className="max-w-full truncate text-2xs text-chat-foreground-faint">
            {t('components.native-chat.visualBlock.total', 'Total')}
          </span>
        </div>
      </div>
      <ul className="flex max-w-80 min-w-52 flex-1 flex-col gap-2 text-xs">
        {slices.map(({ label, value }, index) => (
          <li key={starts[index]} className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className={cn('size-2 shrink-0 rounded-full', SLICE_FILLS[shade(index)])}
            />
            <span
              className={cn(
                'min-w-0 flex-1 truncate',
                isKpUiHighlighted(label, highlight) && 'font-medium text-chat-foreground-strong'
              )}
            >
              {label}
            </span>
            <span className="font-medium tabular-nums text-chat-foreground-strong">
              {print(value)}
            </span>
            <span className="w-10 text-right text-2xs tabular-nums text-chat-foreground-faint">
              {formatKpUiNumber(value / total, 'pct')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
